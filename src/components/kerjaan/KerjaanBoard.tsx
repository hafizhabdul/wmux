import { Suspense, lazy, useEffect, useRef, useState } from "react";
import type { ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import { loadBoard, saveBoard } from "@/lib/tauri";

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

// Must be set BEFORE the Excalidraw module is evaluated. Safe here because the
// module only arrives via the lazy() factory below (dynamic import), which runs
// on first render — long after this top-level line. Absolute path so it resolves
// against both origins: http://localhost:1420 (dev) and http://tauri.localhost
// (prod), which both serve the copied public/ folder at "/". The fonts live one
// level deeper (`<path>/fonts/<Family>/…`) — Excalidraw appends that segment
// itself. A wrong level = silent 404 + quiet fallback to the esm.sh CDN.
window.EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");

// Kept module-level so onChange can reach serializeAsJSON without re-importing.
// Non-null by the time any onChange fires: the callback only exists once the
// lazy component has resolved.
let mod: ExcalidrawModule | null = null;

const Excalidraw = lazy(async () => {
  // The stylesheet is REQUIRED: without it the component still mounts but its
  // whole UI — toolbar, islands, properties panel, context menu — renders
  // unstyled and is unusable. Imported INSIDE the factory, not at top level:
  // this file is statically imported by KerjaanView → App, so a top-level CSS
  // import would land in the initial bundle and break the "lazy, so startup is
  // unaffected" claim for the CSS half.
  await import("@excalidraw/excalidraw/index.css");
  mod = await import("@excalidraw/excalidraw");
  return { default: mod.Excalidraw };
});

const EMPTY_BOARD: ExcalidrawInitialDataState = {
  appState: { theme: "dark" },
  scrollToContent: true,
};

/**
 * THROWS on corrupt JSON — on purpose. Swallowing the parse error and returning
 * an empty canvas would render <Excalidraw>, whose mount-time onChange is
 * flushed 800 ms later, atomically replacing the damaged file with an empty
 * board. A half-written board is usually salvageable by hand; an overwritten
 * one is gone. Only a MISSING file (json === null) is an empty canvas.
 */
function toInitialData(json: string | null): ExcalidrawInitialDataState {
  if (!json) return EMPTY_BOARD;
  const saved = JSON.parse(json) as ExcalidrawInitialDataState;
  return {
    ...saved,
    appState: { ...saved.appState, theme: "dark" },
    scrollToContent: true,
  };
}

/**
 * Projects whose board file was just deleted. `flush` skips them, so the unmount
 * flush of a deleted project cannot recreate the file that delete_board removed
 * — the two invokes have no ordering guarantee between them.
 *
 * ponytail: a plain Set, never emptied. It holds a handful of base36 ids per
 * session (only projects the user actually deleted). Ceiling: if project delete
 * ever becomes bulk/scripted, clear it wherever the project list is rebuilt.
 */
export const deadBoards = new Set<string>();

/**
 * One Excalidraw canvas per project, persisted to %APPDATA%\wmux\boards\.
 *
 * This component is REMOUNTED BY ITS CALLER: KerjaanView renders
 * `<KerjaanBoard key={projectId} projectId={projectId} />`, so `projectId` never
 * changes over the life of an instance — never put a `key` on <Excalidraw>.
 */
export function KerjaanBoard({ projectId }: { projectId: string }) {
  // Load first, render second. Rendering <Excalidraw> before the file is read
  // would fire an onChange from the empty canvas and overwrite the saved board.
  const [initial, setInitial] = useState<{ data: ExcalidrawInitialDataState } | null>(null);
  const [failed, setFailed] = useState(false);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | null>(null);

  const flush = (pid: string) => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const json = pending.current;
    pending.current = null;
    if (!json || deadBoards.has(pid)) return;
    saveBoard(pid, json).catch((err) => {
      console.error(err);
      // Put the payload back so the next flush (timer or blur) retries it —
      // `??=` never clobbers a newer stroke that arrived while the write ran.
      pending.current ??= json;
    });
  };

  useEffect(() => {
    let alive = true;
    loadBoard(projectId)
      .then((json) => {
        if (alive) setInitial({ data: toInitialData(json) });
      })
      .catch((err) => {
        // Read or parse failed. Render NOTHING: an empty canvas here would fire
        // onChange on mount and overwrite the board we could not read, 800 ms
        // later, with no way back. Zero render = zero onChange = zero write.
        console.error(err);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [projectId]);

  // Flush on unmount: this cleanup closes over the OLD projectId and runs before
  // the next board mounts — without it the last strokes are lost (switching
  // projects, or closing Kerjaan entirely).
  useEffect(() => () => flush(projectId), [projectId]);

  // Quit-from-tray kills JS timers; blur is the cheapest save point we get.
  useEffect(() => {
    const onBlur = () => flush(projectId);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [projectId]);

  // ponytail: every debounce rewrites the WHOLE board (elements+appState+files),
  // no diffing. A few ms for boards of a few hundred KB. Ceiling: if a board
  // passes ~5 MB and saving feels laggy, only then consider incremental writes.
  return (
    // Inline style, NOT the .allow-select class: that rule is
    // `.allow-select, .allow-select *` and its `cursor: text` would leak onto
    // every Excalidraw tool button. Needed because `html { user-select: none }`
    // (styles.css:86) otherwise breaks the text tool's selection.
    <div className="h-full w-full" style={{ userSelect: "text" }}>
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center font-mono text-xs text-muted-foreground">
            Muat papan…
          </div>
        }
      >
        {failed && (
          <div className="flex h-full items-center justify-center px-6 text-center font-mono text-xs text-destructive">
            Papan gagal dibaca. Filenya nggak disentuh — coba tutup-buka Kerjaan lagi.
          </div>
        )}
        {initial && (
          <Excalidraw
            theme="dark"
            initialData={initial.data}
            onChange={(elements, appState, files) => {
              if (!mod) return;
              pending.current = mod.serializeAsJSON(elements, appState, files, "local");
              if (timer.current !== null) window.clearTimeout(timer.current);
              timer.current = window.setTimeout(() => flush(projectId), 800);
            }}
          />
        )}
      </Suspense>
    </div>
  );
}
