import { toCanvas } from "html-to-image";
import { getTerminal } from "@/components/terminal/Terminal";
import { useTerminalStore } from "@/stores/terminalStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { getTheme } from "@/lib/themes";

/** Frame padding (css px) drawn around the terminal in the exported image. */
const PADDING = 16;

/**
 * Capture a terminal pane as a PNG (padding + theme background) and copy it to
 * the clipboard. Pass a uiId, or omit to capture the active pane.
 *
 * ponytail: DOM-renderer capture. Valid ONLY while xterm uses its DOM renderer.
 * If @xterm/addon-webgl is ever loaded, html-to-image returns a blank/black
 * image (WebGL preserveDrawingBuffer:false). Upgrade path if WebGL is adopted:
 * rasterize xterm.buffer to an OffscreenCanvas instead (renderer-independent).
 */
export async function capturePaneToClipboard(uiId?: string): Promise<boolean> {
  const id = uiId ?? useTerminalStore.getState().activeUiId;
  if (!id) return false;
  const lt = getTerminal(id);
  if (!lt) return false;

  const bg = getTheme(useSettingsStore.getState().themeName).background ?? "#0a0a0a";
  const ratio = (window.devicePixelRatio || 1) * 2; // crisp text in PDF/report

  lt.holder.classList.add("xterm-screenshotting");
  try {
    const src = await toCanvas(lt.holder, { pixelRatio: ratio, backgroundColor: bg });
    const pad = Math.round(PADDING * ratio);
    const out = document.createElement("canvas");
    out.width = src.width + pad * 2;
    out.height = src.height + pad * 2;
    const ctx = out.getContext("2d");
    if (!ctx) return false;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, pad, pad);
    const blob = await new Promise<Blob | null>((res) =>
      out.toBlob(res, "image/png"),
    );
    if (!blob) return false;
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": blob }),
    ]);
    return true;
  } catch (e) {
    console.error("screenshot failed", e);
    return false;
  } finally {
    lt.holder.classList.remove("xterm-screenshotting");
  }
}
