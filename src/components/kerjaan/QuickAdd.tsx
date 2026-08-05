import { useState } from "react";
import { useTasksStore } from "@/stores/tasksStore";

/** One line per section: Enter adds, the input keeps focus so you can rattle off several. */
export function QuickAdd({ plannedFor }: { plannedFor: string | null }) {
  const addTask = useTasksStore((s) => s.addTask);
  const pid = useTasksStore(
    (s) => s.filterProjectId ?? s.lastProjectId ?? s.projects[0]?.id ?? null,
  );
  const [value, setValue] = useState("");

  return (
    <input
      value={value}
      disabled={pid === null}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && pid !== null) {
          addTask(value, pid, plannedFor);
          setValue("");
        } else if (e.key === "Escape") {
          setValue("");
          e.currentTarget.blur();
        }
      }}
      placeholder={pid === null ? "Bikin project dulu" : "+ ketik di sini…"}
      aria-label="Tambah task"
      className="h-7 w-full rounded border border-transparent bg-transparent px-2 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-primary/50 focus:bg-background"
    />
  );
}
