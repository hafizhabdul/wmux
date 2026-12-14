import { create } from "zustand";

export type ActivityView = "tabs" | "scm" | "lounge";

interface ActivityBarStore {
  activeView: ActivityView;
  setView: (v: ActivityView) => void;
  // Kerjaan is a boolean overlay, NOT a fourth ActivityView: making it a view
  // would hide the tab list panel — and with it the agent status dots, which
  // are the whole point of wmux — exactly while you plan your morning.
  kerjaanOpen: boolean;
  toggleKerjaan: () => void;
  setKerjaan: (v: boolean) => void;
  // AI chat: same kind of overlay over the main area. The two are mutually
  // exclusive — opening one closes the other, never two stacked full-screen.
  chatOpen: boolean;
  toggleChat: () => void;
  setChat: (v: boolean) => void;
}

// ponytail: not persisted. Kerjaan always starts closed after a restart — zero
// code, and that is the right behaviour for an overlay. Ceiling: if it ever
// needs to be remembered, wrap in `persist` with `partialize` on one field.
export const useActivityBarStore = create<ActivityBarStore>((set) => ({
  activeView: "tabs",
  setView: (v) => set({ activeView: v }),
  kerjaanOpen: false,
  toggleKerjaan: () =>
    set((s) => ({ kerjaanOpen: !s.kerjaanOpen, chatOpen: false })),
  setKerjaan: (v) => set((s) => ({ kerjaanOpen: v, chatOpen: v ? false : s.chatOpen })),
  chatOpen: false,
  toggleChat: () => set((s) => ({ chatOpen: !s.chatOpen, kerjaanOpen: false })),
  setChat: (v) => set((s) => ({ chatOpen: v, kerjaanOpen: v ? false : s.kerjaanOpen })),
}));
