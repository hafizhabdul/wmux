import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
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
import { CwdDetector } from "@/lib/cwdDetection";
import { openUrl } from "@tauri-apps/plugin-opener";

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

const XTERM_THEME = {
  background: "#0a0a0a",
  foreground: "#f4f4f5",
  cursor: "#f4f4f5",
  cursorAccent: "#0a0a0a",
  selectionBackground: "#3f3f46",
  black: "#000000",
  red: "#ef4444",
  green: "#22c55e",
  yellow: "#eab308",
  blue: "#3b82f6",
  magenta: "#a855f7",
  cyan: "#06b6d4",
  white: "#d4d4d8",
  brightBlack: "#52525b",
  brightRed: "#f87171",
  brightGreen: "#4ade80",
  brightYellow: "#facc15",
  brightBlue: "#60a5fa",
  brightMagenta: "#c084fc",
  brightCyan: "#22d3ee",
  brightWhite: "#fafafa",
};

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
          fontSize: 13,
          lineHeight: 1.2,
          theme: XTERM_THEME,
          cursorBlink: true,
          cursorStyle: "bar",
          scrollback: 2000,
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

  return (
    <div
      className={cn(
        "relative h-full w-full overflow-hidden bg-background transition-shadow",
        ringClass,
        active ? "block" : "hidden",
      )}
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
  );
}
