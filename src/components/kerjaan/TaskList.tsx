import { useEffect, useRef, useState } from "react";
import { ChevronRight, ListTodo } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  addDays,
  buildReport,
  splitSections,
  type Project,
  type ReportRange,
  type Task,
} from "@/lib/kerjaan";
import { useTasksStore } from "@/stores/tasksStore";
import { TaskRow } from "./TaskRow";
import { ProjectChips } from "./ProjectChips";

const SECTION =
  "flex items-center gap-1.5 px-3 pt-3 pb-1 font-mono text-[10px] tracking-wider text-muted-foreground/60 uppercase";

/** One line per section: Enter adds, the input keeps focus so you can rattle off several. */
function QuickAdd({ plannedFor }: { plannedFor: string | null }) {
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

function Section({
  title,
  tasks,
  today,
  plannedFor,
}: {
  title: string;
  tasks: Task[];
  today: string;
  plannedFor: string | null;
}) {
  return (
    <>
      <div className={SECTION}>{title}</div>
      <ul>
        {tasks.map((t) => (
          <TaskRow key={t.id} task={t} today={today} />
        ))}
      </ul>
      <div className="px-1">
        <QuickAdd plannedFor={plannedFor} />
      </div>
    </>
  );
}

interface TaskListProps {
  today: string;
  onAskDelete: (p: Project) => void;
}

export function TaskList({ today, onAskDelete }: TaskListProps) {
  const tasks = useTasksStore((s) => s.tasks);
  const projects = useTasksStore((s) => s.projects);
  const filterProjectId = useTasksStore((s) => s.filterProjectId);
  const [copied, setCopied] = useState<ReportRange | null>(null);
  const [kelarOpen, setKelarOpen] = useState(true);
  const copiedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  const filtered = filterProjectId
    ? tasks.filter((t) => t.projectId === filterProjectId)
    : tasks;
  const sec = splitSections(filtered, today);

  // The report always covers ALL tasks & projects — it is the full summary, so
  // it deliberately ignores the project chip filter.
  const copy = (range: ReportRange) => {
    navigator.clipboard
      .writeText(buildReport(tasks, projects, today, range))
      .then(() => {
        setCopied(range);
        window.clearTimeout(copiedTimer.current);
        copiedTimer.current = window.setTimeout(() => setCopied(null), 1200);
      })
      .catch(console.error);
  };

  return (
    <div className="flex h-full flex-col border-r border-border bg-card/40 select-none">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <ListTodo className="size-3.5 shrink-0 text-primary/80" />
        <span className="font-mono text-xs font-semibold text-foreground">Kerjaan</span>
        <div className="ml-auto flex items-center gap-1">
          {(["today", "week"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => copy(r)}
              title="Salin laporan ke clipboard"
              aria-label={r === "today" ? "Salin laporan hari ini" : "Salin laporan minggu ini"}
              className="rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {copied === r ? "tersalin" : r === "today" ? "hari ini" : "minggu ini"}
            </button>
          ))}
        </div>
      </header>

      <ProjectChips onAskDelete={onAskDelete} />

      <div className="flex-1 overflow-y-auto pb-4">
        {projects.length === 0 ? (
          <div className="px-2 py-6 text-center font-mono text-[10px] text-muted-foreground/60">
            Belum ada project. Bikin dulu di atas.
          </div>
        ) : (
          <>
            <Section
              title={`KELEWAT (${sec.kelewat.length})`}
              tasks={sec.kelewat}
              today={today}
              plannedFor={today}
            />
            <Section title="HARI INI" tasks={sec.hariIni} today={today} plannedFor={today} />
            <Section
              title="TERJADWAL"
              tasks={sec.terjadwal}
              today={today}
              plannedFor={addDays(today, 1)}
            />
            <Section title="SUATU HARI" tasks={sec.suatuHari} today={today} plannedFor={null} />

            {sec.kelar.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setKelarOpen((v) => !v)}
                  aria-expanded={kelarOpen}
                  title={kelarOpen ? "Lipat" : "Buka"}
                  className={cn(SECTION, "w-full hover:text-muted-foreground")}
                >
                  <ChevronRight
                    className={cn("size-3 transition-transform", kelarOpen && "rotate-90")}
                  />
                  KELAR HARI INI ({sec.kelar.length})
                </button>
                {kelarOpen && (
                  <ul>
                    {sec.kelar.map((t) => (
                      <TaskRow key={t.id} task={t} today={today} />
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
