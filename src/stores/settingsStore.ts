import { create } from "zustand";
import {
  loadSettings,
  saveSettings,
  setRemoteEnabled,
  setMcpEnabled,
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
  mcpEnabled: false,
  usageAlertPercent: 80,
  kerjaanReminderEnabled: true,
  kerjaanReminderTime: "09:00",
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
      setMcpEnabled(s.mcpEnabled ?? false).catch(() => {});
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
      mcpEnabled: next.mcpEnabled,
      usageAlertPercent: next.usageAlertPercent,
      kerjaanReminderEnabled: next.kerjaanReminderEnabled,
      kerjaanReminderTime: next.kerjaanReminderTime,
    };
    set(patch);
    if (patch.remoteEnabled !== undefined) {
      setRemoteEnabled(patch.remoteEnabled).catch(() => {});
    }
    if (patch.mcpEnabled !== undefined) {
      setMcpEnabled(patch.mcpEnabled).catch(() => {});
    }
    // Deliberately NOT wrapped in try/catch: a swallowed write error lets
    // SettingsDialog clear its "unsaved" badge and print "Settings synced"
    // while config.toml never changed. Let it reject — the dialog's own catch
    // keeps `dirty` on, which is the honest signal.
    await saveSettings(payload);
  },
}));
