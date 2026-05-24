import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import * as ContextMenu from "@radix-ui/react-context-menu";
import {
  Columns2,
  Rows2,
  Copy,
  ClipboardPaste,
  SquareDashedMousePointer,
  Eraser,
  X as XIcon,
} from "lucide-react";
import {
  killPty,
  resizePty,
  spawnPty,
  startAgentDetection,
  stopAgentDetection,
  writePty,
  type ShellInfo,
} from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useTerminalStore } from "@/stores/terminalStore";
import { useBrowserStore } from "@/stores/browserStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { CwdDetector } from "@/lib/cwdDetection";
import { getTheme } from "@/lib/themes";
import { openUrl } from "@tauri-apps/plugin-opener";

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

interface TerminalProps {
  uiId: string;
  shell: ShellInfo;
  cwd?: string | undefined;
  active: boolean;
  onReady?: ((tabId: string) => void) | undefined;
  onExit?: ((code: number) => void) | undefined;
}

export function Terminal({
  uiId,
  shell,
  cwd,
  active,
  onReady,
  onExit,
}: TerminalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const tabIdRef = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const setAgentState = useTerminalStore((s) => s.setAgentState);
  const updateTabCwd = useTerminalStore((s) => s.updateTabCwd);
  const agentState = useTerminalStore(
    (s) => s.tabs.find((t) => t.uiId === uiId)?.agentState ?? null,
  );

  // Live settings — Terminal subscribes and re-applies xterm options
  // whenever fontSize / scrollback / theme changes in Settings UI.
  const fontSize = useSettingsStore((s) => s.fontSize);
  const scrollbackLines = useSettingsStore((s) => s.scrollback);
  const themeName = useSettingsStore((s) => s.themeName);

  // Mount once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeTimeout: number | null = null;

    (async () => {
      try {
        const xterm = new XTerm({
          fontFamily: '"JetBrains Mono", Consolas, "Courier New", monospace',
          fontSize: useSettingsStore.getState().fontSize,
          lineHeight: 1.2,
          theme: getTheme(useSettingsStore.getState().themeName),
          cursorBlink: true,
          cursorStyle: "bar",
          scrollback: useSettingsStore.getState().scrollback,
          allowProposedApi: true,
          convertEol: false,
        });
        const fit = new FitAddon();
        xterm.loadAddon(fit);
        // Custom link handler: localhost → embedded browser, external → OS default
        xterm.loadAddon(
          new WebLinksAddon((_event, uri) => {
            if (/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?/i.test(uri)) {
              useBrowserStore.getState().open(uri);
            } else {
              openUrl(uri).catch((err) => console.error("openUrl failed", err));
            }
          }),
        );
        xterm.open(container);

        if (container.offsetWidth > 0 && container.offsetHeight > 0) {
          try {
            fit.fit();
          } catch {}
        }

        if (cancelled) {
          xterm.dispose();
          return;
        }

        xtermRef.current = xterm;
        fitRef.current = fit;

        const rows = xterm.rows || 24;
        const cols = xterm.cols || 80;

        const cwdDetector = new CwdDetector();
        let currentDetectedCwd: string | null = cwd ?? null;

        const id = await spawnPty(
          { program: shell.program, args: shell.args, cwd, rows, cols },
          (evt) => {
            const term = xtermRef.current;
            if (!term) return;
            if (evt.type === "output") {
              const bytes = new Uint8Array(evt.data);
              term.write(bytes);

              // CWD detection via prompt regex / OSC 7
              const text = DECODER.decode(bytes, { stream: true });
              const newCwd = cwdDetector.feed(text);
              if (newCwd && newCwd !== currentDetectedCwd) {
                currentDetectedCwd = newCwd;
                updateTabCwd(uiId, newCwd);
                // Restart agent detection with new cwd
                stopAgentDetection(uiId)
                  .catch(() => {})
                  .finally(() => {
                    startAgentDetection(uiId, newCwd, (e) => {
                      setAgentState(uiId, e.state, e.sessionId);
                    }).catch((err) =>
                      console.error("agent detection restart failed", err),
                    );
                  });
              }
            } else if (evt.type === "exit") {
              term.write(
                `\r\n\x1b[33m[Process exited with code ${evt.data.code}]\x1b[0m\r\n`,
              );
              // Only call onExit if THIS PTY id is still the live one for the tab.
              // StrictMode double-mount kills the first spawn; its late exit
              // event would otherwise stamp the live (second) PTY as exited.
              const currentTabId = useTerminalStore
                .getState()
                .tabs.find((t) => t.uiId === uiId)?.tabId;
              if (currentTabId === id) {
                onExit?.(evt.data.code);
              }
            }
          },
        );
        if (cancelled) {
          killPty(id).catch(() => {});
          return;
        }
        tabIdRef.current = id;
        setReady(true);
        onReady?.(id);

        // Start agent detection if cwd available
        if (cwd) {
          startAgentDetection(uiId, cwd, (evt) => {
            setAgentState(uiId, evt.state, evt.sessionId);
          }).catch((e) => console.error("agent detection failed", e));
        }

        xterm.onData((data) => {
          writePty(id, ENCODER.encode(data)).catch(console.error);
        });

        resizeObserver = new ResizeObserver(() => {
          if (resizeTimeout) window.clearTimeout(resizeTimeout);
          resizeTimeout = window.setTimeout(() => {
            const f = fitRef.current;
            const t = xtermRef.current;
            if (!f || !t || !tabIdRef.current) return;
            if (container.offsetWidth === 0 || container.offsetHeight === 0)
              return;
            try {
              f.fit();
              resizePty(tabIdRef.current, t.rows, t.cols).catch(console.error);
            } catch (e) {
              console.error("resize error", e);
            }
          }, 60);
        });
        resizeObserver.observe(container);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error("Terminal init error", e);
        setError(msg);
      }
    })();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (tabIdRef.current) killPty(tabIdRef.current).catch(() => {});
      stopAgentDetection(uiId).catch(() => {});
      xtermRef.current?.dispose();
      xtermRef.current = null;
      fitRef.current = null;
      tabIdRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live-apply settings: font size, scrollback, theme.
  // xterm exposes `.options` setter that triggers an internal refresh.
  useEffect(() => {
    const term = xtermRef.current;
    const fit = fitRef.current;
    if (!term) return;
    try {
      term.options.fontSize = fontSize;
      // Refit so cell grid matches new metric.
      const container = containerRef.current;
      if (
        fit &&
        container &&
        container.offsetWidth > 0 &&
        container.offsetHeight > 0
      ) {
        fit.fit();
        if (tabIdRef.current) {
          resizePty(tabIdRef.current, term.rows, term.cols).catch(
            console.error,
          );
        }
      }
    } catch (e) {
      console.error("apply fontSize failed", e);
    }
  }, [fontSize]);

  useEffect(() => {
    const term = xtermRef.current;
    if (!term) return;
    try {
      term.options.scrollback = scrollbackLines;
    } catch (e) {
      console.error("apply scrollback failed", e);
    }
  }, [scrollbackLines]);

  useEffect(() => {
    const term = xtermRef.current;
    if (!term) return;
    try {
      term.options.theme = getTheme(themeName);
    } catch (e) {
      console.error("apply theme failed", e);
    }
  }, [themeName]);

  // When becoming active, re-fit + focus
  useEffect(() => {
    if (!active) return;
    const fit = fitRef.current;
    const term = xtermRef.current;
    const container = containerRef.current;
    if (!fit || !term || !container) return;
    if (container.offsetWidth === 0 || container.offsetHeight === 0) return;
    requestAnimationFrame(() => {
      try {
        fit.fit();
        if (tabIdRef.current) {
          resizePty(tabIdRef.current, term.rows, term.cols).catch(
            console.error,
          );
        }
        term.focus();
      } catch (e) {
        console.error("activation fit error", e);
      }
    });
  }, [active]);

  // Visual ring around terminal based on agent state
  const ringClass = (() => {
    switch (agentState) {
      case "working":
        return "ring-2 ring-inset ring-agent-working/60 animate-pulse";
      case "needs-input":
        return "ring-2 ring-inset ring-agent-needs-input";
      case "done":
        return "ring-1 ring-inset ring-agent-done/40";
      default:
        return "";
    }
  })();

  const handleCopy = () => {
    const term = xtermRef.current;
    if (!term) return;
    const sel = term.getSelection();
    if (sel) navigator.clipboard.writeText(sel).catch(console.error);
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && tabIdRef.current) {
        await writePty(tabIdRef.current, ENCODER.encode(text));
      }
    } catch (e) {
      console.error("paste failed", e);
    }
  };

  const handleSelectAll = () => xtermRef.current?.selectAll();
  const handleClear = () => xtermRef.current?.clear();
  const handleSplit = (direction: "horizontal" | "vertical") =>
    useTerminalStore.getState().splitTab(uiId, direction);
  const handleClose = () => useTerminalStore.getState().removeTab(uiId);

  // With tree-based pane model, any pane can be split (no restriction).
  const canSplit = true;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          className={cn(
            "relative h-full w-full overflow-hidden bg-background transition-shadow",
            ringClass,
          )}
          onMouseDown={() => {
            // Click any pane → activate it (focus follows mouse).
            // Use mousedown (fires before xterm steals focus).
            useTerminalStore.getState().setActiveTab(uiId);
          }}
        >
          <div ref={containerRef} className="absolute inset-0 allow-select" />
          {!ready && !error && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-sm text-muted-foreground">
              Starting {shell.name}...
            </div>
          )}
          {error && (
            <div className="absolute inset-0 flex items-center justify-center p-4 font-mono text-sm text-destructive">
              Terminal error: {error}
            </div>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="z-50 min-w-[200px] overflow-hidden rounded-md border border-border bg-popover p-1 font-mono text-xs text-popover-foreground shadow-xl"
          collisionPadding={8}
        >
          <CtxItem icon={<Copy className="size-3.5" />} onSelect={handleCopy} shortcut="Ctrl+Shift+C">
            Copy
          </CtxItem>
          <CtxItem icon={<ClipboardPaste className="size-3.5" />} onSelect={handlePaste} shortcut="Ctrl+Shift+V">
            Paste
          </CtxItem>
          <CtxItem
            icon={<SquareDashedMousePointer className="size-3.5" />}
            onSelect={handleSelectAll}
          >
            Select All
          </CtxItem>
          <ContextMenu.Separator className="my-1 h-px bg-border" />
          {canSplit && (
            <>
              <CtxItem
                icon={<Columns2 className="size-3.5" />}
                onSelect={() => handleSplit("horizontal")}
                shortcut="Ctrl+D"
              >
                Split Right
              </CtxItem>
              <CtxItem
                icon={<Rows2 className="size-3.5" />}
                onSelect={() => handleSplit("vertical")}
                shortcut="Ctrl+Shift+D"
              >
                Split Down
              </CtxItem>
              <ContextMenu.Separator className="my-1 h-px bg-border" />
            </>
          )}
          <CtxItem icon={<Eraser className="size-3.5" />} onSelect={handleClear} shortcut="Ctrl+L">
            Clear Terminal
          </CtxItem>
          <ContextMenu.Separator className="my-1 h-px bg-border" />
          <CtxItem
            icon={<XIcon className="size-3.5" />}
            onSelect={handleClose}
            destructive
          >
            Close Pane
          </CtxItem>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

interface CtxItemProps {
  icon?: React.ReactNode;
  shortcut?: string | undefined;
  destructive?: boolean | undefined;
  onSelect: () => void;
  children: React.ReactNode;
}

function CtxItem({ icon, shortcut, destructive, onSelect, children }: CtxItemProps) {
  return (
    <ContextMenu.Item
      onSelect={onSelect}
      className={cn(
        "flex cursor-pointer select-none items-center gap-2 rounded px-2 py-1.5 outline-none",
        destructive
          ? "text-destructive data-[highlighted]:bg-destructive/15"
          : "text-popover-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
      )}
    >
      {icon && <span className="text-muted-foreground">{icon}</span>}
      <span className="flex-1">{children}</span>
      {shortcut && (
        <kbd className="font-mono text-[10px] text-muted-foreground">
          {shortcut}
        </kbd>
      )}
    </ContextMenu.Item>
  );
}
