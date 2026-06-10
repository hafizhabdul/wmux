import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { getClaudeUsage, type RateLimitWindow } from "@/lib/tauri";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  sendNotification,
  isPermissionGranted,
  requestPermission,
} from "@tauri-apps/plugin-notification";

interface Win {
  key: string;
  label: string;
  win: RateLimitWindow;
}

function pickWindows(
  rl: Record<string, RateLimitWindow | null> | null | undefined,
): Win[] {
  if (!rl) return [];
  const out: Win[] = [];
  const fh = rl["five_hour"];
  if (fh?.used_percentage != null)
    out.push({ key: "5h", label: "5-hour session", win: fh });
  const wk = rl["weekly"] ?? rl["seven_day"] ?? rl["week"] ?? null;
  if (wk?.used_percentage != null)
    out.push({ key: "wk", label: "weekly", win: wk });
  const codex = rl["codex"] ?? rl["primary"] ?? null;
  if (out.length === 0 && codex?.used_percentage != null)
    out.push({ key: "codex", label: "plan", win: codex });
  return out;
}

/**
 * Fires a desktop notification once when agent plan usage crosses
 * the configured threshold, so you don't blow past your limit unawares. Fires
 * once per window instance (keyed by `resets_at`) — re-arms automatically when
 * the window resets.
 */
export function usePlanUsageAlerts() {
  const threshold = useSettingsStore((s) => s.usageAlertPercent);
  // windowKey -> resets_at we last alerted for
  const notified = useRef<Record<string, number>>({});

  const { data } = useQuery({
    queryKey: ["claude-usage"],
    queryFn: getClaudeUsage,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });

  useEffect(() => {
    if (!threshold || threshold <= 0) return;
    const windows = pickWindows(data?.rateLimits);
    if (windows.length === 0) return;

    let cancelled = false;
    (async () => {
      let granted = false;
      try {
        granted = await isPermissionGranted();
        if (!granted) granted = (await requestPermission()) === "granted";
      } catch {
        granted = false;
      }
      if (!granted || cancelled) return;

      for (const w of windows) {
        const pct = w.win.used_percentage ?? 0;
        const resetsAt = w.win.resets_at ?? 0;
        if (pct >= threshold && notified.current[w.key] !== resetsAt) {
          notified.current[w.key] = resetsAt; // fire once per window instance
          const provider = data?.provider ?? "Agent";
          try {
            sendNotification({
              title: `${provider} ${w.label} usage at ${Math.round(pct)}%`,
              body: `You've used ${Math.round(pct)}% of your ${w.label} quota — ease off before you hit the cap.`,
            });
          } catch (e) {
            console.error("usage alert notification failed", e);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [data, threshold]);
}
