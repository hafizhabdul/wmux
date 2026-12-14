import { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FolderGit2,
  Loader2,
  Plus,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useOverlay } from "@/hooks/useOverlay";
import { useTerminalStore } from "@/stores/terminalStore";
import {
  gitWorktreeAdd,
  gitWorktreeList,
  gitWorktreeRemove,
  listShells,
  writePty,
  type GitWorktree,
} from "@/lib/tauri";
import { isUnderPath } from "@/lib/scm";
import { cn } from "@/lib/utils";

/** What to type into the new worktree's terminal. "" = nothing. */
const LAUNCH = [
  { value: "", label: "none" },
  { value: "claude", label: "claude" },
  { value: "codex", label: "codex" },
  { value: "gemini", label: "gemini" },
  { value: "opencode", label: "opencode" },
] as const;

const ENCODER = new TextEncoder();

const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? p;

/** Open a terminal tab in `path`; optionally type `launch` + Enter once its PTY exists. */
async function openTabIn(path: string, title: string, launch: string): Promise<void> {
  const store = useTerminalStore.getState();
  const active = store.tabs.find((t) => t.uiId === store.activeUiId);
  // Same shell as the active tab, unless that is an SSH tab (its cwd is remote).
  const shell = active?.shell.builtIn ? active.shell : (await listShells())[0];
  if (!shell) throw new Error("No shell available");
  const uiId = store.addTab(shell, path);
  store.renameTab(uiId, title);
  if (!launch) return;

  // ponytail: written as soon as the PTY id lands, before the shell has drawn
  // its prompt — ConPTY buffers it as typeahead. Gives up after 15s if the
  // spawn never resolves (failed spawn shows its own error in the pane).
  const send = (tabId: string) =>
    writePty(tabId, ENCODER.encode(`${launch}\r`)).catch(console.error);
  const unsub = useTerminalStore.subscribe((s) => {
    const tabId = s.tabs.find((t) => t.uiId === uiId)?.tabId;
    if (tabId) {
      unsub();
      clearTimeout(timer);
      void send(tabId);
    }
  });
  const timer = setTimeout(unsub, 15_000);
}

