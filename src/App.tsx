import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { ActivityBar } from "@/components/sidebar/ActivityBar";
import { SourceControlPanel } from "@/components/scm/SourceControlPanel";
import { LoungePanel } from "@/components/lounge/LoungePanel";
import { KerjaanView } from "@/components/kerjaan/KerjaanView";
import { ChatView } from "@/components/chat/ChatView";
import { useActivityBarStore } from "@/stores/activityBarStore";
import { PaneTree } from "@/components/terminal/PaneTree";
import { disposeTerminal, getTerminal } from "@/components/terminal/Terminal";
import { collectLeafUiIds } from "@/lib/paneTree";
import { type SerializedPaneNode, serializeTree, deserializeTree } from "@/lib/paneTree";
import { CommandPalette } from "@/components/palette/CommandPalette";
import { BrowserPane } from "@/components/browser/BrowserPane";
import { MailboxPanel } from "@/components/mailbox/MailboxPanel";
import { CostDetailModal } from "@/components/cost/CostWidget";
import { SettingsDialog, type SettingsSection } from "@/components/settings/SettingsDialog";
import { SshConnectDialog } from "@/components/ssh/SshConnectDialog";
import { ShortcutsHelp } from "@/components/help/ShortcutsHelp";
import {
  listShells,
  getHomeDir,
  loadState,
  saveState,
  browserClose,
  type AppPersistedState,
} from "@/lib/tauri";
import { useTerminalStore, type Tab, type TabGroup, type Workspace } from "@/stores/terminalStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { FALLBACK_CWD } from "@/lib/defaults";
import { leafNode } from "@/lib/paneTree";
import { listen } from "@tauri-apps/api/event";
import {
  sendNotification,
  isPermissionGranted,
  requestPermission,
  type Options as NotificationOptions,
} from "@tauri-apps/plugin-notification";
import type { MentionEvent } from "@/lib/tauri";
import { setMentionKeywords } from "@/lib/tauri";
import { useBrowserStore } from "@/stores/browserStore";
import { isWebUrl } from "@/lib/mcp";
import { useRemoteSync } from "@/hooks/useRemoteSync";
import { usePlanUsageAlerts } from "@/hooks/usePlanUsageAlerts";
import { useKerjaanReminder } from "@/hooks/useKerjaanReminder";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";

