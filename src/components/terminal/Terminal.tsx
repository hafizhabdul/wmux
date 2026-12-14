import { useCallback, useEffect, useRef, useState } from "react";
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
  Camera,
  Check,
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
import { capturePaneToClipboard } from "@/lib/screenshot";
import { openUrl } from "@tauri-apps/plugin-opener";

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

/**
 * Keep-alive terminal registry.
 *
 * The xterm instance + its PTY live here, keyed by pane uiId, INDEPENDENT of the
 * React component lifecycle. The Terminal component only *attaches* the live
 * terminal's DOM into its container on mount and *detaches* on unmount — it
 * never spawns or kills on incidental unmounts.
 *
 * Why: React remounts a Terminal whenever the pane tree restructures (e.g. you
 * close a sibling pane and a split node collapses to a single leaf). If unmount
 * killed the PTY, closing one pane would kill the Claude session in another.
 * PTYs are only torn down via `disposeTerminal`, called when a tab is actually
 * removed from the store (see App.tsx).
 */
interface LiveTerminal {
  xterm: XTerm;
  fit: FitAddon;
  holder: HTMLDivElement;
  tabId: string | null;
  cwdDetector: CwdDetector;
  detectedCwd: string | null;
  agentStarted: boolean;
  observer: ResizeObserver | null;
  disposed: boolean;
}

const REGISTRY = new Map<string, LiveTerminal>();

/** Tear down a pane's xterm + PTY for good. Call when the tab is removed. */
export function disposeTerminal(uiId: string) {
  const lt = REGISTRY.get(uiId);
  if (!lt) return;
  REGISTRY.delete(uiId);
  lt.disposed = true;
  try {
    lt.observer?.disconnect();
  } catch {}
  stopAgentDetection(uiId).catch(() => {});
  if (lt.tabId) killPty(lt.tabId).catch(() => {});
  try {
    lt.xterm.dispose();
  } catch {}
  try {
    lt.holder.remove();
  } catch {}
}

