// Pure helpers for the Source Control panel: worktrees + diff review.

export type DiffLineKind = "meta" | "hunk" | "add" | "del" | "ctx";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** Line number on the old side (del/ctx), else null. */
  oldNo: number | null;
  /** Line number on the new side (add/ctx), else null. */
  newNo: number | null;
}

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Classify each line of `git diff` output, numbering both sides. File
 *  headers (`--- a/x`) only count as meta outside a hunk — inside one, a
 *  line starting with `---` is a deleted `--…` line. */
export function parseUnifiedDiff(text: string): DiffLine[] {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  const out: DiffLine[] = [];
  let inHunk = false;
  let oldNo = 0;
  let newNo = 0;
  for (const line of lines) {
    const hunk = HUNK_RE.exec(line);
    if (hunk) {
      inHunk = true;
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      out.push({ kind: "hunk", text: line, oldNo: null, newNo: null });
    } else if (line.startsWith("diff ")) {
      inHunk = false;
      out.push({ kind: "meta", text: line, oldNo: null, newNo: null });
    } else if (inHunk && line.startsWith("+")) {
      out.push({ kind: "add", text: line, oldNo: null, newNo: newNo++ });
    } else if (inHunk && line.startsWith("-")) {
      out.push({ kind: "del", text: line, oldNo: oldNo++, newNo: null });
    } else if (inHunk && line.startsWith(" ")) {
      out.push({ kind: "ctx", text: line, oldNo: oldNo++, newNo: newNo++ });
    } else {
      // headers, "\ No newline at end of file", "Binary files … differ"
      out.push({ kind: "meta", text: line, oldNo: null, newNo: null });
    }
  }
  return out;
}

/** `child` is `parent` or inside it. Slash- and (Windows) case-insensitive. */
export function isUnderPath(child: string, parent: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const c = norm(child);
  const p = norm(parent);
  return c === p || c.startsWith(`${p}/`);
}
