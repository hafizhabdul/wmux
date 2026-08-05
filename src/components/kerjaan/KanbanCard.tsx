import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  badgeLabel,
  isStale,
  sinceLabel,
  statusOf,
  type Task,
  type TaskStatus,
} from "@/lib/kerjaan";
import { useTasksStore } from "@/stores/tasksStore";

interface KanbanCardProps {
  task: Task;
  today: string;
  now: number; // handed down from Kanban: one Date.now() per render
  focus: "fwd" | "back" | null; // keyboard focus restoration after a column move
  onMove: (dir: "fwd" | "back") => void;
  onDragEnd: () => void;
}

export function KanbanCard({ task, today, now, focus, onMove, onDragEnd }: KanbanCardProps) {
  const projects = useTasksStore((s) => s.projects);
  const selectedTaskId = useTasksStore((s) => s.selectedTaskId);
  const selectTask = useTasksStore((s) => s.selectTask);
  const setStatus = useTasksStore((s) => s.setStatus);
  const ref = useRef<HTMLLIElement>(null);

  const project = projects.find((p) => p.id === task.projectId) ?? null;
  const status = statusOf(task);
  // The ONE read of startedAt in this file. Never `task.startedAt !== null`:
  // v0.5.0 tasks arrive with `undefined`, and `undefined !== null` is TRUE.
  // `|| null` normalises it AND still narrows to `number` for tsc below.
  const started = task.startedAt || null;
  const overdue = status !== "done" && task.plannedFor !== null && task.plannedFor < today;
  // KELAR uses the SAME badge as every other column — there is no doneBadge.
  const badge = badgeLabel(task.plannedFor, today);
  const stale = started !== null && isStale(started, now);

  // Moving a card unmounts this <li> from one column's <ul> and mounts a NEW one
  // in another — React cannot move a node between parents, so the focused button
  // is destroyed and activeElement falls back to <body>. Without this the arrow
  // buttons work exactly ONCE per Tab run, and they are the only mouse-free path.
  // The effect runs on MOUNT, so pressing the same direction twice still works
  // even though the `focus` prop value did not change.
  // NEVER fall back to the first button when the target column has no button for
  // this direction: KELAR only has `back` and BELUM only has `fwd`, so a card
  // reaching either end would land focus on the OPPOSITE arrow. Enter fires on
  // keydown and keydown auto-repeats, so a held Enter would ping-pong the card
  // and silently drop doneAt/startedAt on every bounce — the same invariant the
  // same-column drop guard protects (Kanban.tsx:125-127). Focus the card itself
  // instead: Tab keeps going from here and Enter on an <li> does nothing.
  useEffect(() => {
    if (!focus) return;
    const li = ref.current;
    const btn = li?.querySelector<HTMLButtonElement>(`button[data-dir="${focus}"]`);
    (btn ?? li)?.focus();
  }, [focus]);

  const move = (next: TaskStatus, dir: "fwd" | "back") => {
    setStatus(task.id, next);
    onMove(dir); // parent remembers which button to re-focus after the remount
  };

  // All four arrows have the same shape; only direction, target and label differ.
  const arrow = (dir: "fwd" | "back", next: TaskStatus, label: string) => (
    <button
      type="button"
      // data-dir is load-bearing: the effect above looks this exact button up
      // again after the card has been remounted into another column.
      data-dir={dir}
      onClick={(e) => {
        // Required: pressing an arrow must NOT also select the task.
        e.stopPropagation();
        move(next, dir);
      }}
      title={label}
      aria-label={label}
      className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      {dir === "back" ? <ChevronLeft className="size-3" /> : <ChevronRight className="size-3" />}
    </button>
  );

  // ponytail: the arrow buttons sit INSIDE the draggable element, so a shaky
  // click can start a drag instead of clicking. Accepted: dropping on the same
  // column is a no-op thanks to the same-column guard in Kanban.tsx. Ceiling: if
  // it happens often, move `draggable` onto a separate handle on the card's left.
  return (
    <li
      ref={ref}
      // Not tab-reachable, only programmatically focusable — the landing spot for
      // the effect above when the destination column has no same-direction arrow.
      tabIndex={-1}
      draggable
      // Dragging is not selecting.
      onDragStart={(e) => {
        e.stopPropagation();
        // setData is MANDATORY: some webviews cancel a drag that carries no
        // payload, and the column's onDrop reads back this exact type.
        e.dataTransfer.setData("text/plain", task.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragEnd={onDragEnd}
      onClick={() => selectTask(task.id)}
      className={cn(
        "group flex cursor-grab items-center gap-2 rounded border border-border/60 bg-background/40 px-2 py-1.5 font-mono text-xs active:cursor-grabbing hover:bg-accent/40",
        task.id === selectedTaskId && "bg-primary/10",
      )}
    >
      <span
        className="size-2 shrink-0 rounded-full"
        // Read-only here — the kanban has no project picker. Tailwind cannot do
        // dynamic colour classes, so inline style, same as TaskRow.tsx:92-95.
        style={{ background: project?.color ?? "#52525b" }}
      />

      <span
        className={cn("flex-1 truncate", status === "done" && "text-muted-foreground line-through")}
      >
        {task.title}
      </span>

      <span
        className={cn(
          "shrink-0 font-mono text-[10px]",
          overdue ? "text-destructive" : "text-muted-foreground/70",
        )}
      >
        {badge}
      </span>

      {/* Age is a DIKERJAIN-only column label. `started`, never task.startedAt. */}
      {status === "doing" && started !== null && (
        <span
          className={cn(
            "shrink-0 font-mono text-[10px]",
            stale ? "text-destructive" : "text-muted-foreground/50",
          )}
        >
          {sinceLabel(started, now)}
        </span>
      )}

      {/* Back first, then forward. One press = ONE column; jumping two columns
          (KELAR -> BELUM) is done by dragging. */}
      {status === "doing" && arrow("back", "todo", `Balikin ke belum: ${task.title}`)}
      {status === "done" && arrow("back", "doing", `Kerjain lagi: ${task.title}`)}
      {status === "todo" && arrow("fwd", "doing", `Mulai kerjain: ${task.title}`)}
      {status === "doing" && arrow("fwd", "done", `Tandai kelar: ${task.title}`)}
    </li>
  );
}
