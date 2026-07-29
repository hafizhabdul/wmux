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
}

export interface Sections {
  kelewat: Task[];
  hariIni: Task[];
  terjadwal: Task[];
  suatuHari: Task[];
  kelar: Task[];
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

/** "3 hari" — Indonesian has no plural form. */
export function overdueLabel(plannedFor: string, today: string): string {
  return `${daysBetween(plannedFor, today)} hari`;
}

/** "besok" | "Sel, 4 Agu" */
export function labelTerjadwal(plannedFor: string, today: string): string {
  return daysBetween(today, plannedFor) === 1 ? "besok" : formatDayMonth(plannedFor);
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
