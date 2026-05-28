import { create } from "zustand";
import {
  loadSettings,
  saveSettings,
  setRemoteEnabled,
  type Settings,
} from "@/lib/tauri";

interface SettingsStore extends Settings {
  loaded: boolean;
  load: () => Promise<void>;
  update: (patch: Partial<Settings>) => Promise<void>;
}

const DEFAULTS: Settings = {
  defaultCwd: null,
  fontSize: 13,
  scrollback: 2000,
  mentionKeywords: [],
  themeName: "wmux-default",
  remoteEnabled: false,
  usageAlertPercent: 80,
};

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  ...DEFAULTS,
  loaded: false,

  load: async () => {
    try {
      const s = await loadSettings();
      set({ ...DEFAULTS, ...s, loaded: true });
      // Sync the backend remote server's live flag with the persisted setting.
      setRemoteEnabled(s.remoteEnabled ?? false).catch(() => {});
    } catch (e) {
      console.error("load settings failed", e);
      set({ loaded: true });
    }
  },

  update: async (patch) => {
    const next = { ...get(), ...patch };
    // Strip non-Settings fields before send
    const payload: Settings = {
      defaultCwd: next.defaultCwd,
      fontSize: next.fontSize,
      scrollback: next.scrollback,
      mentionKeywords: next.mentionKeywords,
      themeName: next.themeName,
      remoteEnabled: next.remoteEnabled,
      usageAlertPercent: next.usageAlertPercent,
    };
    set(patch);
    if (patch.remoteEnabled !== undefined) {
      setRemoteEnabled(patch.remoteEnabled).catch(() => {});
    }
    try {
      await saveSettings(payload);
    } catch (e) {
      console.error("save settings failed", e);
    }
  },
}));
