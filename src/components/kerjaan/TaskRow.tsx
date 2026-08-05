import { useEffect, useRef, useState } from "react";
import { Check, Play, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { labelTerjadwal, overdueLabel, statusOf, timeLabel, type Task } from "@/lib/kerjaan";
import { useTasksStore } from "@/stores/tasksStore";

interface TaskRowProps {
  task: Task;
  today: string;
}

export function TaskRow({ task, today }: TaskRowProps) {
  const projects = useTasksStore((s) => s.projects);
  const selectedTaskId = useTasksStore((s) => s.selectedTaskId);
  const selectTask = useTasksStore((s) => s.selectTask);
  const toggleDone = useTasksStore((s) => s.toggleDone);
  const renameTask = useTasksStore((s) => s.renameTask);
  const setPlanned = useTasksStore((s) => s.setPlanned);
  const setTaskProject = useTasksStore((s) => s.setTaskProject);
  const removeTask = useTasksStore((s) => s.removeTask);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.title);
  const before = useRef(task.title);
  // The date is drafted locally and only committed on blur — see the input below.
  const [dateDraft, setDateDraft] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pickerOpen) return;
    const onClick = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [pickerOpen]);

  const project = projects.find((p) => p.id === task.projectId) ?? null;
  const done = task.doneAt !== null;
  const overdue = !done && task.plannedFor !== null && task.plannedFor < today;

  // One source of truth for the trailing label: derived from task + today, not
  // passed down per section.
  const extra =
    task.doneAt !== null
      ? timeLabel(task.doneAt)
      : task.plannedFor === null || task.plannedFor === today
        ? null
        : overdue
          ? overdueLabel(task.plannedFor, today)
          : labelTerjadwal(task.plannedFor, today);

  return (
    // Clicking the row opens that task's project board. Every control inside the
    // row stops propagation, so ticking/rescheduling/deleting leaves the board
    // where it is.
    <li
      onClick={() => selectTask(task.id)}
      className={cn(
        "group flex items-center gap-2 rounded px-3 py-1 font-mono text-xs hover:bg-accent/40",
        task.id === selectedTaskId && "bg-primary/10",
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Batal kelar: ${task.title}` : `Tandai kelar: ${task.title}`}
        title={done ? "Batal kelar" : "Tandai kelar"}
        // stopPropagation is required: ticking a task must NOT move the board.
        onClick={(e) => {
          e.stopPropagation();
          toggleDone(task.id);
        }}
        className="flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border border-muted-foreground/50 text-primary transition-colors hover:border-primary"
      >
        {done && <Check className="size-3" />}
      </button>

      <div ref={pickerRef} className="relative shrink-0">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setPickerOpen((v) => !v);
          }}
          title={project ? `Project: ${project.name}` : "Pilih project"}
          aria-label={project ? `Project: ${project.name}` : "Pilih project"}
          className="block size-2 rounded-full"
          // Tailwind cannot do dynamic colour classes — inline style, same as
          // ThemePreview (SettingsDialog.tsx:512).
          style={{ background: project?.color ?? "#52525b" }}
        />
        {pickerOpen && (
          <div className="absolute top-4 left-0 z-10 flex w-40 flex-col rounded border border-border bg-popover p-1 shadow-xl">
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setTaskProject(task.id, p.id);
                  setPickerOpen(false);
                }}
                className="flex items-center gap-2 rounded px-2 py-1 text-left font-mono text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <span className="size-2 shrink-0 rounded-full" style={{ background: p.color }} />
                <span className="truncate">{p.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Status and date are independent: this task can sit in KELEWAT and still
          be in the DIKERJAIN column. The marker says so, in any section. */}
      {statusOf(task) === "doing" && (
        <Play role="img" aria-label="lagi dikerjain" className="size-2.5 shrink-0 text-primary/70" />
      )}

      {editing ? (
        <input
          autoFocus
          value={draft}
          onClick={(e) => e.stopPropagation()}
          // Commit per keystroke, NOT on blur: a focused element removed from the
          // DOM never fires blur, so closing Kerjaan (or a section reshuffle at
          // midnight) mid-edit would drop the typing silently. renameTask trims
          // and ignores empty, so an empty field just keeps the old title.
          onChange={(e) => {
            setDraft(e.currentTarget.value);
            renameTask(task.id, e.currentTarget.value);
          }}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            else if (e.key === "Escape") {
              renameTask(task.id, before.current);
              e.currentTarget.blur();
            }
          }}
          aria-label="Ganti judul task"
          className="h-5 flex-1 rounded border border-primary/50 bg-background px-1 font-mono text-xs text-foreground outline-none"
        />
      ) : (
        <span
          onDoubleClick={() => {
            before.current = task.title;
            setDraft(task.title);
            setEditing(true);
          }}
          title="Dobel-klik buat ganti judul"
          className={cn("flex-1 truncate", done && "text-muted-foreground line-through")}
        >
          {task.title}
        </span>
      )}

      {extra && (
        <span
          className={cn(
            "shrink-0 font-mono text-[10px]",
            overdue ? "text-destructive" : "text-muted-foreground/70",
          )}
        >
          {extra}
        </span>
      )}

      <input
        type="date"
        // Chromium fires change on every segment edit — the first digit of a year
        // already makes a valid date (0002-…). Committing that would move the row
        // to another section and unmount the focused input mid-typing, so the
        // value is drafted here and only committed on blur.
        value={dateDraft ?? task.plannedFor ?? ""}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDateDraft(e.currentTarget.value)}
        onBlur={(e) => {
          setDateDraft(null);
          setPlanned(task.id, e.currentTarget.value || null);
        }}
        title="Tanggal rencana"
        aria-label={`Tanggal rencana: ${task.title}`}
        className="w-[7.5rem] shrink-0 rounded bg-transparent px-1 font-mono text-[10px] text-muted-foreground opacity-0 outline-none group-hover:opacity-100 focus:opacity-100"
      />

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          removeTask(task.id);
        }}
        title="Hapus"
        aria-label={`Hapus ${task.title}`}
        className="ml-1 shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
      >
        <X className="size-3" />
      </button>
    </li>
  );
}
