import { create } from "zustand";
import type { ShellInfo, AgentState } from "@/lib/tauri";

export interface Workspace {
  id: string;
  name: string;
  createdAt: number;
}

export interface Tab {
  /** Stable UI id (uuid-like), used as React key */
  uiId: string;
  /** Backend PTY tab id, null until backend spawn resolves */
  tabId: string | null;
  shell: ShellInfo;
  cwd: string | undefined;
  title: string;
  createdAt: number;
  /** Set by Terminal component when PTY exits */
  exited: boolean;
  /** Latest agent state from backend detection. null = not yet detected. */
  agentState: AgentState | null;
  /** Latest Claude Code session id detected for this tab's cwd (if any). */
  sessionId: string | null;
  /** If set, this tab is the LEFT/TOP pane of a split; partner pane has this uiId.
   * Right/bottom-pane tabs do not have splitWithUiId set (only the primary holds the link). */
  splitWithUiId: string | null;
  /** Direction of the split: "horizontal" (left|right) or "vertical" (top|bottom). */
  splitDirection: "horizontal" | "vertical" | null;
  /** Workspace this tab belongs to. */
  workspaceId: string;
}

interface TerminalStore {
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tabs: Tab[];
  activeUiId: string | null;

  addTab: (shell: ShellInfo, cwd?: string) => string;
  removeTab: (uiId: string) => void;
  setActiveTab: (uiId: string) => void;
  setBackendTabId: (uiId: string, tabId: string) => void;
  setTabExited: (uiId: string) => void;
  renameTab: (uiId: string, title: string) => void;
  setAgentState: (uiId: string, state: AgentState, sessionId: string | null) => void;
  updateTabCwd: (uiId: string, cwd: string) => void;
  hydrate: (payload: {
    workspaces: Workspace[];
    activeWorkspaceId: string;
    tabs: Tab[];
    activeUiId: string | null;
  }) => void;
  splitTab: (uiId: string, direction?: "horizontal" | "vertical") => string | null;
  unsplitTab: (uiId: string) => void;

  // Workspace actions
  addWorkspace: (name?: string) => string;
  removeWorkspace: (id: string) => void;
  renameWorkspace: (id: string, name: string) => void;
  switchWorkspace: (id: string) => void;
}

function genId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const DEFAULT_WORKSPACE: Workspace = {
  id: "default",
  name: "Workspace 1",
  createdAt: Date.now(),
};

