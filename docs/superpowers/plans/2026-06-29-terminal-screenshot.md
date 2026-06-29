# Terminal Screenshot (1-click) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One click (camera button / `Ctrl+Shift+S` / command palette) copies a clean PNG of the active terminal pane to the clipboard, ready to paste into a report document.

**Architecture:** Frontend-only. xterm renders to **DOM**, so `html-to-image` rasterizes the live pane element; a second Canvas 2D pass adds padding + theme-background frame; the PNG goes to the clipboard via the web Clipboard API. No Rust command, no Tauri plugin, no new capability.

**Tech Stack:** React 19 + TypeScript, xterm.js (DOM renderer), `html-to-image` (new dep), Tailwind v4, bun (package manager).

## Global Constraints

- TS config is strict: `strict: true` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`. Code must satisfy all three.
- Windows-only app; package manager is **bun** (`bun.lock`).
- **Frontend-only:** no new `#[tauri::command]`, no Tauri plugin, no capability/permission change.
- Only **one** new npm dependency allowed: `html-to-image`. No other deps.
- **Renderer guardrail:** capture works only while the xterm **DOM** renderer is active. `@xterm/addon-webgl` is installed but never loaded — do NOT load it. If it is ever loaded, DOM capture returns a blank image; fallback is buffer-to-canvas (out of scope here). Mark the capture helper with a `// ponytail:` comment stating this.
- No test runner exists and none will be added. Verification per task = `bun run build` (tsc typecheck) + the stated manual smoke test.

---

### Task 1: Capture core — dependency, `getTerminal` getter, `screenshot.ts`, scrollbar CSS

**Files:**
- Modify: `package.json` (via `bun add html-to-image`)
- Modify: `src/components/terminal/Terminal.tsx` (add `getTerminal` export after `disposeTerminal`, ~line 81)
- Create: `src/lib/screenshot.ts`
- Modify: `src/styles.css` (append scrollbar-hide rule)

**Interfaces:**
- Produces: `getTerminal(uiId: string): LiveTerminal | undefined` (exported from `Terminal.tsx`)
- Produces: `capturePaneToClipboard(uiId?: string): Promise<boolean>` (exported from `src/lib/screenshot.ts`) — captures the given pane (or the active pane if omitted), copies a PNG to the clipboard, returns `true` on success.

- [ ] **Step 1: Add the dependency**

Run: `bun add html-to-image`
Expected: `package.json` `dependencies` gains `"html-to-image": "^1.x"`, `bun.lock` updated.

- [ ] **Step 2: Export a `getTerminal` getter from Terminal.tsx**

In `src/components/terminal/Terminal.tsx`, immediately after the `disposeTerminal` function (after its closing `}` near line 81), add:

```ts
/** Read a pane's live xterm/holder (for screenshot etc.). Undefined if absent/disposed. */
export function getTerminal(uiId: string): LiveTerminal | undefined {
  const lt = REGISTRY.get(uiId);
  return lt && !lt.disposed ? lt : undefined;
}
```

- [ ] **Step 3: Create `src/lib/screenshot.ts`**

Create `src/lib/screenshot.ts` with exactly:

```ts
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
```

- [ ] **Step 4: Append the scrollbar-hide rule to `src/styles.css`**

Append to the end of `src/styles.css`:

```css
/* Hide the xterm scrollbar while taking a screenshot so report images stay clean. */
.xterm-screenshotting .xterm-viewport::-webkit-scrollbar {
  display: none;
}
```

- [ ] **Step 5: Typecheck**

Run: `bun run build`
Expected: PASS (no TS errors). This compiles `screenshot.ts`, the new export, and confirms `html-to-image` types resolve.

- [ ] **Step 6: Commit**

```bash
git add package.json bun.lock src/lib/screenshot.ts src/components/terminal/Terminal.tsx src/styles.css
git commit -m "feat(screenshot): pane-to-PNG clipboard capture core"
```

---

### Task 2: Camera button + ✓ flash + active-pane trigger listener (Terminal.tsx)

**Files:**
- Modify: `src/components/terminal/Terminal.tsx`

**Interfaces:**
- Consumes: `capturePaneToClipboard(uiId?)` from `src/lib/screenshot.ts` (Task 1)
- Listens for: `window` `CustomEvent('wmux:screenshot-pane')` — only the **active** pane reacts (Task 3 dispatches it). The per-pane camera button captures its own pane directly.

