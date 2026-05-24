import { useEffect, useRef, useState } from "react";
import { Plus, ChevronDown, Terminal as TerminalIcon } from "lucide-react";
import { useTerminalStore } from "@/stores/terminalStore";
import { listShells, getHomeDir, type ShellInfo } from "@/lib/tauri";
import { DEFAULT_TAB_CWD } from "@/lib/defaults";
import { useQuery } from "@tanstack/react-query";
import { TabItem } from "./TabItem";

export function Sidebar() {
  const tabs = useTerminalStore((s) => s.tabs);
  const activeUiId = useTerminalStore((s) => s.activeUiId);
  const setActiveTab = useTerminalStore((s) => s.setActiveTab);
  const removeTab = useTerminalStore((s) => s.removeTab);
  const addTab = useTerminalStore((s) => s.addTab);

  const { data: shells } = useQuery({
    queryKey: ["shells"],
    queryFn: listShells,
    staleTime: Infinity,
  });
  const { data: home } = useQuery({
    queryKey: ["home"],
    queryFn: getHomeDir,
    staleTime: Infinity,
  });

  const [shellMenuOpen, setShellMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!shellMenuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShellMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [shellMenuOpen]);

  const defaultCwd = DEFAULT_TAB_CWD ?? home?.path;

  const handleNewTab = (shell: ShellInfo) => {
    addTab(shell, defaultCwd);
    setShellMenuOpen(false);
  };

  return (
    <aside className="flex h-full w-60 flex-col border-r border-border bg-card/40 select-none">
      <div ref={menuRef} className="relative flex items-center gap-1 border-b border-border px-2 py-1.5">
        <button
          type="button"
          onClick={() => {
            if (!shells || shells.length === 0) return;
            if (shells[0]) addTab(shells[0], defaultCwd);
          }}
          className="flex flex-1 items-center gap-1.5 rounded px-2 py-1 text-xs font-mono text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <Plus className="size-3.5" />
          New tab
        </button>
        <button
          type="button"
          onClick={() => setShellMenuOpen((v) => !v)}
          className="rounded px-1 py-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          aria-label="Choose shell"
        >
          <ChevronDown className="size-3.5" />
        </button>

        {shellMenuOpen && shells && (
          <div className="absolute right-2 top-full z-10 mt-1 w-48 rounded-md border border-border bg-popover py-1 shadow-lg">
            {shells.map((s) => (
              <button
                key={s.program}
                type="button"
                onClick={() => handleNewTab(s)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-xs text-popover-foreground hover:bg-accent hover:text-accent-foreground"
              >
                <TerminalIcon className="size-3" />
                {s.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto p-1">
        {tabs.length === 0 ? (
          <p className="px-2 py-4 font-mono text-xs text-muted-foreground">
            No tabs. Click + to start.
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {tabs.map((tab) => (
              <li key={tab.uiId}>
                <TabItem
                  tab={tab}
                  active={activeUiId === tab.uiId}
                  onActivate={() => setActiveTab(tab.uiId)}
                  onClose={() => removeTab(tab.uiId)}
                />
              </li>
            ))}
          </ul>
        )}
      </nav>

      <footer className="border-t border-border px-2 py-1.5 font-mono text-[10px] text-muted-foreground/60">
        wmux v0.1.0 · M0+M1+M2+M5
      </footer>
    </aside>
  );
}
