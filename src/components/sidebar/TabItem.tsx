import { useQuery } from "@tanstack/react-query";
import { X, GitBranch } from "lucide-react";
import { getGitStatus } from "@/lib/tauri";
import type { Tab } from "@/stores/terminalStore";
import { cn } from "@/lib/utils";
import { agentLabel } from "@/lib/agents";

interface TabItemProps {
  tab: Tab;
  active: boolean;
  /** Total number of panes in this tab's split tree (1 for unsplit). */
  paneCount?: number | undefined;
  onActivate: () => void;
  onClose: () => void;
}

export function TabItem({
  tab,
  active,
  paneCount,
  onActivate,
  onClose,
}: TabItemProps) {
  const { data: git } = useQuery({
    queryKey: ["git", tab.cwd ?? ""],
    queryFn: () => (tab.cwd ? getGitStatus(tab.cwd) : Promise.resolve(null)),
    enabled: !!tab.cwd,
    // Git branch rarely changes mid-session. Poll every 30s instead of 5s
    // so we don't hammer `git rev-parse` (one subprocess per tab per refresh).
    refetchInterval: 30_000,
    staleTime: 25_000,
    refetchOnMount: false,
  });

  // Only label the agent while it's doing something — a stale session file for
  // this cwd would otherwise tag every tab opened there.
  const agent =
    tab.agent && tab.agentState && tab.agentState !== "idle"
      ? agentLabel(tab.agent)
      : null;
  const stateLabel = tab.exited
    ? "exited"
    : !tab.tabId
      ? "starting"
      : (tab.agentState ?? "idle");

  return (
    <div
      role="button"
      tabIndex={0}
      className={cn(
        "group flex items-center gap-2 rounded px-2 py-1.5 font-mono text-xs transition-colors cursor-pointer",
        active
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
      onClick={onActivate}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onActivate();
        }
      }}
    >
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          tab.exited
            ? "bg-muted-foreground"
            : !tab.tabId
              ? "bg-yellow-500 animate-pulse"
              : tab.agentState === "working"
                ? "bg-agent-working animate-pulse"
                : tab.agentState === "needs-input"
                  ? "bg-agent-needs-input"
                  : tab.agentState === "done"
                    ? "bg-agent-done"
                    : "bg-muted-foreground/40",
        )}
        aria-label={agent ? `${agent}: ${stateLabel}` : stateLabel}
        title={agent ? `${agent}: ${stateLabel}` : stateLabel}
      />
      <span className="flex-1 truncate">{tab.title}</span>
      {agent && (
        <span
          className="rounded bg-muted px-1 py-px font-mono text-[9px] text-muted-foreground leading-none"
          title={`${agent} session detected in this folder`}
        >
          {agent}
        </span>
      )}
      {paneCount && paneCount > 1 ? (
        <span
          className="rounded bg-primary/20 px-1 py-px font-mono text-[9px] text-primary leading-none"
          title={`${paneCount} panes in this tab`}
        >
          {paneCount}
        </span>
      ) : null}
      {git && (
        <span
          className="flex items-center gap-0.5 text-[10px] text-muted-foreground/80"
          title={`${git.branch}${git.dirty ? " (dirty)" : ""}`}
        >
          <GitBranch className="size-2.5" />
          <span className="max-w-[60px] truncate">{git.branch}</span>
          {git.dirty && <span className="text-yellow-500">*</span>}
        </span>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        className="opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground"
        aria-label="Close tab"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}
