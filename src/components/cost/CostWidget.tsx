import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DollarSign, TrendingUp, X, Gauge } from "lucide-react";
import {
  getCostToday,
  getCostTotal,
  getCostSessions,
  getClaudeUsage,
  type RateLimitWindow,
} from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useOverlay } from "@/hooks/useOverlay";

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return `${n}`;
}

function formatUsd(n: number): string {
  if (n < 0.01) return "<$0.01";
  return `$${n.toFixed(2)}`;
}

/** Compact widget for the sidebar footer — shows today's token total + cost. */
export function CostWidgetCompact({ onClick }: { onClick: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ["cost", "today"],
    queryFn: getCostToday,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });

  if (isLoading || !data) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="flex w-full items-center gap-1.5 px-3 py-1.5 font-mono text-[10px] text-muted-foreground/60 transition-colors hover:bg-accent/30 hover:text-foreground"
      >
        <DollarSign className="size-3" />
        <span>—</span>
      </button>
    );
  }

  const totalTokens =
    data.inputTokens +
    data.outputTokens +
    data.cacheReadTokens +
    data.cacheCreationTokens;

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-1.5 px-3 py-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:bg-accent/30 hover:text-foreground"
      title="Today's Claude Code and Codex CLI usage. Click for details."
    >
      <DollarSign className="size-3 text-agent-done/80" />
      <span className="text-foreground">{formatUsd(data.estimatedUsd)}</span>
      <span className="text-muted-foreground/70">·</span>
      <span>{formatTokens(totalTokens)} tok</span>
      <span className="ml-auto text-muted-foreground/40">today</span>
    </button>
  );
}

// ---- Plan usage (5h session + weekly limits) ----

function pctBarColor(p: number): string {
  if (p >= 80) return "bg-red-500";
  if (p >= 50) return "bg-yellow-500";
  return "bg-agent-done";
}

function resetText(resetsAt?: number): string {
  if (!resetsAt) return "";
  const mins = Math.round((resetsAt * 1000 - Date.now()) / 60_000);
  if (mins <= 0) return "";
  if (mins >= 1440) return `${Math.floor(mins / 1440)}d${Math.floor((mins % 1440) / 60)}h`;
  if (mins >= 60) return `${Math.floor(mins / 60)}h${mins % 60}m`;
  return `${mins}m`;
}

function UsageBar({
  label,
  win,
}: {
  label: string;
  win: RateLimitWindow;
}) {
  const pct = Math.min(100, Math.max(0, win.used_percentage ?? 0));
  const rt = resetText(win.resets_at);
  return (
    <div
      className="flex items-center gap-1.5 text-muted-foreground"
      title={`${label} window: ${pct.toFixed(0)}% used${rt ? `, resets ${rt}` : ""}`}
    >
      <span className="w-5 shrink-0 text-muted-foreground/60">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
        <div
          className={cn("h-full rounded-full transition-all", pctBarColor(pct))}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-7 shrink-0 text-right text-foreground">
        {Math.round(pct)}%
      </span>
      <span className="w-12 shrink-0 text-right text-muted-foreground/50">
        {rt}
      </span>
    </div>
  );
}

interface UsageWindow {
  key: string;
  label: string;
  win: RateLimitWindow;
}

/** Pull known plan windows out of loosely-typed Claude/Codex usage objects. */
function pickWindows(
  rl: Record<string, RateLimitWindow | null> | null | undefined,
): UsageWindow[] {
  if (!rl) return [];
  const out: UsageWindow[] = [];
  const fiveHour = rl["five_hour"] ?? null;
  if (fiveHour?.used_percentage != null) {
    out.push({ key: "5h", label: "5h", win: fiveHour });
  }
  const weekly = rl["weekly"] ?? rl["seven_day"] ?? rl["week"] ?? null;
  if (weekly?.used_percentage != null) {
    out.push({ key: "wk", label: "wk", win: weekly });
  }
  const codex = rl["codex"] ?? rl["primary"] ?? null;
  if (out.length === 0 && codex?.used_percentage != null) {
    out.push({ key: "codex", label: "plan", win: codex });
  }
  return out;
}

