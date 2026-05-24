import { useEffect } from "react";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { Terminal } from "@/components/terminal/Terminal";
import { CommandPalette } from "@/components/palette/CommandPalette";
import { listShells, getHomeDir } from "@/lib/tauri";
import { DEFAULT_TAB_CWD } from "@/lib/defaults";
import { useTerminalStore } from "@/stores/terminalStore";
import { useQuery } from "@tanstack/react-query";

export default function App() {
  const tabs = useTerminalStore((s) => s.tabs);
  const activeUiId = useTerminalStore((s) => s.activeUiId);
  const addTab = useTerminalStore((s) => s.addTab);
  const setBackendTabId = useTerminalStore((s) => s.setBackendTabId);
  const setTabExited = useTerminalStore((s) => s.setTabExited);

  const { data: shells } = useQuery({
    queryKey: ["shells"],
    queryFn: listShells,
    staleTime: Infinity,
  });
  const { data: home } = useQuery({
    queryKey: ["home"],
    queryFn: getHomeDir,
    staleTime: Infinity,
  });

  // Auto-spawn first tab on app boot if none
  useEffect(() => {
    if (!shells || shells.length === 0) return;
    if (tabs.length === 0 && shells[0]) {
      addTab(shells[0], DEFAULT_TAB_CWD ?? home?.path);
    }
  }, [shells, tabs.length, addTab, home?.path]);

  // Global keyboard shortcuts: Ctrl+Tab next tab, Ctrl+Shift+Tab prev tab.
  // Capture phase so we intercept before xterm.js (terminals don't use Ctrl+Tab).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.key !== "Tab") return;
      const store = useTerminalStore.getState();
      if (store.tabs.length < 2) return;
      e.preventDefault();
      e.stopPropagation();
      const idx = store.tabs.findIndex((t) => t.uiId === store.activeUiId);
      const next = e.shiftKey
        ? store.tabs[(idx - 1 + store.tabs.length) % store.tabs.length]
        : store.tabs[(idx + 1) % store.tabs.length];
      if (next) store.setActiveTab(next.uiId);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  return (
    <main className="flex h-full w-full bg-background text-foreground">
      <CommandPalette />
      <Sidebar />
      <section className="relative flex-1 overflow-hidden">
        {tabs.length === 0 ? (
          <div className="flex h-full items-center justify-center font-mono text-sm text-muted-foreground">
            {shells === undefined
              ? "Loading shells..."
              : shells.length === 0
                ? "No shells found"
                : "No active tab"}
          </div>
        ) : (
          tabs.map((tab) => (
            <Terminal
              key={tab.uiId}
              uiId={tab.uiId}
              shell={tab.shell}
              cwd={tab.cwd}
              active={tab.uiId === activeUiId}
              onReady={(tabId) => setBackendTabId(tab.uiId, tabId)}
              onExit={() => setTabExited(tab.uiId)}
            />
          ))
        )}
      </section>
    </main>
  );
}
