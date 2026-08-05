import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  statusFields,
  type Project,
  type Task,
  type TaskStatus,
} from "@/lib/kerjaan";

// Re-export so components import task types from one place.
export type { Project, Task, TaskStatus } from "@/lib/kerjaan";

const rid = () => Math.random().toString(36).slice(2);

interface TasksStore {
  projects: Project[];
  tasks: Task[]; // array order = creation order (no createdAt)
  filterProjectId: string | null; // null = chip "semua"
  lastProjectId: string | null; // used by quick-add when the filter is "semua"
  selectedTaskId: string | null; // the board follows this
  lastBoardProjectId: string | null; // last board opened (fallback)
  reminderSentOn: string | null; // 'YYYY-MM-DD' of the last morning reminder
  kerjaanMode: "list" | "kanban"; // remembered across restarts

  addProject(name: string, color: string): void;
  renameProject(id: string, name: string): void;
  recolorProject(id: string, color: string): void;
  /** Drops the project's tasks too. The board file is deleted in the component. */
  removeProject(id: string): void;

  addTask(title: string, projectId: string, plannedFor: string | null): void;
  renameTask(id: string, title: string): void;
  setPlanned(id: string, plannedFor: string | null): void;
  setTaskProject(id: string, projectId: string): void;
  toggleDone(id: string): void;
  /** The ONE write gate for status. Checkbox, drag, and the arrow buttons all go through here. */
  setStatus(id: string, next: TaskStatus): void;
  removeTask(id: string): void;

  setFilter(id: string | null): void;
  selectTask(id: string): void;
  markReminderSent(day: string): void;
  setKerjaanMode(m: "list" | "kanban"): void;
}

// ponytail: one flat store + default `persist` (localStorage, whole JSON rewritten
// on every change). For a few hundred tasks that is < 100 KB and unnoticeable.
// Ceiling: localStorage quota ~5 MB per origin. If tasks reach ~10k rows OR another
// process needs to read them (a report from the CLI), move to %APPDATA%\wmux\tasks.json
// via a Rust command in the persistence.rs:113-138 shape — the data shape stays the
// same, only the `persist` adapter changes.
export const useTasksStore = create<TasksStore>()(
  persist(
    (set, get) => ({
      projects: [],
      tasks: [],
      filterProjectId: null,
      lastProjectId: null,
      selectedTaskId: null,
      lastBoardProjectId: null,
      reminderSentOn: null,
      // ponytail: kerjaanMode rides `persist` with no version/migrate. Safe: a
      // top-level key missing from the old localStorage object overwrites
      // nothing, so the initializer wins. The opposite of `tasks` — that key
      // EXISTS and holds an array, so it overwrites wholesale, all the way in
      // (which is why startedAt can be undefined at runtime). Ceiling: the day
      // a field INSIDE tasks needs a non-null default, add real version+migrate.
      kerjaanMode: "list",

      addProject: (name, color) =>
        set((s) => {
          const project: Project = { id: rid(), name, color };
          return {
            projects: [...s.projects, project],
            lastProjectId:
              s.projects.length === 0 ? project.id : s.lastProjectId,
          };
        }),

      renameProject: (id, name) =>
        set((s) => ({
          projects: s.projects.map((p) => (p.id === id ? { ...p, name } : p)),
        })),

      recolorProject: (id, color) =>
        set((s) => ({
          projects: s.projects.map((p) => (p.id === id ? { ...p, color } : p)),
        })),

      removeProject: (id) =>
        set((s) => {
          const tasks = s.tasks.filter((t) => t.projectId !== id);
          return {
            projects: s.projects.filter((p) => p.id !== id),
            tasks,
            filterProjectId:
              s.filterProjectId === id ? null : s.filterProjectId,
            lastProjectId: s.lastProjectId === id ? null : s.lastProjectId,
            lastBoardProjectId:
              s.lastBoardProjectId === id ? null : s.lastBoardProjectId,
            // The selected task may have been one of the deleted ones.
            selectedTaskId: tasks.some((t) => t.id === s.selectedTaskId)
              ? s.selectedTaskId
              : null,
          };
        }),

      addTask: (title, projectId, plannedFor) =>
        set((s) => {
          const clean = title.trim();
          if (!clean) return {};
          const task: Task = {
            id: rid(),
            title: clean,
            projectId,
            plannedFor,
            doneAt: null,
            startedAt: null,
          };
          return { tasks: [...s.tasks, task], lastProjectId: projectId };
        }),

      renameTask: (id, title) =>
        set((s) => {
          const clean = title.trim();
          if (!clean) return {};
          return {
            tasks: s.tasks.map((t) =>
              t.id === id ? { ...t, title: clean } : t,
            ),
          };
        }),

      setPlanned: (id, plannedFor) =>
        set((s) => ({
          tasks: s.tasks.map((t) => (t.id === id ? { ...t, plannedFor } : t)),
        })),

      setTaskProject: (id, projectId) =>
        set((s) => ({
          tasks: s.tasks.map((t) => (t.id === id ? { ...t, projectId } : t)),
        })),

      // The single write gate for status. Every path — the list checkbox, a card
      // drag, the arrow buttons — goes through here, so no second path can drift
      // out of sync. The transition arithmetic itself lives in the pure module so
      // `bun test` can lock the invariants down (kerjaan.ts statusFields).
      setStatus: (id, next) =>
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === id ? { ...t, ...statusFields(t, next, Date.now()) } : t,
          ),
        })),

      // Thin wrapper, on purpose: a checkbox has two states, so un-ticking can
      // only mean one thing and "todo" is the honest one. It DOES drop startedAt
      // — want to keep working on it? drag the card, or press the arrow button.
      toggleDone: (id) => {
        const t = get().tasks.find((x) => x.id === id);
        if (t) get().setStatus(id, t.doneAt ? "todo" : "done");
      },

      removeTask: (id) =>
        set((s) => ({
          tasks: s.tasks.filter((t) => t.id !== id),
          // Keep lastBoardProjectId so the board does not jump away.
          selectedTaskId: s.selectedTaskId === id ? null : s.selectedTaskId,
        })),

      // Picking a project chip also moves the board there — without this a project
      // with no tasks yet could never have its board opened.
      setFilter: (id) =>
        set((s) => ({
          filterProjectId: id,
          lastBoardProjectId: id ?? s.lastBoardProjectId,
          selectedTaskId: id === null ? s.selectedTaskId : null,
        })),

      selectTask: (id) =>
        set((s) => ({
          selectedTaskId: id,
          lastBoardProjectId:
            s.tasks.find((t) => t.id === id)?.projectId ?? s.lastBoardProjectId,
        })),

      markReminderSent: (day) => set({ reminderSentOn: day }),

      // ONE field, one line. It must NOT touch selectedTaskId / lastBoardProjectId /
      // filterProjectId: switching to kanban unmounts <KerjaanBoard>, and its
      // cleanup flush closes over the projectId of the LAST render. Change the
      // board's project in the same commit as the unmount and the flush writes
      // project A's drawing into project B's file (KerjaanBoard.tsx:121-123).
      setKerjaanMode: (m) => set({ kerjaanMode: m }),
    }),
    { name: "wmux-tasks" },
  ),
);
