import { create } from "zustand";
import type { ShellInfo, AgentState } from "@/lib/tauri";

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
}

interface TerminalStore {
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
  hydrate: (tabs: Tab[], activeUiId: string | null) => void;
}

function genId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export const useTerminalStore = create<TerminalStore>((set, get) => ({
  tabs: [],
  activeUiId: null,

  addTab: (shell, cwd) => {
    const uiId = genId();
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
    };
    set((state) => ({
      tabs: [...state.tabs, tab],
      activeUiId: uiId,
    }));
    return uiId;
  },

  removeTab: (uiId) => {
    const { tabs, activeUiId } = get();
    const remaining = tabs.filter((t) => t.uiId !== uiId);
    let newActive = activeUiId;
    if (activeUiId === uiId) {
      const idx = tabs.findIndex((t) => t.uiId === uiId);
      const next = remaining[idx] ?? remaining[idx - 1] ?? remaining[0];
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

  hydrate: (tabs, activeUiId) => {
    set({ tabs, activeUiId });
  },
}));
