import { useEffect } from "react";
import {
  sendNotification,
  isPermissionGranted,
  requestPermission,
} from "@tauri-apps/plugin-notification";
import { useSettingsStore } from "@/stores/settingsStore";
import { useTasksStore } from "@/stores/tasksStore";
import { dayKey, splitSections, timeLabel } from "@/lib/kerjaan";

/**
 * One OS toast per day at the configured local time: "N task hari ini, M
 * nunggak". If wmux starts AFTER that time and today's toast has not gone out
 * yet, it fires once on the first tick — the `now >= target && not sent today`
 * condition covers that on its own, no start-up branch needed.
 */
export function useKerjaanReminder(): void {
  // `loaded` matters: settings arrive from Rust asynchronously, and until they
  // do the store still holds DEFAULTS (enabled + 09:00). Without this gate a
  // user who turned the reminder off — or moved it to 11:00 — would still get
  // the toast on every boot, before their real settings land.
  const loaded = useSettingsStore((s) => s.loaded);
  const enabled = useSettingsStore((s) => s.kerjaanReminderEnabled);
  const time = useSettingsStore((s) => s.kerjaanReminderTime);
  // config.toml is hand-editable (Settings → Advanced points at it), so `time`
  // arrives unvalidated. "9:00" without the zero pad would make the string
  // compare below true on every tick — reminder dead forever, zero trace. Snap
  // anything that is not literal HH:MM back to the default.
  const target = /^\d{2}:\d{2}$/.test(time) ? time : "09:00";

  useEffect(() => {
    if (!loaded || !enabled) return;
    let cancelled = false;

    const tick = async () => {
      const now = new Date();
      const today = dayKey(now);
      // Both sides are zero-padded "HH:MM", so a string compare is a time compare.
      if (timeLabel(now.getTime()) < target) return;
      if (useTasksStore.getState().reminderSentOn === today) return;

      let granted = false;
      try {
        granted = await isPermissionGranted();
        if (!granted) granted = (await requestPermission()) === "granted";
      } catch {
        granted = false;
      }
      // OUTSIDE the try on purpose. App.tsx:273-283 has the same block with the
      // `if (!granted) return` INSIDE it: a throw there jumps to the catch, skips
      // the return, and notifies anyway. Do not copy that shape.
      if (!granted || cancelled) return;

      // Re-read after the await — the permission prompt can sit open across
      // several ticks, and by now another tick may already have sent today's.
      const st = useTasksStore.getState();
      if (st.reminderSentOn === today) return;
      st.markReminderSent(today);

      const { hariIni, kelewat } = splitSections(st.tasks, today);
      // Nothing planned and nothing overdue → no toast. "0 task hari ini, 0
      // nunggak" is noise, and an empty morning is exactly when you don't want
      // to be pinged. Still marked as sent above on purpose: adding a task at
      // 15:00 should not trigger a "morning" reminder a minute later.
      if (hariIni.length === 0 && kelewat.length === 0) return;

      try {
        sendNotification({
          title: "wmux — Kerjaan",
          body: `${hariIni.length} task hari ini, ${kelewat.length} nunggak`,
        });
      } catch (e) {
        console.error("kerjaan reminder failed", e);
      }
    };

    // ponytail: an interval of its own rather than riding useTodayKey's. That
    // hook only exposes a day key — a string that changes once a day — so there
    // is nothing per-minute to ride; sharing one tick would mean building an
    // event bus, far more code than these two lines. Same 60 s cadence, same
    // effect.
    void tick();
    const id = window.setInterval(() => void tick(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [loaded, enabled, target]);
}