export const useTerminalStore = create<TerminalStore>((set, get) => ({
  workspaces: [DEFAULT_WORKSPACE],
  activeWorkspaceId: DEFAULT_WORKSPACE.id,
  tabs: [],
  activeUiId: null,

  addTab: (shell, cwd) => {
    const uiId = genId();
    const wsId = get().activeWorkspaceId;
    const tab: Tab = {
      uiId,
      tabId: null,
      shell,
      cwd,
      title: shell.name,
      createdAt: Date.now(),
      exited: false,
      agentState: null,
      sessionId: null,
      splitWithUiId: null,
      splitDirection: null,
      workspaceId: wsId,
    };
    set((state) => ({
      tabs: [...state.tabs, tab],
      activeUiId: uiId,
    }));
    return uiId;
  },

  removeTab: (uiId) => {
    const { tabs, activeUiId, activeWorkspaceId } = get();
    const removed = tabs.find((t) => t.uiId === uiId);
    if (!removed) return;

    // Reconnect the pane tree: if removed tab had an incoming partner (parent)
    // AND an outgoing partner (child), the parent should now point to the
    // child to preserve the tree shape (parent's direction is kept).
    const remaining = tabs
      .filter((t) => t.uiId !== uiId)
      .map((t) => {
        if (t.splitWithUiId === uiId) {
          // Parent: reconnect to removed tab's partner (or null if leaf).
          return {
            ...t,
            splitWithUiId: removed.splitWithUiId,
            splitDirection: removed.splitWithUiId ? t.splitDirection : null,
          };
        }
        return t;
      });

    let newActive = activeUiId;
    if (activeUiId === uiId) {
      const inWs = remaining.filter((t) => t.workspaceId === activeWorkspaceId);
      const idx = tabs.findIndex((t) => t.uiId === uiId);
      const next = inWs[idx] ?? inWs[idx - 1] ?? inWs[0];
      newActive = next?.uiId ?? null;
    }
    set({ tabs: remaining, activeUiId: newActive });
  },

  setActiveTab: (uiId) => {
    set({ activeUiId: uiId });
  },

  setBackendTabId: (uiId, tabId) => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.uiId === uiId ? { ...t, tabId } : t)),
    }));
  },

  setTabExited: (uiId) => {
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.uiId === uiId ? { ...t, exited: true } : t,
      ),
    }));
  },

  renameTab: (uiId, title) => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.uiId === uiId ? { ...t, title } : t)),
    }));
  },

  setAgentState: (uiId, agentState, sessionId) => {
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.uiId === uiId ? { ...t, agentState, sessionId } : t,
      ),
    }));
  },

  updateTabCwd: (uiId, cwd) => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.uiId === uiId ? { ...t, cwd } : t)),
    }));
  },

  hydrate: ({ workspaces, activeWorkspaceId, tabs, activeUiId }) => {
    set({ workspaces, activeWorkspaceId, tabs, activeUiId });
  },

  splitTab: (uiId, direction = "horizontal") => {
    const { tabs } = get();
    const source = tabs.find((t) => t.uiId === uiId);
    if (!source) return null;
    // NESTED SPLITS supported: a tab can be split even if it's already an
    // interior node in a pane tree. The new pane becomes a child via
    // splitWithUiId pointer. Only restriction: the source tab itself can't
    // already have an outgoing splitWithUiId (since each leaf splits into
    // exactly one partner; to add a 3rd pane, split the PARTNER instead).
    if (source.splitWithUiId) return null;

    const newUiId = genId();
    const newTab: Tab = {
      uiId: newUiId,
      tabId: null,
      shell: source.shell,
      cwd: source.cwd,
      title: source.shell.name,
      createdAt: Date.now(),
      exited: false,
      agentState: null,
      sessionId: null,
      splitWithUiId: null,
      splitDirection: null,
      workspaceId: source.workspaceId,
    };
    set((state) => ({
      tabs: [
        ...state.tabs.map((t) =>
          t.uiId === uiId
            ? { ...t, splitWithUiId: newUiId, splitDirection: direction }
            : t,
        ),
        newTab,
      ],
      activeUiId: newUiId,
    }));
    return newUiId;
  },

  unsplitTab: (uiId) => {
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.uiId === uiId) {
          return { ...t, splitWithUiId: null, splitDirection: null };
        }
        if (t.splitWithUiId === uiId) {
          return { ...t, splitWithUiId: null, splitDirection: null };
        }
        return t;
      }),
    }));
  },

  addWorkspace: (name) => {
    const id = genId();
    set((state) => {
      const ws: Workspace = {
        id,
        name: name ?? `Workspace ${state.workspaces.length + 1}`,
        createdAt: Date.now(),
      };
      return {
        workspaces: [...state.workspaces, ws],
        activeWorkspaceId: id,
        activeUiId: null,
      };
    });
    return id;
  },

  removeWorkspace: (id) => {
    set((state) => {
      // Don't remove the last workspace
      if (state.workspaces.length <= 1) return state;
      const remainingWs = state.workspaces.filter((w) => w.id !== id);
      const remainingTabs = state.tabs.filter((t) => t.workspaceId !== id);
      let newActiveWs = state.activeWorkspaceId;
      let newActiveTab = state.activeUiId;
      if (state.activeWorkspaceId === id) {
        const firstRemaining = remainingWs[0];
        newActiveWs = firstRemaining ? firstRemaining.id : state.activeWorkspaceId;
        const tabsInNewWs = remainingTabs.filter(
          (t) => t.workspaceId === newActiveWs,
        );
        newActiveTab = tabsInNewWs[0]?.uiId ?? null;
      }
      return {
        workspaces: remainingWs,
        tabs: remainingTabs,
        activeWorkspaceId: newActiveWs,
        activeUiId: newActiveTab,
      };
    });
  },

  renameWorkspace: (id, name) => {
    set((state) => ({
      workspaces: state.workspaces.map((w) =>
        w.id === id ? { ...w, name } : w,
      ),
    }));
  },

  switchWorkspace: (id) => {
    set((state) => {
      const tabsInWs = state.tabs.filter((t) => t.workspaceId === id);
      const firstTab = tabsInWs[0];
      return {
        activeWorkspaceId: id,
        activeUiId: firstTab?.uiId ?? null,
      };
    });
  },
}));