/** Compact plan-usage widget for the sidebar footer (below cost). */
export function PlanUsageCompact() {
  const { data } = useQuery({
    queryKey: ["claude-usage"],
    queryFn: getClaudeUsage,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });
  const windows = pickWindows(data?.rateLimits);
  if (windows.length === 0) return null;
  const provider = data?.provider ?? "Agent";
  return (
    <div className="flex flex-col gap-1 px-3 py-1.5 font-mono text-[10px]">
      <div className="flex items-center gap-1 text-muted-foreground/40">
        <Gauge className="size-2.5" />
        <span className="uppercase tracking-wider">{provider} plan</span>
      </div>
      {windows.map((w) => (
        <UsageBar key={w.key} label={w.label} win={w.win} />
      ))}
    </div>
  );
}

/** Fuller plan-limits card for the cost modal. */
function PlanLimitsCard() {
  const { data } = useQuery({
    queryKey: ["claude-usage"],
    queryFn: getClaudeUsage,
    refetchInterval: 15_000,
  });
  const windows = pickWindows(data?.rateLimits);

  if (windows.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-card/50 p-4 font-mono text-[11px] text-muted-foreground">
        <div className="mb-1 flex items-center gap-1.5 text-foreground">
          <Gauge className="size-3.5" /> Plan limits
        </div>
        No plan-usage data yet — run a Claude Code or Codex CLI session in any
        tab and its plan limits will appear here.
      </div>
    );
  }

  const ageMin =
    data?.updatedAt != null
      ? Math.round(Date.now() / 1000 / 60 - data.updatedAt / 60)
      : null;
  const ageText =
    ageMin == null
      ? ""
      : ageMin <= 1
        ? "updated just now"
        : ageMin >= 60
          ? `updated ${Math.floor(ageMin / 60)}h ago`
          : `updated ${ageMin}m ago`;
  const sourceLabel =
    data?.provider === "Codex"
      ? "from Codex CLI session logs"
      : data?.provider === "Claude"
        ? "from Claude Code status line"
        : "from agent session logs";

  return (
    <div className="rounded-lg border border-border bg-card/50 p-4">
      <div className="mb-3 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
        <Gauge className="size-3" /> Plan limits
      </div>
      <div className="flex flex-col gap-2 font-mono text-xs">
        {windows.map((w) => (
          <UsageBar key={w.key} label={w.label} win={w.win} />
        ))}
      </div>
      <div className="mt-2 font-mono text-[10px] text-muted-foreground/50">
        {ageText}
        {ageText && " · "}{sourceLabel}
      </div>
    </div>
  );
}

