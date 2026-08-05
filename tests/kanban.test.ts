import { describe, expect, test } from "bun:test";
import {
  badgeLabel,
  isStale,
  sinceLabel,
  splitKanban,
  statusFields,
  statusOf,
  type Task,
  type TaskStatus,
} from "@/lib/kerjaan";

// Every Date is built with the LOCAL constructor (never an ISO string, never a
// raw epoch) so these tests do not depend on the machine's timezone.
const TODAY = "2026-07-31"; // Friday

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

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NEXTS: readonly TaskStatus[] = ["todo", "doing", "done"];
const NOW = new Date(2026, 6, 31, 10, 0).getTime();
const STARTED = new Date(2026, 6, 30, 9, 0).getTime();
const FINISHED = new Date(2026, 6, 31, 8, 0).getTime();

describe("statusOf", () => {
  test("no stamps at all is todo", () => {
    expect(statusOf(task({ id: "a" }))).toBe("todo");
  });

  test("startedAt alone is doing", () => {
    expect(statusOf(task({ id: "a", startedAt: STARTED }))).toBe("doing");
  });

  test("doneAt alone is done", () => {
    expect(statusOf(task({ id: "a", doneAt: FINISHED }))).toBe("done");
  });

  test("doneAt wins over startedAt", () => {
    expect(statusOf(task({ id: "a", startedAt: STARTED, doneAt: FINISHED }))).toBe("done");
  });

  test("a legacy task with startedAt undefined reads as todo, not doing", () => {
    // Tasks persisted by v0.5.0 predate the field: they arrive from localStorage
    // with startedAt === undefined, and `undefined !== null` is TRUE.
    const legacy = { ...task({ id: "a" }), startedAt: undefined as unknown as number | null };
    expect(statusOf(legacy)).toBe("todo");
  });
});

describe("statusFields", () => {
  test("todo -> doing stamps startedAt with now", () => {
    expect(statusFields(task({ id: "a" }), "doing", NOW)).toEqual({ startedAt: NOW, doneAt: null });
  });

  test("doing -> doing keeps the original startedAt, it does not restamp", () => {
    expect(statusFields(task({ id: "a", startedAt: STARTED }), "doing", NOW)).toEqual({
      startedAt: STARTED,
      doneAt: null,
    });
  });

  test("doing -> done keeps startedAt and stamps doneAt", () => {
    expect(statusFields(task({ id: "a", startedAt: STARTED }), "done", NOW)).toEqual({
      startedAt: STARTED,
      doneAt: NOW,
    });
  });

  test("todo -> done is legitimately done with no startedAt", () => {
    expect(statusFields(task({ id: "a" }), "done", NOW)).toEqual({ startedAt: null, doneAt: NOW });
  });

  test("done -> todo clears BOTH stamps", () => {
    expect(statusFields(task({ id: "a", startedAt: STARTED, doneAt: FINISHED }), "todo", NOW)).toEqual({
      startedAt: null,
      doneAt: null,
    });
  });

  test("done -> doing keeps the old startedAt so the age is not reset", () => {
    expect(statusFields(task({ id: "a", startedAt: STARTED, doneAt: FINISHED }), "doing", NOW)).toEqual({
      startedAt: STARTED,
      doneAt: null,
    });
  });

  test("a legacy undefined startedAt becomes now on -> doing, never undefined", () => {
    const legacy = { ...task({ id: "a" }), startedAt: undefined as unknown as number | null };
    expect(statusFields(legacy, "doing", NOW)).toEqual({ startedAt: NOW, doneAt: null });
  });

  test("every origin x every target round-trips through statusOf and pairs up", () => {
    const origins: Task[] = [
      task({ id: "todo" }),
      task({ id: "doing", startedAt: STARTED }),
      task({ id: "done", startedAt: STARTED, doneAt: FINISHED }),
      task({ id: "doneNoStart", doneAt: FINISHED }),
      // The ONE case that catches `??` used instead of `||` in statusFields:
      // statusOf reads epoch 0 as NOT started, so `??` would snap the card back
      // to BELUM on the next render. The field-pair assertions pass for 0
      // (0 !== null) — the statusOf round-trip below is what bites.
      task({ id: "startedAtNol", startedAt: 0 }),
    ];

    for (const origin of origins) {
      for (const next of NEXTS) {
        const fields = statusFields(origin, next, NOW);
        const after = { ...origin, ...fields };
        expect(statusOf(after)).toBe(next);

        if (next === "done") expect(fields.doneAt).not.toBeNull();
        else expect(fields.doneAt).toBeNull();
        if (next === "todo") expect(fields.startedAt).toBeNull();
        if (next === "doing") expect(fields.startedAt).not.toBeNull();
      }
    }
  });
});