- [ ] **Step 1: Update imports**

In `src/components/terminal/Terminal.tsx`:

Change the React import (line 1) to add `useCallback`:

```ts
import { useCallback, useEffect, useRef, useState } from "react";
```

Add `Camera` and `Check` to the existing `lucide-react` import block (lines 7-15):

```ts
import {
  Columns2,
  Rows2,
  Copy,
  ClipboardPaste,
  SquareDashedMousePointer,
  Eraser,
  Camera,
  Check,
  X as XIcon,
} from "lucide-react";
```

Add the helper import alongside the other `@/lib` imports (e.g. after line 30 `import { getTheme } ...`):

```ts
import { capturePaneToClipboard } from "@/lib/screenshot";
```

- [ ] **Step 2: Add flash state + `shoot` callback + active-pane listener**

Inside the `Terminal` component, after the `ready` state declaration (after line 109), add:

```ts
  const [flashed, setFlashed] = useState(false);

  // Capture THIS pane → clipboard, then flash a ✓ for 1s on success.
  const shoot = useCallback(() => {
    capturePaneToClipboard(uiId).then((ok) => {
      if (!ok) return;
      setFlashed(true);
      window.setTimeout(() => setFlashed(false), 1000);
    });
  }, [uiId]);
```

Then, after the activation `useEffect` that ends at line 366 (the one with `}, [active]);`), add a listener so global triggers hit the active pane:

```ts
  // Global screenshot trigger (Ctrl+Shift+S / command palette) → active pane.
  useEffect(() => {
    if (!active) return;
    const onShot = () => shoot();
    window.addEventListener("wmux:screenshot-pane", onShot);
    return () => window.removeEventListener("wmux:screenshot-pane", onShot);
  }, [active, shoot]);
```

- [ ] **Step 3: Add the `group` class + camera button to the pane container**

In the returned JSX, change the pane container's className (line 412-416) to add `group`:

```tsx
        <div
          className={cn(
            "group relative h-full w-full overflow-hidden bg-background transition-shadow",
            ringClass,
          )}
          onMouseDown={() => {
            // Click any pane → activate it (focus follows mouse).
            // Use mousedown (fires before xterm steals focus).
            useTerminalStore.getState().setActiveTab(uiId);
          }}
        >
```

Immediately after the `<div ref={containerRef} ... />` line (line 423), add the button:

```tsx
          <button
            type="button"
            data-screenshot-ignore
            title="Screenshot pane → clipboard (Ctrl+Shift+S)"
            aria-label="Screenshot pane"
            onClick={(e) => {
              e.stopPropagation();
              useTerminalStore.getState().setActiveTab(uiId);
              shoot();
            }}
            className={cn(
              "absolute right-1.5 top-1.5 z-10 rounded p-1 text-muted-foreground/80 transition-opacity hover:bg-accent hover:text-accent-foreground",
              "opacity-0 group-hover:opacity-100 focus:opacity-100",
              active && "opacity-100",
            )}
          >
            {flashed ? (
              <Check className="size-3.5 text-agent-done" />
            ) : (
              <Camera className="size-3.5" />
            )}
          </button>
```

- [ ] **Step 4: Typecheck**

Run: `bun run build`
Expected: PASS.

- [ ] **Step 5: Manual smoke test**