/** Modal showing full breakdown by session. */
export function CostDetailModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  useOverlay(open);
  const [tab, setTab] = useState<"today" | "all" | "sessions">("today");

  const { data: today } = useQuery({
    queryKey: ["cost", "today"],
    queryFn: getCostToday,
    refetchInterval: open ? 15_000 : false,
    enabled: open,
  });
  const { data: total } = useQuery({
    queryKey: ["cost", "total"],
    queryFn: getCostTotal,
    refetchInterval: open ? 30_000 : false,
    enabled: open && tab === "all",
  });
  const { data: sessions = [] } = useQuery({
    queryKey: ["cost", "sessions"],
    queryFn: () => getCostSessions(30),
    refetchInterval: open ? 15_000 : false,
    enabled: open && tab === "sessions",
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex h-[78vh] w-[88vw] max-w-3xl flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-2xl">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <TrendingUp className="size-4 text-primary" />
          <span className="font-mono text-sm font-semibold">
            Agent Usage
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">
            Claude cost estimate, Claude/Codex tokens
          </span>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            <X className="size-3.5" />
          </button>
        </header>

        <div className="flex gap-1 border-b border-border px-2 py-1">
          {(["today", "all", "sessions"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={cn(
                "rounded px-3 py-1 font-mono text-xs capitalize",
                tab === t
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              {t === "today"
                ? "Today"
                : t === "all"
                  ? "All time"
                  : "By session"}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {tab === "today" && (
            <div className="flex flex-col gap-3">
              <PlanLimitsCard />
              {today && <SummaryCard data={today} label="Today" />}
            </div>
          )}
          {tab === "all" && total && (
            <SummaryCard data={total} label="All time" />
          )}
          {tab === "sessions" && (
            <ul className="flex flex-col gap-1">
              {sessions.length === 0 ? (
                <li className="text-center font-mono text-xs text-muted-foreground py-8">
                  No sessions with usage data yet
                </li>
              ) : (
                sessions.map((s) => {
                  const totalTok =
                    s.usage.inputTokens +
                    s.usage.outputTokens +
                    s.usage.cacheReadTokens +
                    s.usage.cacheCreationTokens;
                  const date = new Date(s.lastModifiedMs);
                  return (
                    <li
                      key={`${s.project}-${s.sessionId}`}
                      className="flex items-center gap-3 rounded border border-border/40 bg-card/40 px-3 py-2 font-mono text-xs"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="truncate text-foreground">
                          {s.provider} / {s.project}
                        </div>
                        <div className="text-[10px] text-muted-foreground/60">
                          {s.sessionId.slice(0, 8)} ·{" "}
                          {date.toLocaleString(undefined, {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                          {" · "}
                          {s.usage.turnCount} turns
                        </div>
                      </div>
                      <div className="text-right">
                        {s.provider === "Codex" ? (
                          <div
                            className="text-muted-foreground/50"
                            title="Codex plan usage is token-based, not billed per token"
                          >
                            —
                          </div>
                        ) : (
                          <div className="text-foreground">
                            {formatUsd(s.usage.estimatedUsd)}
                          </div>
                        )}
                        <div className="text-[10px] text-muted-foreground/60">
                          {formatTokens(totalTok)} tokens
                        </div>
                      </div>
                    </li>
                  );
                })
              )}
            </ul>
          )}
        </div>

        <footer className="border-t border-border px-3 py-2 font-mono text-[10px] text-muted-foreground/60 leading-relaxed">
          Estimates based on Sonnet 4.6 pricing: $3/Mtok input · $15/Mtok
          output · $3.75/Mtok cache write · $0.30/Mtok cache read. Real costs
          vary by model used.
        </footer>
      </div>
    </div>
  );
}

function SummaryCard({ data, label }: { data: import("@/lib/tauri").CostSummary; label: string }) {
  const totalTok =
    data.inputTokens +
    data.outputTokens +
    data.cacheReadTokens +
    data.cacheCreationTokens;
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-lg border border-border bg-card/50 p-4">
        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
          {label}
        </div>
        <div className="mt-2 flex items-baseline gap-3">
          <span className="font-mono text-3xl font-bold text-foreground">
            {formatUsd(data.estimatedUsd)}
          </span>
          <span className="font-mono text-sm text-muted-foreground">
            {formatTokens(totalTok)} total tokens
          </span>
        </div>
        <div className="mt-1 font-mono text-[10px] text-muted-foreground/70">
          {data.sessionCount} sessions · {data.turnCount} assistant turns
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 font-mono text-xs">
        <StatBox label="Input" value={formatTokens(data.inputTokens)} />
        <StatBox label="Output" value={formatTokens(data.outputTokens)} />
        <StatBox label="Cache read" value={formatTokens(data.cacheReadTokens)} />
        <StatBox
          label="Cache write"
          value={formatTokens(data.cacheCreationTokens)}
        />
      </div>
    </div>
  );
}

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-border/50 bg-card/30 px-3 py-2">
      <div className="text-[10px] uppercase text-muted-foreground/60">
        {label}
      </div>
      <div className="text-base text-foreground">{value}</div>
    </div>
  );
}
