import { describe, expect, test } from "bun:test";
import { isUnderPath, parseUnifiedDiff } from "@/lib/scm";

describe("parseUnifiedDiff", () => {
  const diff = [
    "diff --git a/f.txt b/f.txt",
    "index de98044..7be73ce 100644",
    "--- a/f.txt",
    "+++ b/f.txt",
    "@@ -10,4 +10,4 @@ fn ctx()",
    " a",
    "-b",
    "--- was a dashed line",
    "+B",
    "\\ No newline at end of file",
    " c",
    "",
  ].join("\r\n");

  test("classifies headers, hunks and +/- lines", () => {
    const l = parseUnifiedDiff(diff);
    expect(l.map((x) => x.kind)).toEqual([
      "meta", "meta", "meta", "meta", "hunk", "ctx", "del", "del", "add", "meta", "ctx",
    ]);
  });

  test("numbers both sides from the hunk header", () => {
    const l = parseUnifiedDiff(diff);
    expect(l[5]).toMatchObject({ oldNo: 10, newNo: 10 });
    expect(l[6]).toMatchObject({ oldNo: 11, newNo: null });
    expect(l[7]).toMatchObject({ oldNo: 12, newNo: null });
    expect(l[8]).toMatchObject({ oldNo: null, newNo: 11 });
    expect(l[10]).toMatchObject({ oldNo: 13, newNo: 12 });
  });

  test("a new file header resets hunk state", () => {
    const l = parseUnifiedDiff(
      "diff --git a/x b/x\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+x\n" +
        "diff --git a/y b/y\nnew file mode 100644\n--- /dev/null\n+++ b/y\n@@ -0,0 +1,2 @@\n+1\n+2\n",
    );
    expect(l.filter((x) => x.kind === "add").map((x) => [x.text, x.newNo])).toEqual([
      ["+x", 1], ["+1", 1], ["+2", 2],
    ]);
    expect(l.find((x) => x.text === "--- /dev/null" && x.kind !== "meta")).toBeUndefined();
  });

  test("empty and binary diffs", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
    const l = parseUnifiedDiff("diff --git a/p.png b/p.png\nBinary files a/p.png and b/p.png differ\n");
    expect(l.every((x) => x.kind === "meta")).toBe(true);
  });
});

describe("isUnderPath", () => {
  test("matches the folder and its children only", () => {
    const wt = "C:/src/repo.worktrees/feat-x";
    expect(isUnderPath("C:\\src\\repo.worktrees\\feat-x", wt)).toBe(true);
    expect(isUnderPath("c:/SRC/repo.worktrees/feat-x/src/", wt)).toBe(true);
    expect(isUnderPath("C:/src/repo.worktrees/feat-xy", wt)).toBe(false);
    expect(isUnderPath("C:/src/repo", wt)).toBe(false);
  });
});
