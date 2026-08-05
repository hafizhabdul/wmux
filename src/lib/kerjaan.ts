/**
 * Pure task/date logic for the Kerjaan view. NO React, NO Tauri, NO store
 * imports — this module is imported by `tests/kerjaan.test.ts` under `bun test`,
 * which has no DOM. Keep it dependency-free.
 */

export interface Project {
  id: string;
  name: string;
  color: string;
}

export interface Task {
  id: string;
  title: string;
  projectId: string;
  plannedFor: string | null; // 'YYYY-MM-DD' local; null = "someday"
  doneAt: number | null; // epoch ms; null = not done yet
  // NOTE: at runtime this can be `undefined`, not just null — tasks persisted by
  // v0.5.0 predate the field and `persist` has no migrate (tasksStore.ts:161).
  // Every read goes through a truthy check; never compare `=== null`.
  startedAt: number | null; // epoch ms; null = not started
}

export interface Sections {
  kelewat: Task[];
  hariIni: Task[];
  terjadwal: Task[];
  suatuHari: Task[];
  kelar: Task[];
}

export type TaskStatus = "todo" | "doing" | "done";

export interface Columns {
  todo: Task[];
  doing: Task[];
  done: Task[];
}

export type ReportRange = "today" | "week";

export const PROJECT_COLORS: readonly string[] = [
  "#60a5fa",
  "#f472b6",
  "#34d399",
  "#fbbf24",
  "#a78bfa",
  "#f87171",
  "#22d3ee",
  "#a3e635",
];

// ponytail: 19 hardcoded strings instead of toLocaleDateString("id-ID"), whose
// output depends on the ICU build (Bun vs WebView2 can differ) and would make
// the golden-string tests non-deterministic. Ceiling: the day the app needs a
// second language, swap these tables for Intl.
const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

const pad = (n: number) => String(n).padStart(2, "0");

/** Split 'YYYY-MM-DD' into [year, month(1-12), day]. */
function parts(key: string): [number, number, number] {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return [y, m, d];
}

