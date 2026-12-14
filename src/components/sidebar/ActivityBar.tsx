import { PanelLeft, GitBranch, Coffee, ListTodo, Sparkles } from "lucide-react";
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
  const kerjaanOpen = useActivityBarStore((s) => s.kerjaanOpen);
  const toggleKerjaan = useActivityBarStore((s) => s.toggleKerjaan);
  const chatOpen = useActivityBarStore((s) => s.chatOpen);
  const toggleChat = useActivityBarStore((s) => s.toggleChat);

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

      {/* Kerjaan is a toggle, not a view — separated by a rule so it reads as a
          different kind of control. Its active marker is an accent background,
          deliberately NOT the left `bg-primary` bar above: that bar means "this
          view owns the left panel", and a second one would lie about which
          view is showing. `aria-pressed` carries the semantics. */}
      <button
        type="button"
        onClick={toggleKerjaan}
        title="Kerjaan"
        aria-label="Kerjaan"
        aria-pressed={kerjaanOpen}
        className={cn(
          "mt-2 flex size-10 items-center justify-center rounded border-t border-border text-muted-foreground transition-colors hover:text-foreground",
          kerjaanOpen && "bg-accent text-foreground",
        )}
      >
        <ListTodo className="size-5" />
      </button>
      {/* AI chat: the same kind of overlay toggle as Kerjaan, same marker. */}
      <button
        type="button"
        onClick={toggleChat}
        title="AI Chat (Ctrl+Shift+A)"
        aria-label="AI Chat"
        aria-pressed={chatOpen}
        className={cn(
          "flex size-10 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground",
          chatOpen && "bg-accent text-foreground",
        )}
      >
        <Sparkles className="size-5" />
      </button>
    </nav>
  );
}
