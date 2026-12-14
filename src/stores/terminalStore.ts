import { create } from "zustand";
import type { ShellInfo, AgentState } from "@/lib/tauri";
import type { AgentKind } from "@/lib/agents";
import {
  collectLeafUiIds,
  containsLeaf,
  leafNode,
  newNodeId,
  removeFromTree,
  splitAtLeaf,
  type PaneNode,
} from "@/lib/paneTree";

export interface Workspace {
  id: string;
  name: string;
  createdAt: number;
}

export interface Tab {
  /** Stable UI id (uuid-like) — this is the *pane* id. Each leaf in a pane
   * tree references this. */
  uiId: string;
  /** Backend PTY tab id, null until backend spawn resolves */
  tabId: string | null;
  shell: ShellInfo;
  cwd: string | undefined;
  title: string;
  createdAt: number;
  exited: boolean;
  agentState: AgentState | null;
  sessionId: string | null;
  agent: AgentKind | null;
}

/** A "tab" in the sidebar — a tree of panes shown together when active. */
export interface TabGroup {
  id: string;
  workspaceId: string;
  /** Root of this group's pane tree. */
  root: PaneNode;
  /** Optional title override (defaults to root leaf's title) */
  title?: string | undefined;
  createdAt: number;
}

interface TerminalStore {
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tabs: Tab[];
  tabGroups: TabGroup[];
  /** Which leaf pane is currently focused. May span across tabGroups. */
  activeUiId: string | null;

  addTab: (shell: ShellInfo, cwd?: string) => string;
  removeTab: (uiId: string) => void;
  setActiveTab: (uiId: string) => void;
  setBackendTabId: (uiId: string, tabId: string) => void;
  setTabExited: (uiId: string) => void;
  renameTab: (uiId: string, title: string) => void;
  setAgentState: (
    uiId: string,
    state: AgentState,
    sessionId: string | null,
    agent: AgentKind | null,
  ) => void;
  updateTabCwd: (uiId: string, cwd: string) => void;
  hydrate: (payload: {
    workspaces: Workspace[];
    activeWorkspaceId: string;
    tabs: Tab[];
    tabGroups: TabGroup[];
    activeUiId: string | null;
  }) => void;
  /** Split the pane (leaf) with the given uiId. Inserts a new leaf as sibling
   * inside the split node. Returns the new pane's uiId. */
  splitTab: (
    uiId: string,
    direction?: "horizontal" | "vertical",
  ) => string | null;

  addWorkspace: (name?: string) => string;
  removeWorkspace: (id: string) => void;
  renameWorkspace: (id: string, name: string) => void;
  switchWorkspace: (id: string) => void;
  /** Move a whole tab group (sidebar tab) to another workspace. */
  moveGroupToWorkspace: (groupId: string, workspaceId: string) => void;
}

function genId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const DEFAULT_WORKSPACE: Workspace = {
  id: "default",
  name: "Workspace 1",
  createdAt: Date.now(),
};

/** Find which TabGroup contains the given tab uiId. */
function findGroupForTab(
  groups: TabGroup[],
  tabUiId: string,
): TabGroup | undefined {
  return groups.find((g) => containsLeaf(g.root, tabUiId));
}

