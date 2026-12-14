import { useEffect, useMemo } from "react";
import { FileDiff, Loader2, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useOverlay } from "@/hooks/useOverlay";
import { gitDiffFile } from "@/lib/tauri";
import { parseUnifiedDiff, type DiffLineKind } from "@/lib/scm";
import { cn } from "@/lib/utils";

export interface DiffTarget {
  path: string;
  staged: boolean;
}

interface DiffViewerProps {
  cwd: string;
  /** Every changed file, for the switcher. */
  files: DiffTarget[];
  selected: DiffTarget | null; // null = closed
  onSelect: (t: DiffTarget) => void;
  onClose: () => void;
}

const LINE_CLASS: Record<DiffLineKind, string> = {
  meta: "text-muted-foreground/70",
  hunk: "bg-sky-500/10 text-sky-400",
  add: "bg-emerald-500/10 text-emerald-300",
  del: "bg-red-500/10 text-red-300",
  ctx: "text-foreground/80",
};

const same = (a: DiffTarget, b: DiffTarget) => a.path === b.path && a.staged === b.staged;

export function DiffViewer({ cwd, files, selected, onSelect, onClose }: DiffViewerProps) {
  // Fixed modal over everything: the native browser webview must hide behind it.
  useOverlay(selected !== null);

  const { data, error, isLoading } = useQuery({
    queryKey: ["git-diff", cwd, selected?.path, selected?.staged],
    queryFn: () => (selected ? gitDiffFile(cwd, selected.path, selected.staged) : ""),
    enabled: selected !== null,
    // Agents keep editing while you review: follow the file like the status list does.
    refetchInterval: 2500,
  });
  const lines = useMemo(() => parseUnifiedDiff(data ?? ""), [data]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      // Alt+Up / Alt+Down: previous / next file.
      if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        const i = files.findIndex((f) => same(f, selected));
        const next = files[i + (e.key === "ArrowDown" ? 1 : -1)];
        if (next) {
          e.preventDefault();
          onSelect(next);
        }
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [selected, files, onSelect, onClose]);

  if (!selected) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {/* select-text: the Source Control aside is select-none, which a child inherits. */}
      <div className="flex h-full w-full max-w-6xl select-text flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-2xl">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <FileDiff className="size-3.5 shrink-0 text-primary/80" />
          <span className="truncate font-mono text-xs font-semibold text-foreground" title={selected.path}>
            {selected.path}
          </span>
          <span className="rounded bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
            {selected.staged ? "staged" : "working tree"}
          </span>
          <span className="ml-auto font-mono text-[10px] text-muted-foreground/60">
            Alt+↑/↓ file · Esc close
          </span>
          <button
            type="button"
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close diff"
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            <X className="size-3.5" />
          </button>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* File switcher */}
          <ul className="w-56 shrink-0 overflow-y-auto border-r border-border py-1">
            {files.map((f) => (
              <li key={`${f.staged ? "s" : "u"}-${f.path}`}>
                <button
                  type="button"
                  onClick={() => onSelect(f)}
                  title={f.path}
                  className={cn(
                    "flex w-full items-center gap-1.5 px-2 py-1 text-left font-mono text-[11px] hover:bg-accent/40",
                    same(f, selected) ? "bg-accent text-accent-foreground" : "text-foreground/80",
                  )}
                >
                  <span className="truncate">{f.path}</span>
                  {f.staged && (
                    <span className="ml-auto shrink-0 text-[9px] text-emerald-400">S</span>
                  )}
                </button>
              </li>
            ))}
          </ul>

          {/* Diff body */}
          <div className="min-w-0 flex-1 overflow-auto font-mono text-xs leading-5">
            {isLoading ? (
              <div className="flex h-full items-center justify-center text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
              </div>
            ) : error ? (
              <p className="p-4 whitespace-pre-wrap text-destructive">{String(error)}</p>
            ) : lines.length === 0 ? (
              <p className="p-4 text-muted-foreground">No changes in this file.</p>
            ) : (
              <table className="min-w-full border-collapse">
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i} className={LINE_CLASS[l.kind]}>
                      <td className="w-10 select-none px-1 text-right align-top text-muted-foreground/40">
                        {l.oldNo ?? ""}
                      </td>
                      <td className="w-10 select-none px-1 text-right align-top text-muted-foreground/40">
                        {l.newNo ?? ""}
                      </td>
                      <td className="whitespace-pre px-2">{l.text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