/** 0=Sunday … 6=Saturday. Date.UTC keeps it free of DST/offset drift. */
function utcDay(key: string): number {
  const [y, m, d] = parts(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// ---- dates ----

/**
 * LOCAL day key. Do NOT use toISOString() — that is UTC; in WIB (UTC+7) every
 * moment from 00:00 to 06:59 reads as YESTERDAY and every section shifts a day.
 */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Calendar days from a to b (b - a). Can be negative. */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export function addDays(key: string, n: number): string {
  const [y, m, d] = parts(key);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Monday of the week `key` falls in. Weeks start on Monday. */
export function mondayOf(key: string): string {
  return addDays(key, -((utcDay(key) + 6) % 7));
}

/** "Rab, 29 Jul 2026" */
export function formatFull(key: string): string {
  const [y, m, d] = parts(key);
  return `${weekdayShort(key)}, ${d} ${BULAN[m - 1]!} ${y}`;
}

/** "Sel, 4 Agu" */
export function formatDayMonth(key: string): string {
  const [, m, d] = parts(key);
  return `${weekdayShort(key)}, ${d} ${BULAN[m - 1]!}`;
}

/** "Sel" */
export function weekdayShort(key: string): string {
  return HARI[utcDay(key)]!;
}

/** "09:40" — LOCAL clock. */
export function timeLabel(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---- status ----

/**
 * Derived status — there is no `status` field on purpose, so impossible states
 * (done with no doneAt) cannot be typed. Truthy checks are deliberate:
 * localStorage tasks from v0.5.0 arrive with `startedAt === undefined`.
 * `doneAt` wins over `startedAt`: a task that was started and then finished is
 * DONE, and it keeps its startedAt so dragging it back does not reset the age.
 */
export function statusOf(t: Task): TaskStatus {
  return t.doneAt ? "done" : t.startedAt ? "doing" : "todo";
}

/**
 * The whole transition table, in one pure function so `bun test` can lock the
 * invariants down. `now` is passed in (never Date.now() in here) for the same
 * reason. Guarantee: statusOf({ ...t, ...statusFields(t, next, now) }) === next.
 */
export function statusFields(
  t: Task,
  next: TaskStatus,
  now: number,
): { startedAt: number | null; doneAt: number | null } {
  // Back to zero. Clearing startedAt too is required: leaving it would pull the
  // card straight back into DIKERJAIN on the next render.
  if (next === "todo") return { startedAt: null, doneAt: null };
  // Start if never started, KEEP if already started (dragging KELAR -> DIKERJAIN
  // must not reset the age). `||`, never `??`: `??` lets a `startedAt: 0` through
  // and statusOf reads 0 as NOT started, so the card would snap back to BELUM on
  // the next render. `||` also covers the legacy `undefined` from v0.5.0.
  if (next === "doing") return { startedAt: t.startedAt || now, doneAt: null };
  // "when did I start" survives; a task ticked straight from BELUM legitimately
  // has startedAt null.
  return { startedAt: t.startedAt || null, doneAt: now };
}

// ---- sections ----

/** Ascending by plannedFor. Array.sort is stable, so equal keys keep input order. */
const byPlanned = (a: Task, b: Task) => {
  const x = a.plannedFor ?? "";
  const y = b.plannedFor ?? "";
  return x < y ? -1 : x > y ? 1 : 0;
};

/**
 * Bucket tasks for the list. Does NOT filter by project (the caller does that
 * first) and does NOT mutate `tasks` — every bucket is a fresh array. Tasks
 * finished on a day other than `today` land in no bucket at all: the list stays
 * short, they only show up in the weekly report.
 */
export function splitSections(tasks: Task[], today: string): Sections {
  const kelewat: Task[] = [];
  const hariIni: Task[] = [];
  const terjadwal: Task[] = [];
  const suatuHari: Task[] = [];
  const kelar: Task[] = [];

  for (const t of tasks) {
    if (t.doneAt !== null) {
      if (dayKey(new Date(t.doneAt)) === today) kelar.push(t);
      continue;
    }
    if (t.plannedFor === null) suatuHari.push(t);
    else if (t.plannedFor < today) kelewat.push(t);
    else if (t.plannedFor === today) hariIni.push(t);
    else terjadwal.push(t);
  }

  kelewat.sort(byPlanned);
  terjadwal.sort(byPlanned);
  kelar.sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));

  return { kelewat, hariIni, terjadwal, suatuHari, kelar };
}

// ---- kanban columns ----

/**
 * Ascending by plannedFor, nulls LAST. Not `byPlanned` above: that one maps null
 * to "" and "" sorts before every date, which floats undated tasks to the top.
 * The kanban wants them at the bottom. Array.sort is stable, so equal keys keep
 * creation order.
 */
const byPlannedNullLast = (a: Task, b: Task) => {
  if (a.plannedFor === b.plannedFor) return 0;
  if (a.plannedFor === null) return 1;
  if (b.plannedFor === null) return -1;
  return a.plannedFor < b.plannedFor ? -1 : 1;
};

/**
 * Bucket tasks into the three kanban columns. Like splitSections it does NOT
 * filter by project (the caller does) and does NOT mutate its input.
 *
 * The KELAR window is 7 calendar days including today — deliberately WIDER than
 * the list's "KELAR HARI INI" (1 day). A status board with an empty done column
 * is a lopsided board, and the wider window is the only UI path to un-tick
 * something you ticked yesterday. Older finished tasks land in no column at all.
 */
export function splitKanban(tasks: Task[], today: string): Columns {
  const oldest = addDays(today, -6); // 'YYYY-MM-DD' string compare, zero-padded
  const todo: Task[] = [];
  const doing: Task[] = [];
  const done: Task[] = [];

  for (const t of tasks) {
    const s = statusOf(t);
    if (s === "done") {
      // Local binding, not gaya-gayaan: statusOf uses a truthy check, so TS does
      // not know t.doneAt is non-null inside this branch.
      const at = t.doneAt;
      if (at !== null && dayKey(new Date(at)) >= oldest) done.push(t);
      continue;
    }
    (s === "doing" ? doing : todo).push(t);
  }

  todo.sort(byPlannedNullLast);
  doing.sort(byPlannedNullLast);
  done.sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));

  return { todo, doing, done };
}

