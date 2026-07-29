import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { useOverlay } from "@/hooks/useOverlay";
import type { Project } from "@/lib/kerjaan";
import { deleteBoard, loadBoard } from "@/lib/tauri";
import { useTasksStore } from "@/stores/tasksStore";
import { deadBoards } from "./KerjaanBoard";

interface HapusProjectDialogProps {
  project: Project | null; // null = closed
  onClose: () => void;
}

const fmtSize = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(0)} KB`);

export function HapusProjectDialog({ project, onClose }: HapusProjectDialogProps) {
  // Hand-rolled modal, NOT window.confirm — that never bumps the overlay counter,
  // so the native browser webview would keep painting on top of it.
  useOverlay(project !== null);
  const tasks = useTasksStore((s) => s.tasks);
  const removeProject = useTasksStore((s) => s.removeProject);
  // null = not measured yet (the dialog paints before the IPC answers), 0 = no board file.
  const [boardSize, setBoardSize] = useState<number | null>(null);
  const projectId = project?.id ?? null;

  // ponytail: the size comes from loadBoard() (read the file, then measure the
  // string), not from a new `board_size` command. One extra IPC, only when the
  // user asks to delete. Ceiling: if a board passes ~5 MB and this dialog feels
  // slow, add `board_size(id) -> u64` in boards.rs (6 lines).
  useEffect(() => {
    setBoardSize(null);
    if (projectId === null) return;
    let alive = true;
    loadBoard(projectId)
      .then((json) => {
        if (alive) setBoardSize(json === null ? 0 : new Blob([json]).size);
      })
      .catch(console.error);
    return () => {
      alive = false;
    };
  }, [projectId]);

  useEffect(() => {
    if (!project) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [project, onClose]);

  if (!project) return null;

  const mine = tasks.filter((t) => t.projectId === project.id);
  const done = mine.filter((t) => t.doneAt !== null).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-[26rem] rounded-lg border border-border bg-popover shadow-2xl">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Trash2 className="size-3.5 shrink-0 text-destructive" />
          <span className="font-mono text-xs font-semibold text-foreground">Hapus project</span>
        </header>

        <div className="px-4 py-4 font-mono text-xs leading-relaxed text-muted-foreground">
          Hapus project{" "}
          <span className="inline-flex items-center gap-1 align-middle font-semibold text-foreground">
            <span className="size-2 rounded-full" style={{ background: project.color }} />
            {project.name}
          </span>
          ?{" "}
          <span className="font-semibold text-foreground">
            {mine.length} task ({done} sudah kelar)
            {boardSize ? ` + papan ${fmtSize(boardSize)}` : null}
          </span>{" "}
          ikut terhapus permanen. Nggak ada undo.
          {/* Never say "papan 0 KB" — an empty board reads as a bug. */}
          {boardSize === 0 && (
            <span className="text-muted-foreground/60"> Papannya sendiri belum ada.</span>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-border px-4 py-3">
          <span className="font-mono text-[10px] text-muted-foreground/60">Esc buat batal</span>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded bg-secondary px-4 py-1.5 font-mono text-xs text-secondary-foreground hover:bg-secondary/80"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => {
                // FIRST line, before the store changes: removeProject only
                // schedules a render, so <KerjaanBoard> unmounts after this
                // handler returns and its cleanup flush would write the file
                // delete_board just removed. Nothing orders those two invokes.
                deadBoards.add(project.id);
                removeProject(project.id);
                // Fire-and-forget: the project is already gone from the store, a
                // leftover file would just be orphaned bytes.
                deleteBoard(project.id).catch(console.error);
                onClose();
              }}
              className="rounded bg-destructive px-4 py-1.5 font-mono text-xs text-white hover:bg-destructive/90"
            >
              Hapus
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
