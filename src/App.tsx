import { useEffect, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { Terminal } from "@/components/terminal/Terminal";
import { CommandPalette } from "@/components/palette/CommandPalette";
import { BrowserPane } from "@/components/browser/BrowserPane";
import {
  listShells,
  getHomeDir,
  loadState,
  saveState,
  type AppPersistedState,
} from "@/lib/tauri";
import { DEFAULT_TAB_CWD } from "@/lib/defaults";
import { useTerminalStore, type Tab } from "@/stores/terminalStore";
import { useBrowserStore } from "@/stores/browserStore";
import { useQuery } from "@tanstack/react-query";

export default function App() {
  const tabs = useTerminalStore((s) => s.tabs);
  const activeUiId = useTerminalStore((s) => s.activeUiId);
  const addTab = useTerminalStore((s) => s.addTab);
  const setBackendTabId = useTerminalStore((s) => s.setBackendTabId);
  const setTabExited = useTerminalStore((s) => s.setTabExited);
  const hydrate = useTerminalStore((s) => s.hydrate);
  const [hydrated, setHydrated] = useState(false);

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

  // M3: Hydrate persisted tabs on boot
  useEffect(() => {
    loadState()
      .then((s) => {
        if (s && s.tabs.length > 0) {
          const restoredTabs: Tab[] = s.tabs.map((pt) => ({
            uiId: pt.uiId,
            tabId: null,
            shell: {
              name: pt.shellName,
              program: pt.shellProgram,
              args: pt.shellArgs,
              builtIn: false,
            },
            cwd: pt.cwd ?? undefined,
            title: pt.title,
            createdAt: Date.now(),
            exited: false,
            agentState: null,
            sessionId: null,
          }));
          hydrate(restoredTabs, s.activeUiId);
        }
      })
      .catch((e) => console.error("hydrate failed", e))
      .finally(() => setHydrated(true));
  }, [hydrate]);

  // M3: Auto-save tab metadata on store changes (debounced 500ms)
  useEffect(() => {
    if (!hydrated) return;
    let saveTimer: number | null = null;
    const persist = () => {
      const state = useTerminalStore.getState();
      const payload: AppPersistedState = {
        tabs: state.tabs
          .filter((t) => !t.exited)
          .map((t) => ({
            uiId: t.uiId,
            shellProgram: t.shell.program,
            shellArgs: t.shell.args,
            shellName: t.shell.name,
            cwd: t.cwd ?? null,
            title: t.title,
          })),
        activeUiId: state.activeUiId,
      };
      saveState(payload).catch((e) => console.error("save state failed", e));
    };
    const unsub = useTerminalStore.subscribe(() => {
      if (saveTimer) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(persist, 500);
    });
    // Also persist immediately on page unload
    const onBeforeUnload = () => persist();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      unsub();
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (saveTimer) window.clearTimeout(saveTimer);
    };
  }, [hydrated]);

  // Auto-spawn first tab if none after hydration
  useEffect(() => {
    if (!hydrated) return;
    if (!shells || shells.length === 0) return;
    if (tabs.length === 0 && shells[0]) {
      addTab(shells[0], DEFAULT_TAB_CWD ?? home?.path);
    }
  }, [hydrated, shells, tabs.length, addTab, home?.path]);

  // Global keyboard shortcuts: Ctrl+Tab next, Ctrl+Shift+Tab prev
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

  const browserVisible = useBrowserStore((s) => s.visible);

  const renderTerminalArea = () => (
    <section className="relative h-full w-full overflow-hidden">
      {tabs.length === 0 ? (
        <div className="flex h-full items-center justify-center font-mono text-sm text-muted-foreground">
          {!hydrated
            ? "Restoring tabs..."
            : shells === undefined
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
  );

  return (
    <main className="flex h-full w-full bg-background text-foreground">
      <CommandPalette />
      <Sidebar />
      <div className="flex-1 overflow-hidden">
        {browserVisible ? (
          <Group orientation="horizontal" className="h-full w-full flex">
            <Panel defaultSize={60} minSize={30} className="overflow-hidden">
              {renderTerminalArea()}
            </Panel>
            <Separator className="w-px shrink-0 bg-border hover:bg-primary/40 transition-colors cursor-col-resize" />
            <Panel defaultSize={40} minSize={20} className="overflow-hidden">
              <BrowserPane />
            </Panel>
          </Group>
        ) : (
          renderTerminalArea()
        )}
      </div>
    </main>
  );
}
