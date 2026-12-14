import { useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useOverlay } from "@/hooks/useOverlay";
import { useTodayKey } from "@/hooks/useTodayKey";
import type { Project } from "@/lib/kerjaan";
import { useTasksStore } from "@/stores/tasksStore";
import { TaskList } from "./TaskList";
import { Kanban } from "./Kanban";
import { KerjaanBoard } from "./KerjaanBoard";
import { HapusProjectDialog } from "./HapusProjectDialog";

export function KerjaanView() {
  // MUST be unconditional and first: the native browser webview paints ON TOP of
  // the DOM, so nothing can cover it with CSS. This bumps the overlay counter and
  // BrowserPane hides (not closes) its webview.
  useOverlay(true);
  const today = useTodayKey();
  const tasks = useTasksStore((s) => s.tasks);
  const projects = useTasksStore((s) => s.projects);
  const selectedTaskId = useTasksStore((s) => s.selectedTaskId);
  const lastBoardProjectId = useTasksStore((s) => s.lastBoardProjectId);
  const mode = useTasksStore((s) => s.kerjaanMode);
  const [askDelete, setAskDelete] = useState<Project | null>(null);

  // The board follows the selected task, then the last board opened, then the
  // first project. Because it moves implicitly, the pane needs its own header.
  const boardId =
    tasks.find((t) => t.id === selectedTaskId)?.projectId ?? lastBoardProjectId;
  const boardProject = projects.find((p) => p.id === boardId) ?? projects[0] ?? null;

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-background">
      {/* Kanban mode UNMOUNTS the whole <Group>, board included. That is what
          writes the last strokes to disk right now: KerjaanBoard's cleanup
          `() => flush(projectId)` closes over the projectId of its LAST render
          (KerjaanBoard.tsx:121-124). It stays correct only while setKerjaanMode
          writes ONE field (tasksStore.ts:193). The day someone also resets
          selectedTaskId / lastBoardProjectId in there, boardProject changes in
          the SAME commit as the unmount and project A's drawing is flushed into
          project B's file — silently, permanently. */}
      {mode === "kanban" ? (
        <Kanban today={today} onAskDelete={setAskDelete} />
      ) : (
        <Group orientation="horizontal" className="flex h-full w-full">
          <Panel id="kerjaan-list" defaultSize="38%" minSize={0} className="overflow-hidden">
            <TaskList today={today} onAskDelete={setAskDelete} />
          </Panel>
          <Separator className="w-px shrink-0 cursor-col-resize bg-border transition-colors hover:bg-primary/40" />
          <Panel id="kerjaan-board" minSize={0} className="overflow-hidden">
            <div className="flex h-full flex-col select-none">
              <header className="flex items-center gap-2 border-b border-border px-3 py-2">
                {boardProject ? (
                  <>
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ background: boardProject.color }}
                    />
                    <span className="truncate font-mono text-[10px] text-muted-foreground">
                      {boardProject.name}
                    </span>
                  </>
                ) : (
                  <span className="font-mono text-[10px] text-muted-foreground/60">
                    Belum ada project
                  </span>
                )}
              </header>
              {/* Inline style, NOT the .allow-select class: that rule is
                  `.allow-select, .allow-select *` and its `cursor: text` would leak
                  onto every Excalidraw tool button in potong 2. */}
              <div className="flex-1 overflow-hidden" style={{ userSelect: "text" }}>
                {boardProject ? (
                  // The `key` MUST live here, not on <Excalidraw> inside the board:
                  // with it there, the board component would survive the switch and
                  // flush project A's drawing into project B's file.
                  <KerjaanBoard key={boardProject.id} projectId={boardProject.id} />
                ) : (
                  <div className="flex h-full items-center justify-center font-mono text-xs text-muted-foreground/60">
                    Belum ada project. Bikin dulu di kiri.
                  </div>
                )}
              </div>
            </div>
          </Panel>
        </Group>
      )}
      <HapusProjectDialog project={askDelete} onClose={() => setAskDelete(null)} />
    </div>
  );
}
