import { create } from "zustand";

export type ActivityView = "tabs" | "scm" | "lounge";

interface ActivityBarStore {
  activeView: ActivityView;
  setView: (v: ActivityView) => void;
}

export const useActivityBarStore = create<ActivityBarStore>((set) => ({
  activeView: "tabs",
  setView: (v) => set({ activeView: v }),
}));