describe("splitKanban — pembagian & batas 7 hari", () => {
  test("one task per column lands in the right column", () => {
    const c = splitKanban(
      [
        task({ id: "belum" }),
        task({ id: "jalan", startedAt: STARTED }),
        task({ id: "kelar", doneAt: FINISHED }),
      ],
      TODAY,
    );
    expect(c.todo.map((t) => t.id)).toEqual(["belum"]);
    expect(c.doing.map((t) => t.id)).toEqual(["jalan"]);
    expect(c.done.map((t) => t.id)).toEqual(["kelar"]);
  });

  test("finished exactly 6 days ago at 00:00 is still inside the window", () => {
    const c = splitKanban(
      [task({ id: "edge", doneAt: new Date(2026, 6, 25, 0, 0).getTime() })],
      TODAY,
    );
    expect(c.done.map((t) => t.id)).toEqual(["edge"]);
  });

  test("finished 7 days ago at 23:59 shows up in no column at all", () => {
    const c = splitKanban(
      [task({ id: "old", doneAt: new Date(2026, 6, 24, 23, 59).getTime() })],
      TODAY,
    );
    expect([...c.todo, ...c.doing, ...c.done]).toEqual([]);
  });

  test("midnight boundary: 00:01 on the oldest day is in, 23:59 the night before is out (anti-toISOString regression)", () => {
    const c = splitKanban(
      [
        task({ id: "justAfter", doneAt: new Date(2026, 6, 25, 0, 1).getTime() }),
        task({ id: "justBefore", doneAt: new Date(2026, 6, 24, 23, 59).getTime() }),
      ],
      TODAY,
    );
    expect(c.done.map((t) => t.id)).toEqual(["justAfter"]);
  });

  test("finished today at 00:01 is in done", () => {
    const c = splitKanban(
      [task({ id: "pagi", doneAt: new Date(2026, 6, 31, 0, 1).getTime() })],
      TODAY,
    );
    expect(c.done.map((t) => t.id)).toEqual(["pagi"]);
  });

  test("a task with both stamps stays in done and never shows up in doing", () => {
    const c = splitKanban([task({ id: "x", startedAt: STARTED, doneAt: FINISHED })], TODAY);
    expect(c.done.map((t) => t.id)).toEqual(["x"]);
    expect(c.doing).toEqual([]);
  });
});

describe("splitKanban — urutan", () => {
  test("todo is ascending by plannedFor with nulls at the BOTTOM", () => {
    const c = splitKanban(
      [
        task({ id: "far", plannedFor: "2026-08-03" }),
        task({ id: "someday", plannedFor: null }),
        task({ id: "near", plannedFor: "2026-08-01" }),
      ],
      TODAY,
    );
    expect(c.todo.map((t) => t.id)).toEqual(["near", "far", "someday"]);
  });

  test("equal plannedFor keeps input order (stable sort)", () => {
    const c = splitKanban(
      [
        task({ id: "a", plannedFor: "2026-08-01" }),
        task({ id: "b", plannedFor: "2026-08-01" }),
      ],
      TODAY,
    );
    expect(c.todo.map((t) => t.id)).toEqual(["a", "b"]);
  });

  test("two undated tasks keep input order", () => {
    const c = splitKanban([task({ id: "a" }), task({ id: "b" })], TODAY);
    expect(c.todo.map((t) => t.id)).toEqual(["a", "b"]);
  });

  test("doing is sorted by the same rule: ascending, nulls last", () => {
    const c = splitKanban(
      [
        task({ id: "far", plannedFor: "2026-08-03", startedAt: STARTED }),
        task({ id: "someday", plannedFor: null, startedAt: STARTED }),
        task({ id: "near", plannedFor: "2026-08-01", startedAt: STARTED }),
      ],
      TODAY,
    );
    expect(c.doing.map((t) => t.id)).toEqual(["near", "far", "someday"]);
  });

  test("done is descending by doneAt (newest on top)", () => {
    const c = splitKanban(
      [
        task({ id: "early", doneAt: new Date(2026, 6, 31, 8, 0).getTime() }),
        task({ id: "late", doneAt: new Date(2026, 6, 31, 17, 30).getTime() }),
        task({ id: "noon", doneAt: new Date(2026, 6, 31, 12, 0).getTime() }),
      ],
      TODAY,
    );
    expect(c.done.map((t) => t.id)).toEqual(["late", "noon", "early"]);
  });
});

