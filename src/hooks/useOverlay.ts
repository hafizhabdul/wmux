import { useEffect } from "react";
import { useOverlayStore } from "@/stores/overlayStore";

/** While `open` is true, count this overlay so the native browser webview hides. */
export function useOverlay(open: boolean): void {
  const inc = useOverlayStore((s) => s.inc);
  const dec = useOverlayStore((s) => s.dec);
  useEffect(() => {
    if (!open) return;
    inc();
    return () => dec();
  }, [open, inc, dec]);
}