/** "3 hari" — Indonesian has no plural form. */
export function overdueLabel(plannedFor: string, today: string): string {
  return `${daysBetween(plannedFor, today)} hari`;
}

/** "besok" | "Sel, 4 Agu" */
export function labelTerjadwal(plannedFor: string, today: string): string {
  return daysBetween(today, plannedFor) === 1 ? "besok" : formatDayMonth(plannedFor);
}

// ---- card labels ----

/**
 * "belum dijadwal" | "3 hari" | "hari ini" | "besok" | "Sel, 4 Agu"
 *
 * Deliberately different from TaskRow's `extra` (TaskRow.tsx:47-54), which
 * returns null for today: a list row inherits context from its section heading,
 * a kanban card has none. A card always names its date.
 */
export function badgeLabel(plannedFor: string | null, today: string): string {
  if (plannedFor === null) return "belum dijadwal";
  if (plannedFor === today) return "hari ini";
  if (plannedFor < today) return overdueLabel(plannedFor, today);
  return labelTerjadwal(plannedFor, today);
}

// Elapsed time, not calendar days: "sejak 8 hari" means 8x24h. One definition of
// "day" for both the label and the warning threshold.
const STALE_MS = 72 * 3_600_000;

/** "baru mulai" | "sejak 12 menit" | "sejak 4 jam" | "sejak 8 hari" */
export function sinceLabel(startedAt: number, now: number): string {
  const min = Math.floor(Math.max(0, now - startedAt) / 60_000);
  if (min < 1) return "baru mulai";
  if (min < 60) return `sejak ${min} menit`;
  const jam = Math.floor(min / 60);
  if (jam < 24) return `sejak ${jam} jam`;
  return `sejak ${Math.floor(jam / 24)} hari`;
}

/** Age >= 72h. The brake on the DIKERJAIN column — there is no WIP limit. */
export function isStale(startedAt: number, now: number): boolean {
  return now - startedAt >= STALE_MS;
}

// ---- report ----

/**
 * Markdown summary of what got finished, grouped by project in `projects`
 * order. Projects with nothing finished in range are skipped; tasks pointing at
 * an unknown project land in a trailing "Tanpa project" group so nothing
 * silently disappears from the report.
 */
export function buildReport(
  tasks: Task[],
  projects: Project[],
  today: string,
  range: ReportRange,
): string {
  const mon = mondayOf(today);
  const sun = addDays(mon, 6);
  const from = range === "today" ? today : mon;
  const to = range === "today" ? today : sun;
  const heading =
    range === "today"
      ? `## Kerjaan — beres hari ini (${formatFull(today)})`
      : `## Kerjaan — beres minggu ini (${formatDayMonth(mon)} – ${formatFull(sun)})`;

  const done: { task: Task; day: string; at: number }[] = [];
  for (const task of tasks) {
    if (task.doneAt === null) continue;
    const day = dayKey(new Date(task.doneAt));
    if (day < from || day > to) continue;
    done.push({ task, day, at: task.doneAt });
  }
  if (done.length === 0) return `${heading}\n\n_Belum ada yang kelar._`;

  const groups: { name: string; items: typeof done }[] = [];
  for (const p of projects) {
    const items = done.filter((e) => e.task.projectId === p.id);
    if (items.length > 0) groups.push({ name: p.name, items });
  }
  const known = new Set(projects.map((p) => p.id));
  const orphans = done.filter((e) => !known.has(e.task.projectId));
  if (orphans.length > 0) groups.push({ name: "Tanpa project", items: orphans });

  const lines = [heading];
  let n = 0;
  for (const g of groups) {
    lines.push("", `### ${g.name}`);
    for (const e of [...g.items].sort((a, b) => a.at - b.at)) {
      lines.push(`- ${e.task.title} — ${range === "today" ? timeLabel(e.at) : weekdayShort(e.day)}`);
      n++;
    }
  }
  lines.push("", `_${n} task._`);
  return lines.join("\n");
}
