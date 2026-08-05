import { useState } from "react";
import { LayoutGrid } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  splitKanban,
  statusOf,
  type Project,
  type Task,
  type TaskStatus,
} from "@/lib/kerjaan";
import { useTasksStore } from "@/stores/tasksStore";
import { KanbanCard } from "./KanbanCard";
import { ModeToggle } from "./ModeToggle";
import { ProjectChips } from "./ProjectChips";
import { QuickAdd } from "./QuickAdd";

const COL_HEAD =
  "flex items-center gap-1.5 px-2 pt-2 pb-1 font-mono text-[10px] tracking-wider text-muted-foreground/60 uppercase";

function Column({
  status,
  title,
  tasks,
  today,
  now,
  active,
  focus,
  onEnter,
  onLeave,
  onDropTask,
  onMove,
  onDragEnd,
  children,
}: {
  status: TaskStatus;
  title: string;
  tasks: Task[];
  today: string;
  now: number;
  active: boolean;
  focus: { id: string; dir: "fwd" | "back" } | null;
  onEnter: (s: TaskStatus) => void;
  onLeave: () => void;
  onDropTask: (id: string, s: TaskStatus) => void;
  onMove: (id: string, dir: "fwd" | "back") => void;
  onDragEnd: () => void;
  children?: React.ReactNode; // quick-add, BELUM only
}) {
  return (
    <div
      // preventDefault on dragover is MANDATORY and unconditional: without it the
      // browser treats this element as a non-target and onDrop NEVER fires.
      // Do not try to read dataTransfer here — the payload is protected during
      // dragover and getData() returns "".
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        onEnter(status);
      }}
      // dragleave also fires when the cursor moves onto a CHILD element.
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onLeave();
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDropTask(e.dataTransfer.getData("text/plain"), status);
      }}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col rounded border border-border bg-card/40",
        // Ring on the column itself — NOT a separate overlay. An overlay without
        // pointer-events-none swallows dragover/drop for the target underneath.
        active && "ring-1 ring-primary/40",
      )}
    >
      <div className={COL_HEAD}>{`${title} (${tasks.length})`}</div>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-1 pb-1">
        {tasks.map((t) => (
          <KanbanCard
            key={t.id}
            task={t}
            today={today}
            now={now}
            focus={focus?.id === t.id ? focus.dir : null}
            onMove={(dir) => onMove(t.id, dir)}
            onDragEnd={onDragEnd}
          />
        ))}
      </ul>
      {children}
    </div>
  );
}

interface KanbanProps {
  today: string;
  onAskDelete: (p: Project) => void;
}

export function Kanban({ today, onAskDelete }: KanbanProps) {
  const tasks = useTasksStore((s) => s.tasks);
  const filterProjectId = useTasksStore((s) => s.filterProjectId);
  const setStatus = useTasksStore((s) => s.setStatus);
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null);
  // Which card+direction to re-focus after a keyboard move. The card lands in a
  // different column's <ul>, so React destroys the focused button — see the
  // effect in KanbanCard. Without this the arrow buttons work once per Tab run.
  const [focus, setFocus] = useState<{ id: string; dir: "fwd" | "back" } | null>(null);

  // One timestamp per render for every "sejak N" label on screen.
  // ponytail: computed at render only. useTodayKey re-renders on focus + every
  // 60s but only when the DAY key changes, so a card left alone for hours can
  // keep saying "sejak 2 jam". Ceiling: if that starts to feel like a lie, add a
  // local useState + setInterval(60_000) counter here — ~6 lines, no new API.
  const now = Date.now();

  const filtered = filterProjectId ? tasks.filter((t) => t.projectId === filterProjectId) : tasks;
  const col = splitKanban(filtered, today);

  const drop = (id: string, next: TaskStatus) => {
    setDragOverCol(null);
    setFocus(null); // a mouse drag must not make a remounted card steal focus back
    // getState(), not the `tasks` closure: drag handlers outlive the render that
    // created them, and a dropped OS file gives a payload that is not an id.
    const t = useTasksStore.getState().tasks.find((x) => x.id === id);
    // Same-column drop is a NO-OP. "done" is not idempotent: re-stamping doneAt
    // would silently jump the card to the top of KELAR.
    if (!t || statusOf(t) === next) return;
    setStatus(id, next);
  };

  // Everything the three columns share, spelled once — only status/title/tasks
  // and the highlight differ.
  const common = {
    today,
    now,
    focus,
    onEnter: setDragOverCol,
    onLeave: () => setDragOverCol(null),
    onDropTask: drop,
    onMove: (id: string, dir: "fwd" | "back") => setFocus({ id, dir }),
    onDragEnd: () => setDragOverCol(null),
  };

  // No `projects.length === 0` branch on purpose (unlike TaskList.tsx:130-133):
  // the ProjectChips `+` button sits right above and the quick-add below already
  // says "Bikin project dulu", so three empty columns tell no lie.
  return (
    <div className="flex h-full flex-col select-none">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <LayoutGrid className="size-3.5 shrink-0 text-primary/80" />
        <span className="font-mono text-xs font-semibold text-foreground">Kerjaan</span>
        <div className="ml-auto">
          <ModeToggle />
        </div>
      </header>

      <ProjectChips onAskDelete={onAskDelete} />

      <div className="flex min-h-0 flex-1 gap-2 p-2">
        <Column
          status="todo"
          title="BELUM"
          tasks={col.todo}
          active={dragOverCol === "todo"}
          {...common}
        >
          {/* Quick-add lives at the BOTTOM of BELUM only: a new card has
              plannedFor null, so it sorts last — it appears right above where
              you are typing. */}
          <div className="px-1 pb-1">
            <QuickAdd plannedFor={null} />
          </div>
        </Column>
        <Column
          status="doing"
          title="DIKERJAIN"
          tasks={col.doing}
          active={dragOverCol === "doing"}
          {...common}
        />
        <Column
          status="done"
          title="KELAR"
          tasks={col.done}
          active={dragOverCol === "done"}
          {...common}
        />
      </div>
    </div>
  );
}
