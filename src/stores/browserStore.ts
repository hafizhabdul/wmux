import { create } from "zustand";

interface BrowserStore {
  visible: boolean;
  history: string[];
  /** Index into history. -1 = no current page. */
  historyIdx: number;

  currentUrl: () => string | null;
  canGoBack: () => boolean;
  canGoForward: () => boolean;

  open: (url: string) => void;
  close: () => void;
  toggle: () => void;
  navigate: (url: string) => void;
  goBack: () => void;
  goForward: () => void;
}

export const useBrowserStore = create<BrowserStore>((set, get) => ({
  visible: false,
  history: [],
  historyIdx: -1,

  currentUrl: () => {
    const { history, historyIdx } = get();
    return history[historyIdx] ?? null;
  },

  canGoBack: () => get().historyIdx > 0,
  canGoForward: () => {
    const { historyIdx, history } = get();
    return historyIdx >= 0 && historyIdx < history.length - 1;
  },

  open: (url) => {
    set((state) => {
      // Truncate forward history when opening a new URL
      const newHistory = [...state.history.slice(0, state.historyIdx + 1), url];
      return {
        visible: true,
        history: newHistory,
        historyIdx: newHistory.length - 1,
      };
    });
  },

  navigate: (url) => {
    const { open } = get();
    open(url);
  },

  close: () => set({ visible: false }),
  toggle: () => set((s) => ({ visible: !s.visible })),

  goBack: () => {
    set((state) => {
      if (state.historyIdx <= 0) return state;
      return { historyIdx: state.historyIdx - 1 };
    });
  },

  goForward: () => {
    set((state) => {
      if (state.historyIdx >= state.history.length - 1) return state;
      return { historyIdx: state.historyIdx + 1 };
    });
  },
}));
