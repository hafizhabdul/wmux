import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface LoungeSite {
  id: string;
  label: string;
  url: string;
}

const DEFAULT_SITES: LoungeSite[] = [
  { id: "x", label: "X", url: "https://x.com" },
  { id: "threads", label: "Threads", url: "https://www.threads.net" },
  { id: "instagram", label: "Instagram", url: "https://www.instagram.com" },
  { id: "tiktok", label: "TikTok", url: "https://www.tiktok.com" },
  { id: "youtube", label: "YouTube", url: "https://www.youtube.com" },
  { id: "baca", label: "Baca", url: "https://medium.com" },
];

interface LoungeStore {
  sites: LoungeSite[];
  add: (label: string, url: string) => void;
  remove: (id: string) => void;
}

export const useLoungeStore = create<LoungeStore>()(
  persist(
    (set) => ({
      sites: DEFAULT_SITES,
      add: (label, url) =>
        set((s) => ({
          sites: [
            ...s.sites,
            { id: Math.random().toString(36).slice(2), label, url },
          ],
        })),
      remove: (id) =>
        set((s) => ({ sites: s.sites.filter((x) => x.id !== id) })),
    }),
    { name: "wmux-lounge" },
  ),
);