/** Read a pane's live xterm/holder (for screenshot etc.). Undefined if absent/disposed. */
export function getTerminal(uiId: string): LiveTerminal | undefined {
  const lt = REGISTRY.get(uiId);
  return lt && !lt.disposed ? lt : undefined;
}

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
  // If a live terminal already exists for this pane (remount), it's ready now.
  const [ready, setReady] = useState(() => {
    const lt = REGISTRY.get(uiId);
    return !!lt && !lt.disposed;
  });
  const [flashed, setFlashed] = useState(false);

  // Capture THIS pane → clipboard, then flash a ✓ for 1s on success.
  const shoot = useCallback(() => {
    capturePaneToClipboard(uiId).then((ok) => {
      if (!ok) return;
      setFlashed(true);
      window.setTimeout(() => setFlashed(false), 1000);
    });
  }, [uiId]);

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

  // Attach the keep-alive terminal to this container (mount) and detach on
  // unmount. Spawns the PTY only the first time the pane is created.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const wireRefs = (lt: LiveTerminal) => {
      xtermRef.current = lt.xterm;
      fitRef.current = lt.fit;
      tabIdRef.current = lt.tabId;
    };

    const observeAndFit = (lt: LiveTerminal) => {
      const doFit = () => {
        if (!container.isConnected) return;
        if (container.offsetWidth === 0 || container.offsetHeight === 0) return;
        try {
          lt.fit.fit();
          if (lt.tabId) {
            resizePty(lt.tabId, lt.xterm.rows, lt.xterm.cols).catch(() => {});
          }
        } catch {}
      };
      requestAnimationFrame(doFit);
      let t: number | null = null;
      const obs = new ResizeObserver(() => {
        if (t) window.clearTimeout(t);
        t = window.setTimeout(doFit, 60);
      });
      obs.observe(container);
      lt.observer = obs;
    };

    const detach = (lt: LiveTerminal) => {
      lt.observer?.disconnect();
      lt.observer = null;
      try {
        lt.holder.remove();
      } catch {}
      xtermRef.current = null;
      fitRef.current = null;
      tabIdRef.current = null;
    };

    // --- Reattach an existing live terminal (React remount) ---
    const existing = REGISTRY.get(uiId);
    if (existing && !existing.disposed) {
      container.appendChild(existing.holder);
      wireRefs(existing);
      observeAndFit(existing);
      setReady(true);
      if (existing.tabId) onReady?.(existing.tabId);
      return () => detach(existing);
    }

    // --- Fresh create ---
    const holder = document.createElement("div");
    holder.style.width = "100%";
    holder.style.height = "100%";
    container.appendChild(holder);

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
    xterm.open(holder);

    const lt: LiveTerminal = {
      xterm,
      fit,
      holder,
      tabId: null,
      cwdDetector: new CwdDetector(),
      detectedCwd: cwd ?? null,
      agentStarted: false,
      observer: null,
      disposed: false,
    };
    REGISTRY.set(uiId, lt);
    wireRefs(lt);
    observeAndFit(lt);

    (async () => {
      try {
        const rows = xterm.rows || 24;
        const cols = xterm.cols || 80;
        const id = await spawnPty(
          { program: shell.program, args: shell.args, cwd, rows, cols },
          (evt) => {
            if (lt.disposed) return;
            if (evt.type === "output") {
              const bytes = new Uint8Array(evt.data);
              lt.xterm.write(bytes);

              // CWD detection via prompt regex / OSC 7
              const text = DECODER.decode(bytes, { stream: true });
              const newCwd = lt.cwdDetector.feed(text);
              if (newCwd && newCwd !== lt.detectedCwd) {
                lt.detectedCwd = newCwd;
                updateTabCwd(uiId, newCwd);
                // Restart agent detection with new cwd
                stopAgentDetection(uiId)
                  .catch(() => {})
                  .finally(() => {
                    startAgentDetection(uiId, newCwd, (e) => {
                      setAgentState(uiId, e.state, e.sessionId, e.agent);
                    }).catch((err) =>
                      console.error("agent detection restart failed", err),
                    );
                  });
              }
            } else if (evt.type === "exit") {
              lt.xterm.write(
                `\r\n\x1b[33m[Process exited with code ${evt.data.code}]\x1b[0m\r\n`,
              );
              const currentTabId = useTerminalStore
                .getState()
                .tabs.find((t) => t.uiId === uiId)?.tabId;
              if (currentTabId === id) {
                onExit?.(evt.data.code);
              }
            }
          },
        );
        if (lt.disposed) {
          killPty(id).catch(() => {});
          return;
        }
        lt.tabId = id;
        tabIdRef.current = id;
        setReady(true);
        onReady?.(id);

        // Start agent detection if cwd available
        if (cwd && !lt.agentStarted) {
          lt.agentStarted = true;
          startAgentDetection(uiId, cwd, (evt) => {
            setAgentState(uiId, evt.state, evt.sessionId, evt.agent);
          }).catch((e) => console.error("agent detection failed", e));
        }

        lt.xterm.onData((data) => {
          writePty(id, ENCODER.encode(data)).catch(console.error);
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error("Terminal init error", e);
        setError(msg);
      }
    })();

    return () => detach(lt);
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

  // Global screenshot trigger (Ctrl+Shift+S / command palette) → active pane.
  useEffect(() => {
    if (!active) return;
    const onShot = () => shoot();
    window.addEventListener("wmux:screenshot-pane", onShot);
    return () => window.removeEventListener("wmux:screenshot-pane", onShot);
  }, [active, shoot]);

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
            "group relative h-full w-full overflow-hidden bg-background transition-shadow",
            ringClass,
          )}
          onMouseDown={() => {
            // Click any pane → activate it (focus follows mouse).
            // Use mousedown (fires before xterm steals focus).
            useTerminalStore.getState().setActiveTab(uiId);
          }}
        >
          <div ref={containerRef} className="absolute inset-0 allow-select" />
          <button
            type="button"
            data-screenshot-ignore
            title="Screenshot pane → clipboard (Ctrl+Shift+S)"
            aria-label="Screenshot pane"
            onClick={(e) => {
              e.stopPropagation();
              useTerminalStore.getState().setActiveTab(uiId);
              shoot();
            }}
            className={cn(
              "absolute right-1.5 top-1.5 z-10 rounded p-1 text-muted-foreground/80 transition-opacity hover:bg-accent hover:text-accent-foreground",
              "opacity-0 group-hover:opacity-100 focus:opacity-100",
              active && "opacity-100",
            )}
          >
            {flashed ? (
              <Check className="size-3.5 text-agent-done" />
            ) : (
              <Camera className="size-3.5" />
            )}
          </button>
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