export function WorktreeSection({ cwd }: { cwd: string }) {
  const qc = useQueryClient();
  const tabs = useTerminalStore((s) => s.tabs);
  const [open, setOpen] = useState(true);
  const [creating, setCreating] = useState(false);
  const [branch, setBranch] = useState("");
  const [launch, setLaunch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<GitWorktree | null>(null);

  const { data: worktrees } = useQuery({
    queryKey: ["git-worktrees", cwd],
    queryFn: () => gitWorktreeList(cwd),
    refetchInterval: 5000,
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["git-worktrees"] });

  const onCreate = async () => {
    const name = branch.trim();
    if (!name || busy) return;
    setError(null);
    setBusy(true);
    try {
      const path = await gitWorktreeAdd(cwd, name);
      await openTabIn(path, name, launch);
      setBranch("");
      setCreating(false);
      await invalidate();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shrink-0 border-t border-border">
      <div className="group flex items-center gap-1 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-1 hover:text-foreground"
        >
          {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          Worktrees
        </button>
        {worktrees && (
          <span className="rounded bg-muted px-1 text-[9px] text-muted-foreground">{worktrees.length}</span>
        )}
        <button
          type="button"
          title="New agent worktree"
          aria-label="New agent worktree"
          onClick={() => {
            setOpen(true);
            setCreating((v) => !v);
            setError(null);
          }}
          className="ml-auto rounded p-0.5 hover:bg-accent hover:text-foreground"
        >
          <Plus className="size-3.5" />
        </button>
      </div>

      {open && (
        <div className="max-h-56 overflow-y-auto pb-1">
          {creating && (
            <form
              className="space-y-1.5 px-2 pb-2"
              onSubmit={(e) => {
                e.preventDefault();
                void onCreate();
              }}
            >
              <input
                autoFocus
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setCreating(false)}
                placeholder="new branch, e.g. agent/login-fix"
                spellCheck={false}
                className="w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-primary/50"
              />
              <div className="flex items-center gap-1.5">
                <label className="font-mono text-[10px] text-muted-foreground">launch</label>
                <select
                  value={launch}
                  onChange={(e) => setLaunch(e.target.value)}
                  className="flex-1 rounded border border-border bg-background px-1 py-0.5 font-mono text-[11px] text-foreground outline-none"
                >
                  {LAUNCH.map((l) => (
                    <option key={l.value} value={l.value}>{l.label}</option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={busy || !branch.trim()}
                  className="flex items-center gap-1 rounded bg-primary/90 px-2 py-0.5 font-mono text-[11px] text-primary-foreground hover:bg-primary disabled:opacity-40"
                >
                  {busy && <Loader2 className="size-3 animate-spin" />}
                  Create
                </button>
              </div>
            </form>
          )}
          {error && (
            <p className="mx-2 mb-1.5 max-h-16 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-destructive">
              {error}
            </p>
          )}
          <ul>
            {worktrees?.map((w) => {
              const here = isUnderPath(cwd, w.path);
              return (
                <li
                  key={w.path}
                  className="group flex items-center gap-2 px-3 py-1 font-mono text-xs hover:bg-accent/40"
                  title={w.path}
                >
                  <FolderGit2 className={cn("size-3.5 shrink-0", here ? "text-primary" : "text-muted-foreground/60")} />
                  <span className={cn("truncate", here ? "text-foreground" : "text-foreground/80")}>
                    {w.branch ?? (w.bare ? "(bare)" : w.head.slice(0, 7))}
                  </span>
                  <span className="truncate text-[10px] text-muted-foreground/60">
                    {w.isMain ? "main" : baseName(w.path)}
                  </span>
                  <span className="ml-auto flex shrink-0 items-center gap-0.5">
                    {!w.bare && (
                      <button
                        type="button"
                        title="Open terminal here"
                        aria-label={`Open terminal in ${w.path}`}
                        onClick={() =>
                          openTabIn(w.path, w.branch ?? baseName(w.path), "").catch((e) => setError(String(e)))
                        }
                        className="rounded p-0.5 opacity-0 hover:bg-accent group-hover:opacity-100"
                      >
                        <SquareTerminal className="size-3.5" />
                      </button>
                    )}
                    {!w.isMain && (
                      <button
                        type="button"
                        title="Remove worktree"
                        aria-label={`Remove worktree ${w.path}`}
                        onClick={() => setRemoving(w)}
                        className="rounded p-0.5 opacity-0 hover:bg-accent hover:text-destructive group-hover:opacity-100"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <RemoveWorktreeDialog
        cwd={cwd}
        worktree={removing}
        openTabs={removing ? tabs.filter((t) => t.cwd && isUnderPath(t.cwd, removing.path)).length : 0}
        onDone={() => void invalidate()}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}

function RemoveWorktreeDialog({
  cwd, worktree, openTabs, onDone, onClose,
}: {
  cwd: string;
  worktree: GitWorktree | null; // null = closed
  openTabs: number;
  onDone: () => void;
  onClose: () => void;
}) {
  // Hand-rolled modal, not window.confirm: the overlay counter must hide the browser webview.
  useOverlay(worktree !== null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After a plain remove is refused (uncommitted/untracked files), offer force.
  const [needsForce, setNeedsForce] = useState(false);

  // Reset only when the target changes: the parent re-renders every few
  // seconds (status polling), and a reset then would wipe the git error and
  // the Force option before the user can act on them.
  useEffect(() => {
    setError(null);
    setNeedsForce(false);
  }, [worktree]);

  useEffect(() => {
    if (!worktree) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [worktree, onClose]);

  if (!worktree) return null;

  const remove = async (force: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await gitWorktreeRemove(cwd, worktree.path, force);
      onDone();
      onClose();
    } catch (e) {
      setError(String(e));
      if (!force) setNeedsForce(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {/* select-text: the Source Control aside is select-none, which a child inherits. */}
      <div className="w-[28rem] select-text rounded-lg border border-border bg-popover shadow-2xl">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Trash2 className="size-3.5 shrink-0 text-destructive" />
          <span className="font-mono text-xs font-semibold text-foreground">Remove worktree</span>
        </header>
        <div className="space-y-2 px-4 py-4 font-mono text-xs leading-relaxed text-muted-foreground">
          <p>
            Delete the folder{" "}
            <span className="break-all font-semibold text-foreground">{worktree.path}</span>?{" "}
            {worktree.branch && (
              <>
                Branch <span className="font-semibold text-foreground">{worktree.branch}</span> and
                its commits are kept.
              </>
            )}
          </p>
          {openTabs > 0 && (
            <p className="text-amber-400">
              {openTabs} open terminal{openTabs > 1 ? "s are" : " is"} inside it — close{" "}
              {openTabs > 1 ? "them" : "it"} first, Windows locks a shell's folder.
            </p>
          )}
          {error && (
            <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words text-destructive">{error}</p>
          )}
          {needsForce && (
            <p className="text-foreground">
              Force remove discards its uncommitted and untracked files permanently.
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-border px-4 py-3">
          <span className="font-mono text-[10px] text-muted-foreground/60">Esc to cancel</span>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded bg-secondary px-4 py-1.5 font-mono text-xs text-secondary-foreground hover:bg-secondary/80"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove(needsForce)}
              className="flex items-center gap-1.5 rounded bg-destructive px-4 py-1.5 font-mono text-xs text-white hover:bg-destructive/90 disabled:opacity-50"
            >
              {busy && <Loader2 className="size-3 animate-spin" />}
              {needsForce ? "Force remove" : "Remove"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
