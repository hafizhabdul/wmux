import { useEffect, useMemo, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { PaneTree, collectPanes } from "@/components/terminal/PaneTree";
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
import { useTerminalStore, type Tab, type Workspace } from "@/stores/terminalStore";
import { useBrowserStore } from "@/stores/browserStore";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";

export default function App() {
  const tabs = useTerminalStore((s) => s.tabs);
  const activeUiId = useTerminalStore((s) => s.activeUiId);
  const activeWorkspaceId = useTerminalStore((s) => s.activeWorkspaceId);
  const addTab = useTerminalStore((s) => s.addTab);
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

  // M3: Hydrate persisted state on boot. Migrates old states with no
  // workspaces to a default workspace containing all tabs.
  useEffect(() => {
    loadState()
      .then((s) => {
        if (!s) return;

        const DEFAULT_WS_ID = "default";
        const defaultWs: Workspace = {
          id: DEFAULT_WS_ID,
          name: "Workspace 1",
          createdAt: Date.now(),
        };

        const workspaces: Workspace[] =
          s.workspaces && s.workspaces.length > 0
            ? s.workspaces.map((w) => ({
                id: w.id,
                name: w.name,
                createdAt: w.createdAt,
              }))
            : [defaultWs];

        const activeWorkspaceId =
          s.activeWorkspaceId && workspaces.some((w) => w.id === s.activeWorkspaceId)
            ? s.activeWorkspaceId
            : (workspaces[0]?.id ?? DEFAULT_WS_ID);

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
          splitWithUiId: pt.splitWithUiId ?? null,
          splitDirection: pt.splitDirection ?? null,
          workspaceId:
            pt.workspaceId && workspaces.some((w) => w.id === pt.workspaceId)
              ? pt.workspaceId
              : (workspaces[0]?.id ?? DEFAULT_WS_ID),
        }));

        hydrate({
          workspaces,
          activeWorkspaceId,
          tabs: restoredTabs,
          activeUiId: s.activeUiId,
        });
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
        workspaces: state.workspaces.map((w) => ({
          id: w.id,
          name: w.name,
          createdAt: w.createdAt,
        })),
        activeWorkspaceId: state.activeWorkspaceId,
        tabs: state.tabs
          .filter((t) => !t.exited)
          .map((t) => ({
            uiId: t.uiId,
            shellProgram: t.shell.program,
            shellArgs: t.shell.args,
            shellName: t.shell.name,
            cwd: t.cwd ?? null,
            title: t.title,
            splitWithUiId: t.splitWithUiId,
            splitDirection: t.splitDirection,
            workspaceId: t.workspaceId,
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

  // Auto-spawn first tab in active workspace if none after hydration
  useEffect(() => {
    if (!hydrated) return;
    if (!shells || shells.length === 0) return;
    const wsHasTab = tabs.some((t) => t.workspaceId === activeWorkspaceId);
    if (!wsHasTab && shells[0]) {
      addTab(shells[0], DEFAULT_TAB_CWD ?? home?.path);
    }
  }, [hydrated, shells, tabs, activeWorkspaceId, addTab, home?.path]);

  // Global keyboard shortcuts:
  //   Ctrl+Tab next, Ctrl+Shift+Tab prev
  //   Ctrl+Shift+D split active tab horizontally
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const store = useTerminalStore.getState();

      // Ctrl+Tab / Ctrl+Shift+Tab — switch tab
      if (e.ctrlKey && e.key === "Tab") {
        if (store.tabs.length < 2) return;
        e.preventDefault();
        e.stopPropagation();
        const idx = store.tabs.findIndex((t) => t.uiId === store.activeUiId);
        const next = e.shiftKey
          ? store.tabs[(idx - 1 + store.tabs.length) % store.tabs.length]
          : store.tabs[(idx + 1) % store.tabs.length];
        if (next) store.setActiveTab(next.uiId);
        return;
      }

      // Ctrl+D (no shift) — split right (horizontal panels left|right)
      // Ctrl+Shift+D — split down (vertical panels top|bottom)
      // Matches cmux-windows convention.
      if (e.ctrlKey && (e.key === "D" || e.key === "d")) {
        if (!store.activeUiId) return;
        e.preventDefault();
        e.stopPropagation();
        const direction = e.shiftKey ? "vertical" : "horizontal";
        store.splitTab(store.activeUiId, direction);
        return;
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  const browserVisible = useBrowserStore((s) => s.visible);

  // Identify "root" tabs in the active workspace: tabs that no other tab
  // points to via splitWithUiId. Each root represents a pane tree to render.
  const rootTabs: Tab[] = useMemo(() => {
    const wsTabs = tabs.filter((t) => t.workspaceId === activeWorkspaceId);
    return wsTabs.filter(
      (t) => !wsTabs.some((other) => other.splitWithUiId === t.uiId),
    );
  }, [tabs, activeWorkspaceId]);

  // A root is "active" if any pane in its tree is the active uiId.
  const isRootActive = (root: Tab): boolean => {
    const panes = collectPanes(root, tabs);
    return panes.some((p) => p.uiId === activeUiId);
  };

  const renderTerminalArea = () => (
    <section className="relative h-full w-full overflow-hidden">
      {rootTabs.length === 0 ? (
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
        rootTabs.map((root) => {
          const isActive = isRootActive(root);
          return (
            <div
              key={root.uiId}
              className={cn(
                "absolute inset-0",
                isActive ? "block" : "hidden",
              )}
            >
              <PaneTree root={root} active={isActive} />
            </div>
          );
        })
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
