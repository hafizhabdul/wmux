import { useEffect, useMemo, useState } from "react";
import {
  X,
  Send,
  Hash,
  Plus,
  Trash2,
  Copy as CopyIcon,
  Terminal as TerminalIcon,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  mailboxClear,
  mailboxHelperBash,
  mailboxHelperPowershell,
  mailboxHistory,
  mailboxListChannels,
  mailboxSend,
} from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useOverlay } from "@/hooks/useOverlay";

interface MailboxPanelProps {
  open: boolean;
  onClose: () => void;
}

export function MailboxPanel({ open, onClose }: MailboxPanelProps) {
  useOverlay(open);
  const qc = useQueryClient();
  const [selectedChannel, setSelectedChannel] = useState<string | null>(null);
  const [newChannel, setNewChannel] = useState("");
  const [draft, setDraft] = useState("");
  const [helperOpen, setHelperOpen] = useState<"ps" | "bash" | null>(null);
  const [copiedFeedback, setCopiedFeedback] = useState(false);

  const { data: channels = [] } = useQuery({
    queryKey: ["mailbox", "channels"],
    queryFn: mailboxListChannels,
    refetchInterval: open ? 2000 : false,
    enabled: open,
  });

  const { data: messages = [] } = useQuery({
    queryKey: ["mailbox", "history", selectedChannel ?? ""],
    queryFn: () =>
      selectedChannel ? mailboxHistory(selectedChannel, 200) : Promise.resolve([]),
    refetchInterval: open && selectedChannel ? 1500 : false,
    enabled: open && !!selectedChannel,
  });

  const { data: helperPs } = useQuery({
    queryKey: ["mailbox", "helper-ps"],
    queryFn: mailboxHelperPowershell,
    staleTime: Infinity,
    enabled: helperOpen === "ps",
  });
  const { data: helperBash } = useQuery({
    queryKey: ["mailbox", "helper-bash"],
    queryFn: mailboxHelperBash,
    staleTime: Infinity,
    enabled: helperOpen === "bash",
  });

  // Auto-select first channel when opening
  useEffect(() => {
    if (!open) return;
    if (!selectedChannel && channels.length > 0 && channels[0]) {
      setSelectedChannel(channels[0]);
    }
  }, [open, channels, selectedChannel]);

  // Esc to close
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const sortedMessages = useMemo(
    () => [...messages].sort((a, b) => a.timestampMs - b.timestampMs),
    [messages],
  );

  const handleSend = async () => {
    const channel = (selectedChannel ?? "").trim();
    const text = draft.trim();
    if (!channel || !text) return;
    await mailboxSend(channel, text, { sender: "wmux-ui" });
    setDraft("");
    qc.invalidateQueries({ queryKey: ["mailbox", "history", channel] });
  };

  const handleCreateChannel = () => {
    const name = newChannel.trim();
    if (!name) return;
    const safe = name.replace(/[^A-Za-z0-9_-]/g, "");
    if (!safe) return;
    setSelectedChannel(safe);
    setNewChannel("");
    // Send a "channel created" stub so the file exists in listing.
    mailboxSend(safe, "(channel created)", {
      sender: "wmux-ui",
      kind: "info",
    }).then(() => {
      qc.invalidateQueries({ queryKey: ["mailbox", "channels"] });
    });
  };

  const handleClearChannel = async () => {
    if (!selectedChannel) return;
    if (!confirm(`Clear all messages in #${selectedChannel}?`)) return;
    await mailboxClear(selectedChannel);
    qc.invalidateQueries({ queryKey: ["mailbox", "channels"] });
    qc.invalidateQueries({ queryKey: ["mailbox", "history", selectedChannel] });
    setSelectedChannel(null);
  };

  const copyHelper = (script: string) => {
    navigator.clipboard.writeText(script).then(() => {
      setCopiedFeedback(true);
      setTimeout(() => setCopiedFeedback(false), 1500);
    });
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[80vh] w-[90vw] max-w-4xl flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-2xl">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Hash className="size-4 text-primary" />
          <span className="font-mono text-sm font-semibold">Mailbox</span>
          <span className="font-mono text-[10px] text-muted-foreground">
            cross-tab agent communication
          </span>
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => setHelperOpen(helperOpen === "ps" ? null : "ps")}
              className={cn(
                "rounded px-2 py-1 font-mono text-[10px]",
                helperOpen === "ps"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              PowerShell helper
            </button>
            <button
              type="button"
              onClick={() => setHelperOpen(helperOpen === "bash" ? null : "bash")}
              className={cn(
                "rounded px-2 py-1 font-mono text-[10px]",
                helperOpen === "bash"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              Bash helper
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              aria-label="Close mailbox"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </header>

        {helperOpen ? (
          <HelperView
            kind={helperOpen}
            script={helperOpen === "ps" ? (helperPs ?? "") : (helperBash ?? "")}
            copied={copiedFeedback}
            onCopy={() =>
              copyHelper(
                (helperOpen === "ps" ? helperPs : helperBash) ?? "",
              )
            }
            onBack={() => setHelperOpen(null)}
          />
        ) : (
          <div className="flex flex-1 overflow-hidden">
            {/* Channel list */}
            <aside className="flex w-48 shrink-0 flex-col border-r border-border bg-card/30">
              <div className="border-b border-border p-2">
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newChannel}
                    onChange={(e) => setNewChannel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleCreateChannel();
                    }}
                    placeholder="new-channel"
                    className="flex-1 rounded bg-secondary px-2 py-1 font-mono text-[11px] outline-none focus:ring-1 focus:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={handleCreateChannel}
                    className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                    aria-label="Create channel"
                    title="Create channel"
                  >
                    <Plus className="size-3.5" />
                  </button>
                </div>
              </div>
              <ul className="flex-1 overflow-y-auto p-1">
                {channels.length === 0 ? (
                  <li className="px-2 py-3 font-mono text-[11px] text-muted-foreground">
                    No channels yet
                  </li>
                ) : (
                  channels.map((c) => (
                    <li key={c}>
                      <button
                        type="button"
                        onClick={() => setSelectedChannel(c)}
                        className={cn(
                          "flex w-full items-center gap-1.5 rounded px-2 py-1 font-mono text-[11px] text-left",
                          c === selectedChannel
                            ? "bg-accent text-accent-foreground"
                            : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                        )}
                      >
                        <Hash className="size-3 shrink-0 text-muted-foreground/60" />
                        <span className="truncate">{c}</span>
                      </button>
                    </li>
                  ))
                )}
              </ul>
            </aside>

            {/* Messages + send */}
            <section className="flex flex-1 flex-col">
              {selectedChannel ? (
                <>
                  <div className="flex items-center justify-between border-b border-border px-3 py-1.5">
                    <span className="font-mono text-xs text-foreground">
                      #{selectedChannel}
                    </span>
                    <button
                      type="button"
                      onClick={handleClearChannel}
                      className="flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                      title="Clear all messages"
                    >
                      <Trash2 className="size-3" />
                      Clear
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto p-2">
                    {sortedMessages.length === 0 ? (
                      <div className="flex h-full items-center justify-center font-mono text-xs text-muted-foreground">
                        No messages yet — be the first to post
                      </div>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {sortedMessages.map((m, i) => {
                          const t = new Date(m.timestampMs);
                          const time = t.toLocaleTimeString(undefined, {
                            hour12: false,
                          });
                          return (
                            <li
                              key={`${m.timestampMs}-${i}`}
                              className="flex items-start gap-2 rounded px-2 py-1 font-mono text-xs hover:bg-accent/30"
                            >
                              <span className="text-muted-foreground/60 text-[10px] mt-0.5 shrink-0 tabular-nums">
                                {time}
                              </span>
                              <span
                                className={cn(
                                  "shrink-0 text-[11px]",
                                  m.kind === "error"
                                    ? "text-destructive"
                                    : m.kind === "result"
                                      ? "text-agent-done"
                                      : m.kind === "request"
                                        ? "text-agent-needs-input"
                                        : "text-primary",
                                )}
                              >
                                {m.sender}
                                {m.sessionId ? `[${m.sessionId}]` : ""}:
                              </span>
                              <span className="flex-1 whitespace-pre-wrap break-words">
                                {m.message}
                              </span>
                              {m.kind && (
                                <span className="text-[10px] uppercase text-muted-foreground/50 shrink-0">
                                  {m.kind}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                  <div className="flex items-center gap-2 border-t border-border p-2">
                    <input
                      type="text"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                      placeholder={`Post to #${selectedChannel}…`}
                      className="flex-1 rounded bg-secondary px-3 py-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
                    />
                    <button
                      type="button"
                      onClick={handleSend}
                      disabled={!draft.trim()}
                      className="flex items-center gap-1 rounded bg-primary px-3 py-1.5 font-mono text-xs text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
                    >
                      <Send className="size-3" />
                      Send
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex h-full items-center justify-center font-mono text-xs text-muted-foreground">
                  Select or create a channel to start
                </div>
              )}
            </section>
          </div>
        )}

        <footer className="flex items-center justify-between border-t border-border px-3 py-1.5 font-mono text-[10px] text-muted-foreground/60">
          <span>Storage: %APPDATA%\wmux\mailbox\&lt;channel&gt;.jsonl</span>
          <span>Esc to close</span>
        </footer>
      </div>
    </div>
  );
}

function HelperView({
  kind,
  script,
  copied,
  onCopy,
  onBack,
}: {
  kind: "ps" | "bash";
  script: string;
  copied: boolean;
  onCopy: () => void;
  onBack: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
        <TerminalIcon className="size-3.5 text-muted-foreground" />
        <span className="font-mono text-xs">
          {kind === "ps"
            ? "PowerShell helper — add to $PROFILE"
            : "Bash/Zsh helper — add to ~/.bashrc or ~/.zshrc"}
        </span>
        <button
          type="button"
          onClick={onBack}
          className="ml-auto rounded px-2 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-accent hover:text-accent-foreground"
        >
          ← back to channels
        </button>
        <button
          type="button"
          onClick={onCopy}
          className="flex items-center gap-1 rounded bg-primary px-2 py-0.5 font-mono text-[10px] text-primary-foreground hover:bg-primary/90"
        >
          <CopyIcon className="size-3" />
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
      <pre className="flex-1 overflow-auto bg-card/30 p-3 font-mono text-[11px] text-foreground whitespace-pre-wrap allow-select">
        {script}
      </pre>
      <div className="border-t border-border bg-card/20 px-3 py-2 font-mono text-[10px] text-muted-foreground">
        Usage: <code className="text-foreground">wmux-send results "task complete"</code> from any shell.
        Channel name accepts <code>a-z 0-9 _ -</code>; invalid chars are stripped.
      </div>
    </div>
  );
}
