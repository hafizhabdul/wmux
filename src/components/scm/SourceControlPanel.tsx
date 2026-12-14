import { useState } from "react";
import {
  GitBranch,
  RefreshCw,
  ArrowUp,
  ArrowDown,
  Check,
  Plus,
  Minus,
  Sparkles,
  Loader2,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTerminalStore } from "@/stores/terminalStore";
import {
  gitStatusFull,
  gitStage,
  gitUnstage,
  gitStageAll,
  gitUnstageAll,
  gitCommit,
  gitPush,
  gitPull,
  gitFetch,
  gitGenerateCommitMessage,
  type GitFile,
} from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { DiffViewer, type DiffTarget } from "./DiffViewer";
import { WorktreeSection } from "./WorktreeSection";

/** Files whose index (staged) side has a change. */
const isStaged = (f: GitFile) => f.x !== "." && f.x !== "?";
/** Files whose worktree (unstaged) side has a change (incl. untracked). */
const isUnstaged = (f: GitFile) => f.y !== ".";

function statusLabel(c: string): string {
  switch (c) {
    case "M": return "M";
    case "A": return "A";
    case "D": return "D";
    case "R": return "R";
    case "C": return "C";
    case "U": return "U";
    case "?": return "U";
    default: return c;
  }
}

function statusColor(c: string): string {
  switch (c) {
    case "M": return "text-amber-400";
    case "A": case "?": return "text-emerald-400";
    case "D": return "text-red-400";
    case "R": case "C": return "text-sky-400";
    case "U": return "text-orange-400";
    default: return "text-muted-foreground";
  }
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}
function dirName(p: string): string {
  const i = p.replace(/\\/g, "/").lastIndexOf("/");
  return i >= 0 ? p.slice(0, i) : "";
}

