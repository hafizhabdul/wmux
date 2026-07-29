import { useEffect, useState } from "react";
import { dayKey } from "@/lib/kerjaan";

/**
 * Today's local day key, recomputed on window focus + every 60s. Without this,
 * a wmux left running overnight keeps yesterday's key and every section shows
 * the wrong day. setState only fires when the key actually changes.
 */
export function useTodayKey(): string {
  const [key, setKey] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const tick = () => {
      const k = dayKey(new Date());
      setKey((prev) => (prev === k ? prev : k));
    };
    const id = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return key;
}