Run: `bun run tauri dev` (compiles the Rust backend — if Smart App Control blocks a fresh build-script binary with os error 4551, that's the pre-existing env issue noted in memory; the screenshot feature itself is frontend-only).
Then in the app:
1. Hover a pane → a camera icon appears top-right. Click it.
2. The icon flashes a green ✓ for ~1s.
3. Paste (`Ctrl+V`) into Paint / Word / a chat box → a PNG of the pane appears, with padding and the theme background color around it, no scrollbar.
Expected: image pastes correctly and looks report-ready.

- [ ] **Step 6: Commit**

```bash
git add src/components/terminal/Terminal.tsx
git commit -m "feat(screenshot): per-pane camera button with check-flash"
```

---

### Task 3: Global triggers — Ctrl+Shift+S, command palette, shortcuts help

**Files:**
- Modify: `src/App.tsx` (keydown handler, ~after line 371)
- Modify: `src/components/palette/CommandPalette.tsx` (import + palette item, ~after line 175)
- Modify: `src/components/help/ShortcutsHelp.tsx` (entry in "Pane splits" group, ~after line 36)

**Interfaces:**
- Consumes: the `wmux:screenshot-pane` listener registered by the active pane (Task 2). All three surfaces below just dispatch that event.

- [ ] **Step 1: Add `Ctrl+Shift+S` to the global keydown handler (App.tsx)**

In `src/App.tsx`, inside the `onKey` handler, after the `Ctrl+Shift+M` block (ends ~line 371), add:

```ts
      // Ctrl+Shift+S — screenshot active pane → clipboard
      if (e.ctrlKey && e.shiftKey && (e.key === "S" || e.key === "s")) {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("wmux:screenshot-pane"));
        return;
      }
```

- [ ] **Step 2: Add the command-palette item (CommandPalette.tsx)**

In `src/components/palette/CommandPalette.tsx`, add `Camera` to the `lucide-react` import block (lines 3-18), e.g. after `Keyboard,`:

```ts
  Keyboard,
  Camera,
```

Then, inside the "Tabs" `Command.Group`, immediately after the `{activeUiId && activeTab && (<> ... </>)}` split block (after line 176, before the `{tabs.length > 1 && ...}` block), add:

```tsx
            {activeUiId && (
              <PaletteItem
                value="screenshot active pane image clipboard png"
                icon={<Camera className="size-3.5" />}
                label="Screenshot pane → clipboard"
                shortcut="Ctrl+Shift+S"
                onSelect={() =>
                  runAndClose(() => {
                    window.dispatchEvent(
                      new CustomEvent("wmux:screenshot-pane"),
                    );
                  })
                }
              />
            )}
```

- [ ] **Step 3: Document the shortcut (ShortcutsHelp.tsx)**

In `src/components/help/ShortcutsHelp.tsx`, in the "Pane splits" group's `shortcuts` array, after the "Split active pane → down" entry (after line 36), add:

```ts
      {
        keys: ["Ctrl", "Shift", "S"],
        action: "Screenshot active pane → clipboard",
      },
```

- [ ] **Step 4: Typecheck**

Run: `bun run build`
Expected: PASS.

- [ ] **Step 5: Manual smoke test**

In `bun run tauri dev`:
1. Focus a pane, press `Ctrl+Shift+S` → the focused pane's camera flashes ✓ → paste works.
2. Open command palette (`Ctrl+K`), type "screenshot", select the item → active pane flashes ✓ → paste works.
3. Open shortcuts help (`Ctrl+?`) → "Ctrl + Shift + S — Screenshot active pane → clipboard" is listed under Pane splits.
Expected: all three paths copy the active pane image to the clipboard.

- [ ] **Step 6: Commit**

```bash
git add src/App.tsx src/components/palette/CommandPalette.tsx src/components/help/ShortcutsHelp.tsx
git commit -m "feat(screenshot): Ctrl+Shift+S, command palette, and help entry"
```

---

## After the plan

Per the spec's "Release" note and tracked task: bump version to 0.3.0 (`package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`) and rebuild the NSIS + portable installer artifacts. Do this only after all three tasks are verified.

## Self-Review

- **Spec coverage:** clipboard-only PNG (Task 1 `capturePaneToClipboard`); padding + theme bg frame (Task 1 Canvas 2D pass + `backgroundColor`); camera button 1-click (Task 2); `Ctrl+Shift+S` + palette + help (Task 3); DOM-renderer guardrail (`// ponytail:` comment, Task 1; Global Constraints); active-pane viewport scope (capture of `holder`); no Rust/plugin/dep beyond `html-to-image` (Global Constraints). All covered.
- **Out of scope honored:** no file save, no scrollback, no title bar, no SVG, no copy-as-text, no webview capture.
- **Type consistency:** `getTerminal` returns `LiveTerminal | undefined`; `capturePaneToClipboard(uiId?: string): Promise<boolean>` used identically in Task 2 button + listener and Task 3 (via event). Event name `wmux:screenshot-pane` identical across dispatch (App, palette) and listen (Terminal).
- **No placeholders:** every code step is complete and copy-pasteable.
