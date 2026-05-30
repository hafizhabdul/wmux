import { create } from "zustand";

interface OverlayStore {
  openCount: number;
  inc: () => void;
  dec: () => void;
}

export const useOverlayStore = create<OverlayStore>((set) => ({
  openCount: 0,
  inc: () => set((s) => ({ openCount: s.openCount + 1 })),
  dec: () => set((s) => ({ openCount: Math.max(0, s.openCount - 1) })),
}));