export default function App() {
  const activeUiId = useTerminalStore((s) => s.activeUiId);
  const activeWorkspaceId = useTerminalStore((s) => s.activeWorkspaceId);
  const tabGroups = useTerminalStore((s) => s.tabGroups);
  const addTab = useTerminalStore((s) => s.addTab);
  const hydrate = useTerminalStore((s) => s.hydrate);
  const [hydrated, setHydrated] = useState(false);
  const [mailboxOpen, setMailboxOpen] = useState(false);
  const [costOpen, setCostOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [sshOpen, setSshOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const activeView = useActivityBarStore((s) => s.activeView);
  const kerjaanOpen = useActivityBarStore((s) => s.kerjaanOpen);
  const chatOpen = useActivityBarStore((s) => s.chatOpen);

  // Push tab/agent-state snapshots to the backend remote server (phone view).
  useRemoteSync();

  // Desktop notification when Claude plan usage crosses the configured %.
  usePlanUsageAlerts();

  // Once-a-day morning toast: "N task hari ini, M nunggak".
  useKerjaanReminder();

  // Terminals are kept alive across React remounts (pane-tree restructure,
  // tab/workspace switch) and only torn down when a tab is actually removed
  // from the store. Watch for removed uiIds and dispose their xterm + PTY.
  useEffect(() => {
    let prev = new Set(useTerminalStore.getState().tabs.map((t) => t.uiId));
    return useTerminalStore.subscribe((state) => {
      const cur = new Set(state.tabs.map((t) => t.uiId));
      for (const id of prev) {
        if (!cur.has(id)) disposeTerminal(id);
      }
      prev = cur;
    });
  }, []);

  // Destroy the native browser webview when the pane closes. Driven from the
  // store (not BrowserPane's unmount) so it fires exactly once on a real
  // visible:true->false transition — immune to React StrictMode's synthetic
  // mount/unmount cycle, which would otherwise churn open/close/open.
  useEffect(() => {
    return useBrowserStore.subscribe((state, prevState) => {
      if (prevState.visible && !state.visible) browserClose().catch(() => {});
    });
  }, []);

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

  // Hydrate persisted state. Supports both new tree-based format and old
  // splitWithUiId chain format (auto-migrated).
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
          agent: null,
        }));

        // Build tab groups. Prefer new format (pre-built trees on state),
        // else migrate from old splitWithUiId chain pointers.
        let tabGroups: TabGroup[] = [];
        if (s.tabGroups && s.tabGroups.length > 0) {
          for (const pg of s.tabGroups) {
            const node = deserializeTree(pg.root as SerializedPaneNode);
            if (!node) continue;
            const wsId =
              pg.workspaceId && workspaces.some((w) => w.id === pg.workspaceId)
                ? pg.workspaceId
                : (workspaces[0]?.id ?? DEFAULT_WS_ID);
            tabGroups.push({
              id: pg.id,
              workspaceId: wsId,
              root: node,
              title: pg.title ?? undefined,
              createdAt: pg.createdAt ?? Date.now(),
            });
          }
        } else {
          // Legacy migration: each "root tab" (no incoming splitWithUiId) → TabGroup
          // walking the chain. Old persistence had pt.splitWithUiId + pt.splitDirection.
          const oldTabs = s.tabs;
          const isRoot = (t: typeof oldTabs[number]) =>
            !oldTabs.some((other) => other.splitWithUiId === t.uiId);
          const buildChain = (
            t: typeof oldTabs[number],
          ): import("@/lib/paneTree").PaneNode => {
            if (!t.splitWithUiId) return leafNode(t.uiId);
            const partner = oldTabs.find((p) => p.uiId === t.splitWithUiId);
            if (!partner) return leafNode(t.uiId);
            return {
              id: Math.random().toString(36).slice(2),
              kind: "split",
              direction: t.splitDirection ?? "horizontal",
              first: leafNode(t.uiId),
              second: buildChain(partner),
            };
          };
          for (const t of oldTabs.filter(isRoot)) {
            const wsId =
              t.workspaceId && workspaces.some((w) => w.id === t.workspaceId)
                ? t.workspaceId
                : (workspaces[0]?.id ?? DEFAULT_WS_ID);
            tabGroups.push({
              id: Math.random().toString(36).slice(2),
              workspaceId: wsId,
              root: buildChain(t),
              createdAt: Date.now(),
            });
          }
        }

        hydrate({
          workspaces,
          activeWorkspaceId,
          tabs: restoredTabs,
          tabGroups,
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
          })),
        tabGroups: state.tabGroups.map((g) => ({
          id: g.id,
          workspaceId: g.workspaceId,
          root: serializeTree(g.root),
          title: g.title ?? null,
          createdAt: g.createdAt,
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

  // Load settings on boot + push mention keywords to backend whenever they change.
  useEffect(() => {
    useSettingsStore.getState().load();
    const unsub = useSettingsStore.subscribe((state, prev) => {
      if (state.mentionKeywords !== prev.mentionKeywords) {
        setMentionKeywords(state.mentionKeywords).catch(console.error);
      }
    });
    return () => unsub();
  }, []);

  // Subscribe to backend `mention` events → OS notification + focus tab on click.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      // Request notification permission (no-op on Windows where it's auto-granted)
      try {
        let granted = await isPermissionGranted();
        if (!granted) granted = (await requestPermission()) === "granted";
        if (!granted) return;
      } catch (e) {
        console.error("notification permission failed", e);
      }
      unlisten = await listen<MentionEvent>("mention", (event) => {
        const { tabId, keyword, snippet } = event.payload;
        const opts: NotificationOptions = {
          title: `wmux: matched "${keyword}"`,
          body: snippet,
        };
        try {
          sendNotification(opts);
        } catch (e) {
          console.error("sendNotification failed", e);
        }
        // Focus the matching tab. The event carries the *backend* PTY id, but
        // setActiveTab expects the UI leaf id — map via tabs before setting,
        // else activeUiId points at nothing and the whole area goes blank.
        try {
          const store = useTerminalStore.getState();
          const match = store.tabs.find((t) => t.tabId === tabId);
          if (match) store.setActiveTab(match.uiId);
        } catch {}
      });
    })();
    return () => {
      unlisten?.();
    };
  }, []);

  // MCP `open_browser` tool (mcp.rs) → show the URL in the browser pane.
  useEffect(() => {
    const unlisten = listen<string>("mcp-open-browser", (event) => {
      if (isWebUrl(event.payload)) useBrowserStore.getState().open(event.payload);
    });
    return () => {
      void unlisten.then((un) => un());
    };
  }, []);

  // Auto-spawn first tab in active workspace if none after hydration.
  // Default cwd: user setting > USERPROFILE > undefined (shell picks its own).
  useEffect(() => {
    if (!hydrated) return;
    if (!shells || shells.length === 0) return;
    const wsHasGroup = tabGroups.some(
      (g) => g.workspaceId === activeWorkspaceId,
    );
    if (!wsHasGroup && shells[0]) {
      const userCwd = useSettingsStore.getState().defaultCwd;
      addTab(shells[0], userCwd ?? FALLBACK_CWD ?? home?.path ?? undefined);
    }
  }, [hydrated, shells, tabGroups, activeWorkspaceId, addTab, home?.path]);

  // Global keyboard shortcuts:
  //   Ctrl+Tab next, Ctrl+Shift+Tab prev
  //   Ctrl+Shift+D split active tab horizontally
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const store = useTerminalStore.getState();

      // Block WebView reload (Ctrl+R / Ctrl+Shift+R / F5 / Ctrl+F5). A reload
      // tears down the whole frontend: live PTY sessions get orphaned in the
      // backend, and tabs re-hydrate from a stale state.json (looks like all
      // Claude sessions died + tabs got shuffled). Never allow it.
      //
      // preventDefault (not stopPropagation) stops the browser reload while
      // still letting the keystroke reach xterm — Ctrl+R is reverse-search in
      // bash/PSReadLine, and F-keys matter to TUIs.
      if ((e.ctrlKey && (e.key === "r" || e.key === "R")) || e.key === "F5") {
        e.preventDefault();
        return;
      }

      // Ctrl+Shift+T — toggle the Kerjaan overlay (office tasks + board).
      // Same shape as Ctrl+Shift+M for the mailbox: a boolean, not a view.
      // Whichever left panel is showing (tabs/scm/lounge) stays untouched.
      if (e.ctrlKey && e.shiftKey && (e.key === "T" || e.key === "t")) {
        e.preventDefault();
        e.stopPropagation();
        useActivityBarStore.getState().toggleKerjaan();
        return; // terminal re-focus is handled by its own effect below
      }

      // Ctrl+Shift+A — toggle the AI chat overlay. Same shape as Kerjaan, and
      // likewise MUST stay above the blanket return below.
      if (e.ctrlKey && e.shiftKey && (e.key === "A" || e.key === "a")) {
        e.preventDefault();
        e.stopPropagation();
        useActivityBarStore.getState().toggleChat();
        return;
      }

      // Kerjaan covers the main area: every terminal shortcut below is
      // irrelevant, and Ctrl+D / Ctrl+0 / Ctrl+± belong to the Excalidraw
      // canvas. Let everything through.
      // ponytail: blanket return, not a per-key allowlist. FULL list of what
      // goes dead while Kerjaan is open: Ctrl+Tab / Ctrl+Shift+Tab,
      // Ctrl+D / Ctrl+Shift+D, Ctrl+Shift+M mailbox, Ctrl+Shift+S screenshot,
      // Ctrl+, settings, Ctrl+? / Ctrl+/ cheatsheet, Ctrl+= / Ctrl+- / Ctrl+0.
      // Ctrl+D and the zoom trio are handed to Excalidraw on purpose; mailbox,
      // screenshot, settings and the cheatsheet are collateral and stay
      // reachable through Ctrl+K (separate listener, CommandPalette.tsx — the
      // palette has "Open Mailbox" / "Open Settings" / "Show keyboard
      // shortcuts" items). Native WebView2 zoom is NOT a risk here:
      // zoomHotkeysEnabled defaults to false, so Ctrl+± never zooms the page.
      // MUST stay AFTER the Ctrl+Shift+T block above, else Kerjaan can never be
      // closed from the keyboard. Ceiling: if some global shortcut really must
      // live inside Kerjaan, turn this into an allowlist.
      // The AI chat overlay gets the same treatment: its composer is a text
      // field, and Ctrl+D / Ctrl+Tab must not split or switch hidden panes.
      const bar = useActivityBarStore.getState();
      if (bar.kerjaanOpen || bar.chatOpen) return;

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
      if (e.ctrlKey && (e.key === "D" || e.key === "d")) {
        if (!store.activeUiId) return;
        e.preventDefault();
        e.stopPropagation();
        const direction = e.shiftKey ? "vertical" : "horizontal";
        store.splitTab(store.activeUiId, direction);
        return;
      }

      // Ctrl+Shift+M — toggle mailbox panel
      if (e.ctrlKey && e.shiftKey && (e.key === "M" || e.key === "m")) {
        e.preventDefault();
        e.stopPropagation();
        setMailboxOpen((v) => !v);
        return;
      }

      // Ctrl+Shift+S — screenshot active pane → clipboard
      if (e.ctrlKey && e.shiftKey && (e.key === "S" || e.key === "s")) {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("wmux:screenshot-pane"));
        return;
      }

      // Ctrl+, — open Settings
      if (e.ctrlKey && !e.shiftKey && e.key === ",") {
        e.preventDefault();
        e.stopPropagation();
        setSettingsOpen((v) => !v);
        return;
      }

      // Ctrl+? (or Ctrl+/) — open keyboard shortcuts cheatsheet.
      // "?" requires Shift+/ on most layouts so we accept either.
      if (e.ctrlKey && (e.key === "?" || e.key === "/")) {
        e.preventDefault();
        e.stopPropagation();
        setHelpOpen((v) => !v);
        return;
      }

      // Ctrl+= / Ctrl++ — zoom in; Ctrl+- — zoom out; Ctrl+0 — reset.
      // fontSize is a global setting; every Terminal subscribes and re-fits.
      if (e.ctrlKey && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        e.stopPropagation();
        const s = useSettingsStore.getState();
        void s
          .update({ fontSize: Math.min(32, s.fontSize + 1) })
          .catch((err) => console.error("save settings failed", err));
        return;
      }
      if (e.ctrlKey && (e.key === "-" || e.key === "_")) {
        e.preventDefault();
        e.stopPropagation();
        const s = useSettingsStore.getState();
        void s
          .update({ fontSize: Math.max(8, s.fontSize - 1) })
          .catch((err) => console.error("save settings failed", err));
        return;
      }
      if (e.ctrlKey && e.key === "0") {
        e.preventDefault();
        e.stopPropagation();
        void useSettingsStore
          .getState()
          .update({ fontSize: 13 })
          .catch((err) => console.error("save settings failed", err));
        return;
      }
    };
    const onOpenMailbox = () => setMailboxOpen(true);
    const onOpenCost = () => setCostOpen(true);
    // `detail` may name a section, e.g. "ai" from the chat's empty state.
    const onOpenSettings = (e: Event) => {
      const detail = (e as CustomEvent<unknown>).detail;
      setSettingsSection(detail === "ai" ? "ai" : null);
      setSettingsOpen(true);
    };
    const onOpenSsh = () => setSshOpen(true);
    const onOpenHelp = () => setHelpOpen(true);
    // Suppress the native WebView2 right-click menu (Back/Refresh/Print/
    // Inspect). It only stops the browser's default menu — custom pane context
    // menus are React-rendered and keep working. Refresh from there would
    // reload the app and orphan PTY sessions.
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("wmux:open-mailbox", onOpenMailbox);
    window.addEventListener("wmux:open-cost", onOpenCost);
    window.addEventListener("wmux:open-settings", onOpenSettings);
    window.addEventListener("wmux:open-ssh", onOpenSsh);
    window.addEventListener("wmux:open-help", onOpenHelp);
    return () => {
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("wmux:open-mailbox", onOpenMailbox);
      window.removeEventListener("wmux:open-cost", onOpenCost);
      window.removeEventListener("wmux:open-settings", onOpenSettings);
      window.removeEventListener("wmux:open-ssh", onOpenSsh);
      window.removeEventListener("wmux:open-help", onOpenHelp);
    };
  }, []);

  // Terminal only re-focuses when its `active` prop CHANGES, which closing an
  // overlay does not — focus the live xterm explicitly. Must be an effect, not
  // a branch inside the Ctrl+Shift+T block: closing via the ActivityBar toggle
  // (the primary surface) never goes through the keyboard handler, so the
  // terminal would come back visible but dead until clicked.
  // Tracks "any main-area overlay" (Kerjaan or AI chat), so switching from one
  // straight to the other does not steal focus from the one that just opened.
  const overlayOpen = kerjaanOpen || chatOpen;
  const prevOverlayRef = useRef(overlayOpen);
  useEffect(() => {
    const prev = prevOverlayRef.current;
    prevOverlayRef.current = overlayOpen;
    if (!prev || overlayOpen) return; // only on true -> false
    const uid = useTerminalStore.getState().activeUiId;
    if (uid) getTerminal(uid)?.xterm.focus();
  }, [overlayOpen]);

  const browserVisible = useBrowserStore((s) => s.visible);

  // TabGroups in active workspace — each is one cell in the main area.
  const activeGroups: TabGroup[] = useMemo(
    () => tabGroups.filter((g) => g.workspaceId === activeWorkspaceId),
    [tabGroups, activeWorkspaceId],
  );

  // A group is "active" if any leaf in its tree is the active uiId.
  const isGroupActive = (group: TabGroup): boolean => {
    if (!activeUiId) return false;
    return collectLeafUiIds(group.root).includes(activeUiId);
  };

  // Render EVERY tabGroup across ALL workspaces, keeping each mounted so its
  // PTYs (and live Claude sessions) survive workspace + tab switches. Only the
  // active group of the active workspace is visible; the rest are display:none.
  // Unmounting (the old activeGroups-only approach) triggered Terminal cleanup →
  // killPty → destroyed sessions when switching away and back.
  const renderTerminalArea = () => (
    <section className="relative h-full w-full overflow-hidden">
      {activeGroups.length === 0 && (
        <div className="flex h-full items-center justify-center font-mono text-sm text-muted-foreground">
          {!hydrated
            ? "Restoring tabs..."
            : shells === undefined
              ? "Loading shells..."
              : shells.length === 0
                ? "No shells found"
                : "No active tab"}
        </div>
      )}
      {tabGroups.map((group) => {
        const inActiveWs = group.workspaceId === activeWorkspaceId;
        const isActive = inActiveWs && isGroupActive(group);
        return (
          <div
            key={group.id}
            className={cn("absolute inset-0", isActive ? "block" : "hidden")}
          >
            <PaneTree node={group.root} active={isActive} />
          </div>
        );
      })}
    </section>
  );

  return (
    <main className="flex h-full w-full bg-background text-foreground">
      <CommandPalette />
      <MailboxPanel
        open={mailboxOpen}
        onClose={() => setMailboxOpen(false)}
      />
      <CostDetailModal
        open={costOpen}
        onClose={() => setCostOpen(false)}
      />
      <SettingsDialog
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsSection(null);
        }}
        initialSection={settingsSection}
      />
      <SshConnectDialog
        open={sshOpen}
        onClose={() => setSshOpen(false)}
      />
      <ShortcutsHelp
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
      />
      <ActivityBar />
      {activeView === "tabs" && <Sidebar />}
      {activeView === "scm" && <SourceControlPanel />}
      {activeView === "lounge" && <LoungePanel />}
      <div className="relative flex-1 overflow-hidden">
        {/* Group is ALWAYS mounted; only the browser Panel/Separator toggle.
            Keeping the terminal Panel as a stable first child means its
            Terminals never unmount when the browser opens/closes — otherwise
            toggling would tear down every PTY (killed all sessions). */}
        <Group orientation="horizontal" className="h-full w-full flex">
          <Panel id="terminal-area" minSize="30%" className="overflow-hidden">
            {renderTerminalArea()}
          </Panel>
          {browserVisible && (
            <Separator className="w-px shrink-0 bg-border hover:bg-primary/40 transition-colors cursor-col-resize" />
          )}
          {browserVisible && (
            <Panel id="browser-pane" defaultSize="40%" minSize="20%" className="overflow-hidden">
              <BrowserPane />
            </Panel>
          )}
        </Group>
        {/* Sibling of <Group>, NOT inside <Panel id="terminal-area">: an
            overlay in there leaves the orphan browser toolbar visible beside
            it (useOverlay only hides the native webview, not its DOM). The
            browser Panel/Separator stay mounted on purpose — unmounting them
            in the same commit that raises the overlay count runs cleanup
            instead of the effect body, so browserHide() never fires and the
            native webview keeps painting on top of Kerjaan. */}
        {kerjaanOpen && <KerjaanView />}
        {chatOpen && <ChatView />}
      </div>
    </main>
  );
}