export function SourceControlPanel() {
  const activeUiId = useTerminalStore((s) => s.activeUiId);
  const tabs = useTerminalStore((s) => s.tabs);
  const cwd = tabs.find((t) => t.uiId === activeUiId)?.cwd;

  const qc = useQueryClient();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffTarget | null>(null);

  const { data: status, isFetching } = useQuery({
    queryKey: ["git-status", cwd],
    queryFn: () => (cwd ? gitStatusFull(cwd) : Promise.resolve(null)),
    enabled: !!cwd,
    refetchInterval: 2500,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["git-status", cwd] });

  const run = async (fn: () => Promise<unknown>) => {
    if (!cwd) return;
    setError(null);
    setBusy(true);
    try {
      await fn();
      await invalidate();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const onSync = async () => {
    if (!cwd) return;
    setError(null);
    setBusy(true);
    try {
      await gitPull(cwd);
      await gitPush(cwd);
      await invalidate();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const onCommit = async () => {
    if (!cwd || !message.trim()) return;
    setError(null);
    setBusy(true);
    try {
      await gitCommit(cwd, message);
      setMessage("");
      await invalidate();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const onGenerate = async () => {
    if (!cwd) return;
    setError(null);
    setAiBusy(true);
    try {
      const msg = await gitGenerateCommitMessage(cwd);
      setMessage(msg);
    } catch (e) {
      setError(String(e));
    } finally {
      setAiBusy(false);
    }
  };

  if (!cwd) {
    return (
      <aside className="flex h-full w-72 flex-col border-r border-border bg-card/40 select-none">
        <Header />
        <div className="flex flex-1 items-center justify-center px-4 text-center font-mono text-xs text-muted-foreground">
          Open a terminal in a folder to use Source Control.
        </div>
      </aside>
    );
  }

  if (status === null || status === undefined) {
    return (
      <aside className="flex h-full w-72 flex-col border-r border-border bg-card/40 select-none">
        <Header />
        <div className="flex flex-1 items-center justify-center px-4 text-center font-mono text-xs text-muted-foreground">
          {isFetching ? "Loading…" : "Not a git repository."}
        </div>
      </aside>
    );
  }

  const files = status.files;
  const staged = files.filter(isStaged);
  const unstaged = files.filter(isUnstaged);
  const hasStaged = staged.length > 0;
  const diffFiles: DiffTarget[] = [
    ...staged.map((f) => ({ path: f.path, staged: true })),
    ...unstaged.map((f) => ({ path: f.path, staged: false })),
  ];

  const repoName = baseName(status.repoRoot);

  return (
    <aside className="flex h-full w-72 flex-col border-r border-border bg-card/40 select-none">
      <Header />

      {/* Repo + branch */}
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <GitBranch className="size-3.5 shrink-0 text-primary/80" />
        <span className="truncate font-mono text-xs text-foreground" title={status.repoRoot}>
          {repoName}
        </span>
        <span className="ml-auto flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
          {status.branch}
          {status.behind > 0 && (
            <span className="flex items-center"><ArrowDown className="size-3" />{status.behind}</span>
          )}
          {status.ahead > 0 && (
            <span className="flex items-center"><ArrowUp className="size-3" />{status.ahead}</span>
          )}
        </span>
      </div>

      {/* Sync actions */}
      <div className="flex items-center gap-1 border-b border-border px-2 py-1">
        <ToolbarBtn title="Pull" onClick={() => run(() => gitPull(cwd))} disabled={busy}>
          <ArrowDown className="size-3.5" />
        </ToolbarBtn>
        <ToolbarBtn title="Push" onClick={() => run(() => gitPush(cwd))} disabled={busy}>
          <ArrowUp className="size-3.5" />
        </ToolbarBtn>
        <ToolbarBtn title="Fetch" onClick={() => run(() => gitFetch(cwd))} disabled={busy}>
          <RefreshCw className="size-3.5" />
        </ToolbarBtn>
        <ToolbarBtn title="Refresh" onClick={() => invalidate()} disabled={busy}>
          <RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} />
        </ToolbarBtn>
      </div>

      {/* Sync Changes (pull then push) */}
      <div className="border-b border-border px-2 py-1.5">
        <button
          type="button"
          onClick={onSync}
          disabled={busy}
          title="Sync Changes (pull then push)"
          className="flex w-full items-center justify-center gap-2 rounded bg-primary/90 px-2 py-1.5 font-mono text-xs text-primary-foreground transition-colors hover:bg-primary disabled:opacity-40"
        >
          <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
          Sync Changes
          {(status.behind > 0 || status.ahead > 0) && (
            <span className="flex items-center gap-1.5 text-[11px]">
              {status.behind > 0 && (
                <span className="flex items-center"><ArrowDown className="size-3" />{status.behind}</span>
              )}
              {status.ahead > 0 && (
                <span className="flex items-center"><ArrowUp className="size-3" />{status.ahead}</span>
              )}
            </span>
          )}
        </button>
      </div>

      {/* Commit message + actions */}
      <div className="border-b border-border p-2">
        <div className="relative">
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={`Message (commit on "${status.branch}")`}
            rows={3}
            className="w-full resize-none rounded border border-border bg-background px-2 py-1.5 pr-8 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-primary/50"
          />
          <button
            type="button"
            onClick={onGenerate}
            disabled={aiBusy || !hasStaged}
            title={hasStaged ? "Generate commit message with AI" : "Stage changes first"}
            className="absolute right-1.5 top-1.5 rounded p-1 text-muted-foreground hover:bg-accent hover:text-primary disabled:opacity-30"
          >
            {aiBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          </button>
        </div>
        <button
          type="button"
          onClick={onCommit}
          disabled={busy || !message.trim() || !hasStaged}
          className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded bg-primary/90 px-2 py-1.5 font-mono text-xs text-primary-foreground transition-colors hover:bg-primary disabled:opacity-40"
        >
          <Check className="size-3.5" />
          Commit
        </button>
        {error && (
          <p className="mt-1.5 max-h-20 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-destructive">
            {error}
          </p>
        )}
      </div>

      {/* Changes list */}
      <div className="flex-1 overflow-y-auto">
        {staged.length > 0 && (
          <FileGroup
            title="Staged Changes"
            count={staged.length}
            action={{ icon: Minus, title: "Unstage all", onClick: () => run(() => gitUnstageAll(cwd)) }}
            files={staged}
            side="staged"
            onAct={(p) => run(() => gitUnstage(cwd, [p]))}
            onOpen={(p) => setDiff({ path: p, staged: true })}
            actIcon={Minus}
            actTitle="Unstage"
          />
        )}
        {unstaged.length > 0 && (
          <FileGroup
            title="Changes"
            count={unstaged.length}
            action={{ icon: Plus, title: "Stage all", onClick: () => run(() => gitStageAll(cwd)) }}
            files={unstaged}
            side="unstaged"
            onAct={(p) => run(() => gitStage(cwd, [p]))}
            onOpen={(p) => setDiff({ path: p, staged: false })}
            actIcon={Plus}
            actTitle="Stage"
          />
        )}
        {files.length === 0 && (
          <p className="px-3 py-6 text-center font-mono text-xs text-muted-foreground">
            No changes.
          </p>
        )}
      </div>

      <WorktreeSection cwd={cwd} />
      <DiffViewer
        cwd={cwd}
        files={diffFiles}
        selected={diff}
        onSelect={setDiff}
        onClose={() => setDiff(null)}
      />
    </aside>
  );
}

function Header() {
  return (
    <div className="flex items-center gap-1.5 border-b border-border px-3 py-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
      <GitBranch className="size-3" />
      Source Control
    </div>
  );
}

function ToolbarBtn({
  children, title, onClick, disabled,
}: { children: React.ReactNode; title: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function FileGroup({
  title, count, action, files, side, onAct, onOpen, actIcon: ActIcon, actTitle,
}: {
  title: string;
  count: number;
  action: { icon: typeof Plus; title: string; onClick: () => void };
  files: GitFile[];
  side: "staged" | "unstaged";
  onAct: (path: string) => void;
  onOpen: (path: string) => void;
  actIcon: typeof Plus;
  actTitle: string;
}) {
  return (
    <div>
      <div className="group flex items-center gap-1 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
        <span>{title}</span>
        <span className="rounded bg-muted px-1 text-[9px] text-muted-foreground">{count}</span>
        <button
          type="button"
          title={action.title}
          aria-label={action.title}
          onClick={action.onClick}
          className="ml-auto rounded p-0.5 opacity-0 transition-opacity hover:bg-accent group-hover:opacity-100"
        >
          <action.icon className="size-3.5" />
        </button>
      </div>
      <ul>
        {files.map((f) => {
          const code = side === "staged" ? f.x : f.y;
          return (
            <li
              key={`${side}-${f.path}`}
              className="group flex items-center gap-2 px-3 py-1 font-mono text-xs hover:bg-accent/40"
            >
              <button
                type="button"
                onClick={() => onOpen(f.path)}
                title={`Show diff: ${f.path}`}
                className="flex min-w-0 items-center gap-2 text-left"
              >
                <span className="truncate text-foreground">{baseName(f.path)}</span>
                <span className="truncate text-[10px] text-muted-foreground/60">{dirName(f.path)}</span>
              </button>
              <span className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  title={actTitle}
                  aria-label={`${actTitle} ${f.path}`}
                  onClick={() => onAct(f.path)}
                  className="rounded p-0.5 opacity-0 hover:bg-accent group-hover:opacity-100"
                >
                  <ActIcon className="size-3.5" />
                </button>
                <span className={cn("w-3 text-center font-semibold", statusColor(code))}>
                  {statusLabel(code)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
