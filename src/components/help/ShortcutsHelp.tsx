import { useEffect } from "react";
import { X, Keyboard } from "lucide-react";
import { useOverlay } from "@/hooks/useOverlay";

interface ShortcutsHelpProps {
  open: boolean;
  onClose: () => void;
}

interface Shortcut {
  keys: string[];
  action: string;
  note?: string;
}

interface Group {
  label: string;
  shortcuts: Shortcut[];
}

const GROUPS: Group[] = [
  {
    label: "Tabs & Workspaces",
    shortcuts: [
      { keys: ["Ctrl", "K"], action: "Open command palette (search every action)" },
      { keys: ["Ctrl", "Tab"], action: "Switch to next tab" },
      { keys: ["Ctrl", "Shift", "Tab"], action: "Switch to previous tab" },
    ],
  },
  {
    label: "Pane splits",
    shortcuts: [
      { keys: ["Ctrl", "D"], action: "Split active pane → right (horizontal)" },
      {
        keys: ["Ctrl", "Shift", "D"],
        action: "Split active pane → down (vertical)",
      },
      {
        keys: ["Ctrl", "Shift", "S"],
        action: "Screenshot active pane → clipboard",
      },
      { keys: ["Click pane"], action: "Activate clicked pane" },
      { keys: ["Right-click pane"], action: "Context menu: Copy / Paste / Split / Clear / Close" },
    ],
  },
  {
    label: "Panels",
    shortcuts: [
      { keys: ["Ctrl", "Shift", "T"], action: "Toggle Kerjaan (task kantor)" },
      {
        keys: ["Ctrl", "Shift", "A"],
        action: "Toggle AI Chat (your own API key, any OpenAI-compatible model)",
        note: "In the composer: Enter sends, Shift+Enter adds a new line",
      },
      { keys: ["Ctrl", "Shift", "M"], action: "Open Mailbox (cross-agent channels)" },
      { keys: ["Ctrl", ","], action: "Open Settings" },
      { keys: ["Ctrl", "?"], action: "Open this shortcuts help" },
    ],
  },
  {
    label: "Font zoom",
    shortcuts: [
      { keys: ["Ctrl", "="], action: "Increase terminal font size" },
      { keys: ["Ctrl", "-"], action: "Decrease terminal font size" },
      { keys: ["Ctrl", "0"], action: "Reset font size to default (13px)" },
    ],
  },
  {
    label: "App",
    shortcuts: [
      {
        keys: ["X button"],
        action: "Hide window to tray (app keeps running)",
        note: "Right-click tray icon → Quit to fully exit",
      },
      { keys: ["Left-click tray"], action: "Show window" },
    ],
  },
  {
    label: "Inside terminal (xterm.js)",
    shortcuts: [
      { keys: ["Ctrl", "C"], action: "Send SIGINT to running command" },
      { keys: ["Ctrl", "Shift", "C"], action: "Copy selection" },
      { keys: ["Ctrl", "Shift", "V"], action: "Paste" },
      {
        keys: ["Click localhost link"],
        action: "Open URL in embedded browser pane",
      },
    ],
  },
];

export function ShortcutsHelp({ open, onClose }: ShortcutsHelpProps) {
  useOverlay(open);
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

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex h-[80vh] w-[88vw] max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-2xl">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Keyboard className="size-4 text-primary" />
          <span className="font-mono text-sm font-semibold">Keyboard Shortcuts</span>
          <span className="font-mono text-[10px] text-muted-foreground">
            press Ctrl+K for searchable command palette
          </span>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            aria-label="Close"
          >
            <X className="size-3.5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {GROUPS.map((group) => (
            <section key={group.label} className="mb-5">
              <h3 className="mb-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
                {group.label}
              </h3>
              <ul className="flex flex-col gap-1">
                {group.shortcuts.map((s, i) => (
                  <li
                    key={i}
                    className="flex items-center gap-3 rounded px-2 py-1.5 font-mono text-xs hover:bg-accent/30"
                  >
                    <div className="flex shrink-0 items-center gap-1 min-w-[180px]">
                      {s.keys.map((k, j) => (
                        <span key={j} className="flex items-center gap-1">
                          {j > 0 && (
                            <span className="text-muted-foreground/40">+</span>
                          )}
                          <kbd className="inline-flex items-center justify-center rounded border border-border bg-secondary px-1.5 py-0.5 min-w-[24px] text-[10px] text-foreground">
                            {k}
                          </kbd>
                        </span>
                      ))}
                    </div>
                    <div className="flex-1">
                      <div className="text-foreground">{s.action}</div>
                      {s.note && (
                        <div className="mt-0.5 text-[10px] text-muted-foreground/70">
                          {s.note}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <footer className="border-t border-border px-3 py-1.5 font-mono text-[10px] text-muted-foreground/60">
          Esc to close · See README for SSH connect, mailbox helper functions, and more
        </footer>
      </div>
    </div>
  );
}
