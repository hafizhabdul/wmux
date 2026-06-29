import { PanelLeft, GitBranch, Coffee } from "lucide-react";
import { useActivityBarStore, type ActivityView } from "@/stores/activityBarStore";
import { cn } from "@/lib/utils";

const ITEMS: { view: ActivityView; icon: typeof PanelLeft; label: string }[] = [
  { view: "tabs", icon: PanelLeft, label: "Tabs" },
  { view: "scm", icon: GitBranch, label: "Source Control" },
  { view: "lounge", icon: Coffee, label: "Lounge" },
];

export function ActivityBar() {
  const activeView = useActivityBarStore((s) => s.activeView);
  const setView = useActivityBarStore((s) => s.setView);

  return (
    <nav className="flex h-full w-12 shrink-0 flex-col items-center gap-1 border-r border-border bg-card/60 py-2">
      {ITEMS.map(({ view, icon: Icon, label }) => {
        const active = activeView === view;
        return (
          <button
            key={view}
            type="button"
            onClick={() => setView(view)}
            title={label}
            aria-label={label}
            aria-pressed={active}
            className={cn(
              "relative flex size-10 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground",
              active && "text-foreground",
            )}
          >
            {active && (
              <span className="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-r bg-primary" />
            )}
            <Icon className="size-5" />
          </button>
        );
      })}
    </nav>
  );
}
