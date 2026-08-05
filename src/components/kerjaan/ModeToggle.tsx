import { cn } from "@/lib/utils";
import { useTasksStore } from "@/stores/tasksStore";

const MODES = [
  { id: "list", label: "list" },
  { id: "kanban", label: "kanban" },
] as const;

/** Two tiny text buttons. Rendered in BOTH Kerjaan headers, hence its own file. */
export function ModeToggle() {
  const mode = useTasksStore((s) => s.kerjaanMode);
  const setMode = useTasksStore((s) => s.setKerjaanMode);

  return (
    <div className="flex items-center gap-0.5 rounded bg-accent/40 p-0.5">
      {MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          onClick={() => setMode(m.id)}
          aria-pressed={mode === m.id}
          title={m.id === "list" ? "Mode daftar" : "Mode papan status"}
          className={cn(
            "rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors",
            mode === m.id
              ? "bg-primary/15 text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}