export const useTerminalStore = create<TerminalStore>((set, get) => ({
  workspaces: [DEFAULT_WORKSPACE],
  activeWorkspaceId: DEFAULT_WORKSPACE.id,
  tabs: [],
  tabGroups: [],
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
      agent: null,
    };
    const group: TabGroup = {
      id: genId(),
      workspaceId: wsId,
      root: leafNode(uiId),
      createdAt: Date.now(),
    };
    set((state) => ({
      tabs: [...state.tabs, tab],
      tabGroups: [...state.tabGroups, group],
      activeUiId: uiId,
    }));
    return uiId;
  },

  removeTab: (uiId) => {
    const { tabs, tabGroups, activeUiId, activeWorkspaceId } = get();
    const group = findGroupForTab(tabGroups, uiId);

    // Remove from the containing group's tree
    const newGroups: TabGroup[] = [];
    for (const g of tabGroups) {
      if (g === group) {
        const newRoot = removeFromTree(g.root, uiId);
        if (newRoot !== null) {
          newGroups.push({ ...g, root: newRoot });
        }
        // If newRoot is null, the group is empty — drop it
      } else {
        newGroups.push(g);
      }
    }

    const remainingTabs = tabs.filter((t) => t.uiId !== uiId);

    // Compute new active leaf
    let newActive: string | null = activeUiId;
    if (activeUiId === uiId) {
      // Pick another leaf in the same group (if it still exists),
      // else first leaf of any group in active workspace.
      const sameGroup = newGroups.find((g) => g === group || g.id === group?.id);
      if (sameGroup) {
        const leaves = collectLeafUiIds(sameGroup.root);
        newActive = leaves[0] ?? null;
      } else {
        const wsGroups = newGroups.filter(
          (g) => g.workspaceId === activeWorkspaceId,
        );
        const firstLeaf = wsGroups
          .flatMap((g) => collectLeafUiIds(g.root))
          .find(Boolean);
        newActive = firstLeaf ?? null;
      }
    }

    set({ tabs: remainingTabs, tabGroups: newGroups, activeUiId: newActive });
  },

  setActiveTab: (uiId) => set({ activeUiId: uiId }),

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

  setAgentState: (uiId, agentState, sessionId, agent) => {
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.uiId === uiId ? { ...t, agentState, sessionId, agent } : t,
      ),
    }));
  },

  updateTabCwd: (uiId, cwd) => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.uiId === uiId ? { ...t, cwd } : t)),
    }));
  },

  hydrate: ({ workspaces, activeWorkspaceId, tabs, tabGroups, activeUiId }) => {
    set({ workspaces, activeWorkspaceId, tabs, tabGroups, activeUiId });
  },

  splitTab: (uiId, direction = "horizontal") => {
    const { tabs, tabGroups } = get();
    const source = tabs.find((t) => t.uiId === uiId);
    if (!source) return null;
    const group = findGroupForTab(tabGroups, uiId);
    if (!group) return null;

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
      agent: null,
    };

    const newRoot = splitAtLeaf(group.root, uiId, direction, newUiId);

    set((state) => ({
      tabs: [...state.tabs, newTab],
      tabGroups: state.tabGroups.map((g) =>
        g.id === group.id ? { ...g, root: newRoot } : g,
      ),
      activeUiId: newUiId,
    }));
    return newUiId;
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
      if (state.workspaces.length <= 1) return state;
      const remainingWs = state.workspaces.filter((w) => w.id !== id);
      const remainingGroups = state.tabGroups.filter((g) => g.workspaceId !== id);
      const groupTabIds = new Set(
        remainingGroups.flatMap((g) => collectLeafUiIds(g.root)),
      );
      const remainingTabs = state.tabs.filter((t) => groupTabIds.has(t.uiId));
      let newActiveWs = state.activeWorkspaceId;
      let newActiveTab = state.activeUiId;
      if (state.activeWorkspaceId === id) {
        const firstRemaining = remainingWs[0];
        newActiveWs = firstRemaining
          ? firstRemaining.id
          : state.activeWorkspaceId;
        const groupsInWs = remainingGroups.filter(
          (g) => g.workspaceId === newActiveWs,
        );
        const firstLeaf = groupsInWs
          .flatMap((g) => collectLeafUiIds(g.root))
          .find(Boolean);
        newActiveTab = firstLeaf ?? null;
      }
      return {
        workspaces: remainingWs,
        tabs: remainingTabs,
        tabGroups: remainingGroups,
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
      const groupsInWs = state.tabGroups.filter((g) => g.workspaceId === id);
      const firstLeaf = groupsInWs
        .flatMap((g) => collectLeafUiIds(g.root))
        .find(Boolean);
      return {
        activeWorkspaceId: id,
        activeUiId: firstLeaf ?? null,
      };
    });
  },

  moveGroupToWorkspace: (groupId, workspaceId) => {
    set((state) => {
      const tabGroups = state.tabGroups.map((g) =>
        g.id === groupId ? { ...g, workspaceId } : g,
      );
      // If the moved group held the active pane and we're now viewing a
      // different workspace, repoint active to a tab still in view.
      let activeUiId = state.activeUiId;
      const moved = tabGroups.find((g) => g.id === groupId);
      const movedLeaves = moved ? collectLeafUiIds(moved.root) : [];
      if (
        activeUiId &&
        movedLeaves.includes(activeUiId) &&
        workspaceId !== state.activeWorkspaceId
      ) {
        const firstLeaf = tabGroups
          .filter((g) => g.workspaceId === state.activeWorkspaceId)
          .flatMap((g) => collectLeafUiIds(g.root))
          .find(Boolean);
        activeUiId = firstLeaf ?? null;
      }
      return { tabGroups, activeUiId };
    });
  },
}));

export { newNodeId };
