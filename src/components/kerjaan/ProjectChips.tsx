import { useState } from "react";
import { Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PROJECT_COLORS, type Project } from "@/lib/kerjaan";
import { useTasksStore } from "@/stores/tasksStore";

const CHIP =
  "group flex shrink-0 items-center gap-1.5 rounded px-2 py-1 font-mono text-[10px] transition-colors";
const CHIP_ON = "bg-primary/15 text-foreground";
const CHIP_OFF = "text-muted-foreground hover:bg-accent/50 hover:text-foreground";

interface ProjectChipsProps {
  onAskDelete: (p: Project) => void;
}

export function ProjectChips({ onAskDelete }: ProjectChipsProps) {
  const projects = useTasksStore((s) => s.projects);
  const filterProjectId = useTasksStore((s) => s.filterProjectId);
  const setFilter = useTasksStore((s) => s.setFilter);
  const addProject = useTasksStore((s) => s.addProject);
  const renameProject = useTasksStore((s) => s.renameProject);
  const recolorProject = useTasksStore((s) => s.recolorProject);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [swatchId, setSwatchId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

  const submitAdd = () => {
    const name = newName.trim();
    // `!` is needed because of noUncheckedIndexedAccess; the modulo keeps it in range.
    if (name) addProject(name, PROJECT_COLORS[projects.length % PROJECT_COLORS.length]!);
    setNewName("");
    setAdding(false);
  };

  return (
    <>
      <div className="flex items-center gap-1 overflow-x-auto border-b border-border px-2 py-1.5">
        <button
          type="button"
          onClick={() => setFilter(null)}
          title="Tampilkan semua project"
          className={cn(CHIP, filterProjectId === null ? CHIP_ON : CHIP_OFF)}
        >
          semua
        </button>

        {projects.map((p) => (
          <div key={p.id} className={cn(CHIP, filterProjectId === p.id ? CHIP_ON : CHIP_OFF)}>
            <button
              type="button"
              onClick={() => setSwatchId((v) => (v === p.id ? null : p.id))}
              title="Ganti warna"
              aria-label={`Ganti warna project ${p.name}`}
              className="size-2 shrink-0 rounded-full"
              style={{ background: p.color }}
            />
            {renamingId === p.id ? (
              <input
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onBlur={() => setRenamingId(null)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    if (renameValue.trim()) renameProject(p.id, renameValue.trim());
                    setRenamingId(null);
                  } else if (e.key === "Escape") e.currentTarget.blur();
                }}
                aria-label={`Ganti nama project ${p.name}`}
                className="h-4 w-24 rounded border border-primary/50 bg-background px-1 font-mono text-[10px] text-foreground outline-none"
              />
            ) : (
              <button
                type="button"
                onClick={() => setFilter(p.id)}
                onDoubleClick={() => {
                  setRenamingId(p.id);
                  setRenameValue(p.name);
                }}
                title={`Saring: ${p.name} (dobel-klik buat ganti nama)`}
                className="max-w-40 truncate"
              >
                {p.name}
              </button>
            )}
            <button
              type="button"
              onClick={() => onAskDelete(p)}
              title="Hapus project"
              aria-label={`Hapus project ${p.name}`}
              className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
            >
              <X className="size-2.5" />
            </button>
          </div>
        ))}

        {adding ? (
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onBlur={() => {
              setNewName("");
              setAdding(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitAdd();
              else if (e.key === "Escape") e.currentTarget.blur();
            }}
            placeholder="Nama project…"
            aria-label="Nama project baru"
            className="h-6 w-32 shrink-0 rounded border border-primary/50 bg-background px-1.5 font-mono text-[10px] text-foreground outline-none placeholder:text-muted-foreground/50"
          />
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            title="Tambah project"
            aria-label="Tambah project"
            className="ml-auto shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Plus className="size-3" />
          </button>
        )}
      </div>

      {/* ponytail: the palette is a second row, not a popover anchored to the dot.
          The chip strip is overflow-x-auto, which also clips vertically, so an
          absolutely positioned swatch panel would be cut off. Ceiling: if it ever
          needs to float (many colours, long strip), portal it to document.body. */}
      {/* `projects.some` guard: the project can be deleted while its palette row
          is open, and the row would then recolour a project that no longer exists
          (silent no-op that reads as a broken button). */}
      {swatchId !== null && projects.some((p) => p.id === swatchId) && (
        <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
          <span className="font-mono text-[10px] text-muted-foreground/60">warna:</span>
          {PROJECT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => {
                recolorProject(swatchId, c);
                setSwatchId(null);
              }}
              title={c}
              aria-label={`Pakai warna ${c}`}
              className="size-4 shrink-0 rounded"
              style={{ background: c }}
            />
          ))}
          <button
            type="button"
            onClick={() => setSwatchId(null)}
            title="Tutup"
            className="ml-auto rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            tutup
          </button>
        </div>
      )}
    </>
  );
}
