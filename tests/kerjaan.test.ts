import { describe, expect, test } from "bun:test";
import {
  addDays,
  buildReport,
  dayKey,
  daysBetween,
  formatDayMonth,
  formatFull,
  labelTerjadwal,
  mondayOf,
  overdueLabel,
  splitSections,
  timeLabel,
  weekdayShort,
  type Project,
  type Task,
} from "@/lib/kerjaan";

// Every Date is built with the LOCAL constructor (never an ISO string, never a
// raw epoch) so these tests do not depend on the machine's timezone.
const TODAY = "2026-07-29"; // Wednesday

function task(over: Partial<Task> & { id: string }): Task {
  return {
    title: over.id,
    projectId: "p1",
    plannedFor: null,
    doneAt: null,
    startedAt: null,
    ...over,
  };
}

describe("dayKey", () => {
  test("late evening stays on its own day", () => {
    expect(dayKey(new Date(2026, 6, 29, 23, 59))).toBe("2026-07-29");
  });

  test("just past midnight rolls to the next day (anti-toISOString regression)", () => {
    expect(dayKey(new Date(2026, 6, 30, 0, 1))).toBe("2026-07-30");
  });

  test("zero-pads month and day", () => {
    expect(dayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("daysBetween / addDays / mondayOf", () => {
  test("same day is 0", () => {
    expect(daysBetween(TODAY, TODAY)).toBe(0);
  });

  test("1 and 3 days", () => {
    expect(daysBetween("2026-07-28", TODAY)).toBe(1);
    expect(daysBetween("2026-07-26", TODAY)).toBe(3);
  });

  test("across a month boundary", () => {
    expect(daysBetween("2026-07-31", "2026-08-03")).toBe(3);
  });

  test("across a year boundary", () => {
    expect(daysBetween("2025-12-30", "2026-01-02")).toBe(3);
  });

  test("backwards is negative", () => {
    expect(daysBetween(TODAY, "2026-07-26")).toBe(-3);
  });

  test("addDays walks forward and backward over boundaries", () => {
    expect(addDays(TODAY, 1)).toBe("2026-07-30");
    expect(addDays("2026-07-31", 3)).toBe("2026-08-03");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
  });

  test("mondayOf: mid-week, Monday itself, Sunday", () => {
    expect(mondayOf("2026-07-29")).toBe("2026-07-27");
    expect(mondayOf("2026-07-27")).toBe("2026-07-27");
    expect(mondayOf("2026-08-02")).toBe("2026-07-27");
  });

  test("labels come from the constant tables, not the ICU locale", () => {
    expect(weekdayShort(TODAY)).toBe("Rab");
    expect(formatFull(TODAY)).toBe("Rab, 29 Jul 2026");
    expect(formatDayMonth("2026-08-04")).toBe("Sel, 4 Agu");
  });

  test("timeLabel uses the local clock, zero-padded", () => {
    expect(timeLabel(new Date(2026, 6, 29, 9, 40).getTime())).toBe("09:40");
    expect(timeLabel(new Date(2026, 6, 29, 14, 2).getTime())).toBe("14:02");
  });
});

describe("splitSections", () => {
  test("one task per bucket lands in the right bucket", () => {
    const s = splitSections(
      [
        task({ id: "late", plannedFor: "2026-07-26" }),
        task({ id: "now", plannedFor: TODAY }),
        task({ id: "soon", plannedFor: "2026-08-04" }),
        task({ id: "someday", plannedFor: null }),
        task({ id: "done", plannedFor: TODAY, doneAt: new Date(2026, 6, 29, 9, 40).getTime() }),
      ],
      TODAY,
    );
    expect(s.kelewat.map((t) => t.id)).toEqual(["late"]);
    expect(s.hariIni.map((t) => t.id)).toEqual(["now"]);
    expect(s.terjadwal.map((t) => t.id)).toEqual(["soon"]);
    expect(s.suatuHari.map((t) => t.id)).toEqual(["someday"]);
    expect(s.kelar.map((t) => t.id)).toEqual(["done"]);
  });

  test("finished yesterday shows up in no bucket at all", () => {
    const s = splitSections(
      [task({ id: "old", plannedFor: "2026-07-28", doneAt: new Date(2026, 6, 28, 23, 59).getTime() })],
      TODAY,
    );
    expect([...s.kelewat, ...s.hariIni, ...s.terjadwal, ...s.suatuHari, ...s.kelar]).toEqual([]);
  });

  test("midnight boundary: 00:01 today is kelar, 23:59 yesterday is not", () => {
    const s = splitSections(
      [
        task({ id: "justAfter", doneAt: new Date(2026, 6, 29, 0, 1).getTime() }),
        task({ id: "justBefore", doneAt: new Date(2026, 6, 28, 23, 59).getTime() }),
      ],
      TODAY,
    );
    expect(s.kelar.map((t) => t.id)).toEqual(["justAfter"]);
  });

  test("an overdue task finished today is only in kelar", () => {
    const s = splitSections(
      [task({ id: "x", plannedFor: "2026-07-26", doneAt: new Date(2026, 6, 29, 8, 0).getTime() })],
      TODAY,
    );
    expect(s.kelar.map((t) => t.id)).toEqual(["x"]);
    expect(s.kelewat).toEqual([]);
  });

  test("kelewat is ascending by plannedFor (oldest on top)", () => {
    const s = splitSections(
      [
        task({ id: "a", plannedFor: "2026-07-28" }),
        task({ id: "b", plannedFor: "2026-07-20" }),
        task({ id: "c", plannedFor: "2026-07-26" }),
      ],
      TODAY,
    );
    expect(s.kelewat.map((t) => t.plannedFor)).toEqual(["2026-07-20", "2026-07-26", "2026-07-28"]);
  });

  test("terjadwal ascending, kelar descending by doneAt", () => {
    const s = splitSections(
      [
        task({ id: "far", plannedFor: "2026-08-10" }),
        task({ id: "near", plannedFor: "2026-07-30" }),
        task({ id: "mid", plannedFor: "2026-08-01" }),
        task({ id: "early", doneAt: new Date(2026, 6, 29, 8, 0).getTime() }),
        task({ id: "late", doneAt: new Date(2026, 6, 29, 17, 30).getTime() }),
        task({ id: "noon", doneAt: new Date(2026, 6, 29, 12, 0).getTime() }),
      ],
      TODAY,
    );
    expect(s.terjadwal.map((t) => t.id)).toEqual(["near", "mid", "far"]);
    expect(s.kelar.map((t) => t.id)).toEqual(["late", "noon", "early"]);
  });

  test("hariIni and suatuHari keep insertion order", () => {
    const s = splitSections(
      [
        task({ id: "h2", plannedFor: TODAY }),
        task({ id: "s2" }),
        task({ id: "h1", plannedFor: TODAY }),
        task({ id: "s1" }),
      ],
      TODAY,
    );
    expect(s.hariIni.map((t) => t.id)).toEqual(["h2", "h1"]);
    expect(s.suatuHari.map((t) => t.id)).toEqual(["s2", "s1"]);
  });

  test("empty input gives five empty buckets", () => {
    const s = splitSections([], TODAY);
    expect(s).toEqual({ kelewat: [], hariIni: [], terjadwal: [], suatuHari: [], kelar: [] });
  });

  test("input array is not mutated", () => {
    const input = [
      task({ id: "a", plannedFor: "2026-07-28" }),
      task({ id: "b", plannedFor: "2026-07-20" }),
      task({ id: "c", doneAt: new Date(2026, 6, 29, 9, 0).getTime() }),
    ];
    const before = structuredClone(input);
    splitSections(input, TODAY);
    expect(input).toEqual(before);
  });
});

describe("overdueLabel / labelTerjadwal", () => {
  test("1 hari and 3 hari", () => {
    expect(overdueLabel("2026-07-28", TODAY)).toBe("1 hari");
    expect(overdueLabel("2026-07-26", TODAY)).toBe("3 hari");
  });

  test("across a month boundary", () => {
    expect(overdueLabel("2026-07-31", "2026-08-03")).toBe("3 hari");
  });

  test("across a year boundary", () => {
    expect(overdueLabel("2025-12-30", "2026-01-02")).toBe("3 hari");
  });

  test("tomorrow is 'besok', anything further is a date", () => {
    expect(labelTerjadwal("2026-07-30", TODAY)).toBe("besok");
    expect(labelTerjadwal("2026-08-04", TODAY)).toBe("Sel, 4 Agu");
  });
});

describe("buildReport", () => {
  const projects: Project[] = [
    { id: "p1", name: "Veritrace", color: "#60a5fa" },
    { id: "p2", name: "Internal", color: "#f472b6" },
  ];
  const finishedToday: Task[] = [
    task({ id: "t1", title: "Fix login redirect", projectId: "p1", doneAt: new Date(2026, 6, 29, 9, 40).getTime() }),
    task({ id: "t2", title: "Deploy staging", projectId: "p1", doneAt: new Date(2026, 6, 29, 14, 2).getTime() }),
    task({ id: "t3", title: "Review PR #12", projectId: "p2", doneAt: new Date(2026, 6, 29, 11, 15).getTime() }),
  ];

  test("golden markdown for range 'today'", () => {
    expect(buildReport(finishedToday, projects, TODAY, "today")).toBe(
      [
        "## Kerjaan — beres hari ini (Rab, 29 Jul 2026)",
        "",
        "### Veritrace",
        "- Fix login redirect — 09:40",
        "- Deploy staging — 14:02",
        "",
        "### Internal",
        "- Review PR #12 — 11:15",
        "",
        "_3 task._",
      ].join("\n"),
    );
  });

  test("lines inside a group are chronological, not input order", () => {
    const shuffled = [finishedToday[1]!, finishedToday[0]!];
    const out = buildReport(shuffled, projects, TODAY, "today");
    expect(out.indexOf("Fix login redirect")).toBeLessThan(out.indexOf("Deploy staging"));
  });

  test("a project with nothing finished in range is not printed", () => {
    const out = buildReport([finishedToday[0]!], projects, TODAY, "today");
    expect(out).toContain("### Veritrace");
    expect(out).not.toContain("### Internal");
  });

  test("unfinished tasks are skipped entirely", () => {
    const out = buildReport(
      [task({ id: "open", title: "Belum kelar", projectId: "p1", plannedFor: TODAY })],
      projects,
      TODAY,
      "today",
    );
    expect(out).toBe("## Kerjaan — beres hari ini (Rab, 29 Jul 2026)\n\n_Belum ada yang kelar._");
  });

  test("unknown projectId falls into a trailing 'Tanpa project' group", () => {
    const out = buildReport(
      [
        finishedToday[0]!,
        task({ id: "orphan", title: "Task yatim", projectId: "ghost", doneAt: new Date(2026, 6, 29, 16, 0).getTime() }),
      ],
      projects,
      TODAY,
      "today",
    );
    expect(out).toBe(
      [
        "## Kerjaan — beres hari ini (Rab, 29 Jul 2026)",
        "",
        "### Veritrace",
        "- Fix login redirect — 09:40",
        "",
        "### Tanpa project",
        "- Task yatim — 16:00",
        "",
        "_2 task._",
      ].join("\n"),
    );
  });

  test("footer counts every printed task, orphans included", () => {
    const out = buildReport(
      [
        ...finishedToday,
        task({ id: "orphan", title: "Task yatim", projectId: "ghost", doneAt: new Date(2026, 6, 29, 16, 0).getTime() }),
      ],
      projects,
      TODAY,
      "today",
    );
    expect(out).toContain("_4 task._");
  });

  test("'week' range: Monday 00:05 is in, the Sunday before at 23:55 is out", () => {
    const out = buildReport(
      [
        task({ id: "mon", title: "Senin pagi", projectId: "p1", doneAt: new Date(2026, 6, 27, 0, 5).getTime() }),
        task({ id: "sun", title: "Minggu malam", projectId: "p1", doneAt: new Date(2026, 6, 26, 23, 55).getTime() }),
      ],
      projects,
      TODAY,
      "week",
    );
    expect(out).toContain("Senin pagi");
    expect(out).not.toContain("Minggu malam");
    expect(out).toContain("_1 task._");
  });

  test("'week' range: heading spans Monday–Sunday and suffixes are weekday names", () => {
    const out = buildReport(
      [task({ id: "t", title: "Rapat", projectId: "p1", doneAt: new Date(2026, 6, 28, 10, 0).getTime() })],
      projects,
      TODAY,
      "week",
    );
    expect(out).toBe(
      [
        "## Kerjaan — beres minggu ini (Sen, 27 Jul – Min, 2 Agu 2026)",
        "",
        "### Veritrace",
        "- Rapat — Sel",
        "",
        "_1 task._",
      ].join("\n"),
    );
  });

  test("empty report has no count footer", () => {
    const out = buildReport([], projects, TODAY, "today");
    expect(out).toBe("## Kerjaan — beres hari ini (Rab, 29 Jul 2026)\n\n_Belum ada yang kelar._");
    expect(out).not.toContain("_0 task._");
  });

  test("empty report for range 'week' too", () => {
    expect(buildReport([], projects, TODAY, "week")).toBe(
      "## Kerjaan — beres minggu ini (Sen, 27 Jul – Min, 2 Agu 2026)\n\n_Belum ada yang kelar._",
    );
  });

  test("inputs are not mutated", () => {
    const tasksBefore = structuredClone(finishedToday);
    const projectsBefore = structuredClone(projects);
    buildReport(finishedToday, projects, TODAY, "today");
    buildReport(finishedToday, projects, TODAY, "week");
    expect(finishedToday).toEqual(tasksBefore);
    expect(projects).toEqual(projectsBefore);
  });
});