describe("splitKanban — kontrak", () => {
  test("does not filter by project, the caller does", () => {
    const c = splitKanban(
      [task({ id: "a", projectId: "p1" }), task({ id: "b", projectId: "p2" })],
      TODAY,
    );
    expect(c.todo.map((t) => t.id)).toEqual(["a", "b"]);
  });

  test("input array is not mutated", () => {
    const input = [
      task({ id: "a", plannedFor: "2026-08-03" }),
      task({ id: "b", plannedFor: null }),
      task({ id: "c", plannedFor: "2026-08-01", startedAt: STARTED }),
      task({ id: "d", doneAt: FINISHED }),
    ];
    const before = structuredClone(input);
    splitKanban(input, TODAY);
    expect(input).toEqual(before);
  });

  test("empty input gives three empty columns", () => {
    expect(splitKanban([], TODAY)).toEqual({ todo: [], doing: [], done: [] });
  });
});

describe("sinceLabel / isStale", () => {
  test("under a minute is 'baru mulai'", () => {
    expect(sinceLabel(NOW - 30_000, NOW)).toBe("baru mulai");
    expect(sinceLabel(NOW - 59_000, NOW)).toBe("baru mulai");
  });

  test("minutes, from 1 up to 59", () => {
    expect(sinceLabel(NOW - MINUTE, NOW)).toBe("sejak 1 menit");
    expect(sinceLabel(NOW - 12 * MINUTE, NOW)).toBe("sejak 12 menit");
    expect(sinceLabel(NOW - 59 * MINUTE, NOW)).toBe("sejak 59 menit");
  });

  test("hours, from 60 minutes up to 23h59m", () => {
    expect(sinceLabel(NOW - 60 * MINUTE, NOW)).toBe("sejak 1 jam");
    expect(sinceLabel(NOW - 4 * HOUR, NOW)).toBe("sejak 4 jam");
    expect(sinceLabel(NOW - (23 * HOUR + 59 * MINUTE), NOW)).toBe("sejak 23 jam");
  });

  test("days are 24h blocks, not calendar days", () => {
    expect(sinceLabel(NOW - 24 * HOUR, NOW)).toBe("sejak 1 hari");
    expect(sinceLabel(NOW - 8 * 24 * HOUR, NOW)).toBe("sejak 8 hari");
  });

  test("isStale trips at exactly 72 hours, not a minute earlier", () => {
    expect(isStale(NOW - 72 * HOUR, NOW)).toBe(true);
    expect(isStale(NOW - (71 * HOUR + 59 * MINUTE), NOW)).toBe(false);
    expect(isStale(NOW, NOW)).toBe(false);
  });
});

describe("badgeLabel", () => {
  test("no date says so instead of going blank", () => {
    expect(badgeLabel(null, TODAY)).toBe("belum dijadwal");
  });

  test("today is named explicitly — a card has no section heading to inherit from", () => {
    expect(badgeLabel(TODAY, TODAY)).toBe("hari ini");
  });

  test("tomorrow is 'besok'", () => {
    expect(badgeLabel("2026-08-01", TODAY)).toBe("besok");
  });

  test("overdue counts days late", () => {
    expect(badgeLabel("2026-07-28", TODAY)).toBe("3 hari");
  });

  test("anything further out is a date", () => {
    expect(badgeLabel("2026-08-04", TODAY)).toBe("Sel, 4 Agu");
  });
});
