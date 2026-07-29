import { useEffect, useRef, useState } from "react";
import {
  Plus,
  ChevronDown,
  Terminal as TerminalIcon,
  FolderTree,
  Edit3,
  Trash2,
  Server,
} from "lucide-react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { useTerminalStore } from "@/stores/terminalStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { listShells, getHomeDir, type ShellInfo } from "@/lib/tauri";
import { FALLBACK_CWD } from "@/lib/defaults";
import { useQuery } from "@tanstack/react-query";
import { TabItem } from "./TabItem";
import { cn } from "@/lib/utils";
import { collectLeafUiIds, countLeaves } from "@/lib/paneTree";
import { CostWidgetCompact, PlanUsageCompact } from "@/components/cost/CostWidget";

export function Sidebar() {
  const workspaces = useTerminalStore((s) => s.workspaces);
  const activeWorkspaceId = useTerminalStore((s) => s.activeWorkspaceId);
  const switchWorkspace = useTerminalStore((s) => s.switchWorkspace);
  const addWorkspace = useTerminalStore((s) => s.addWorkspace);
  const removeWorkspace = useTerminalStore((s) => s.removeWorkspace);
  const renameWorkspace = useTerminalStore((s) => s.renameWorkspace);
  const moveGroupToWorkspace = useTerminalStore((s) => s.moveGroupToWorkspace);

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
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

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

  const userCwd = useSettingsStore((s) => s.defaultCwd);
  const defaultCwd = userCwd ?? FALLBACK_CWD ?? home?.path ?? undefined;

  const handleNewTab = (shell: ShellInfo) => {
    addTab(shell, defaultCwd);
    setShellMenuOpen(false);
  };

  const startRename = (id: string, current: string) => {
    setRenamingId(id);
    setRenameValue(current);
  };
  const submitRename = () => {
    if (renamingId && renameValue.trim()) {
      renameWorkspace(renamingId, renameValue.trim());
    }
    setRenamingId(null);
    setRenameValue("");
  };

  const tabGroups = useTerminalStore((s) => s.tabGroups);
  const wsGroups = tabGroups.filter(
    (g) => g.workspaceId === activeWorkspaceId,
  );

  return (
    <aside className="flex h-full w-60 flex-col border-r border-border bg-card/40 select-none">
      {/* Workspaces section */}
      <div className="border-b border-border">
        <div className="flex items-center gap-1.5 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
          <FolderTree className="size-3" />
          Workspaces
        </div>
        <ul className="px-1 pb-1">
          {workspaces.map((ws) => (
            <li key={ws.id}>
              <ContextMenu.Root>
                <ContextMenu.Trigger asChild>
                  <div
                    role="button"
                    tabIndex={0}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded px-2 py-1 font-mono text-xs transition-colors",
                      ws.id === activeWorkspaceId
                        ? "bg-primary/15 text-foreground"
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                    )}
                    onClick={() => switchWorkspace(ws.id)}
                    onDoubleClick={() => startRename(ws.id, ws.name)}
                  >
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        ws.id === activeWorkspaceId
                          ? "bg-primary"
                          : "bg-muted-foreground/40",
                      )}
                    />
                    {renamingId === ws.id ? (
                      <input
                        type="text"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={submitRename}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") submitRename();
                          else if (e.key === "Escape") {
                            setRenamingId(null);
                            setRenameValue("");
                          }
                        }}
                        autoFocus
                        className="flex-1 bg-transparent outline-none ring-1 ring-primary/50 rounded px-1 -my-0.5"
                        onClick={(e) => e.stopPropagation()}
                      />
                    ) : (
                      <span className="flex-1 truncate">{ws.name}</span>
                    )}
                  </div>
                </ContextMenu.Trigger>
                <ContextMenu.Portal>
                  <ContextMenu.Content
                    className="z-50 min-w-[160px] overflow-hidden rounded-md border border-border bg-popover p-1 font-mono text-xs text-popover-foreground shadow-xl"
                    collisionPadding={8}
                  >
                    <ContextMenu.Item
                      onSelect={() => startRename(ws.id, ws.name)}
                      className="flex cursor-pointer select-none items-center gap-2 rounded px-2 py-1.5 outline-none text-popover-foreground data-[highlighted]:bg-accent"
                    >
                      <Edit3 className="size-3.5 text-muted-foreground" />
                      <span>Rename</span>
                    </ContextMenu.Item>
                    {workspaces.length > 1 && (
                      <ContextMenu.Item
                        onSelect={() => removeWorkspace(ws.id)}
                        className="flex cursor-pointer select-none items-center gap-2 rounded px-2 py-1.5 outline-none text-destructive data-[highlighted]:bg-destructive/15"
                      >
                        <Trash2 className="size-3.5" />
                        <span>Delete workspace</span>
                      </ContextMenu.Item>
                    )}
                  </ContextMenu.Content>
                </ContextMenu.Portal>
              </ContextMenu.Root>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => addWorkspace()}
          className="flex w-full items-center gap-1.5 border-t border-border/50 px-3 py-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
        >
          <Plus className="size-3" />
          New workspace
        </button>
      </div>

      {/* Tabs section */}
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
          <div className="absolute right-2 top-full z-10 mt-1 w-52 rounded-md border border-border bg-popover py-1 shadow-lg">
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
            <div className="my-1 h-px bg-border" />
            <button
              type="button"
              onClick={() => {
                setShellMenuOpen(false);
                window.dispatchEvent(new CustomEvent("wmux:open-ssh"));
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-xs text-popover-foreground hover:bg-accent hover:text-accent-foreground"
            >
              <Server className="size-3 text-primary/80" />
              SSH remote...
            </button>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto p-1">
        {wsGroups.length === 0 ? (
          <p className="px-2 py-4 font-mono text-xs text-muted-foreground">
            No tabs in this workspace.
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {wsGroups.map((group) => {
              const leafUiIds = collectLeafUiIds(group.root);
              const paneCount = countLeaves(group.root);
              const firstLeafId = leafUiIds[0];
              const firstLeaf = firstLeafId
                ? tabs.find((t) => t.uiId === firstLeafId)
                : undefined;
              if (!firstLeaf) return null;
              const isActive =
                !!activeUiId && leafUiIds.includes(activeUiId);
              return (
                <li key={group.id}>
                  <ContextMenu.Root>
                    <ContextMenu.Trigger asChild>
                      <div>
                        <TabItem
                          tab={firstLeaf}
                          active={isActive}
                          paneCount={paneCount}
                          onActivate={() => setActiveTab(firstLeaf.uiId)}
                          onClose={() => {
                            // Close all panes in this group
                            for (const id of leafUiIds) removeTab(id);
                          }}
                        />
                      </div>
                    </ContextMenu.Trigger>
                    <ContextMenu.Portal>
                      <ContextMenu.Content
                        className="z-50 min-w-[180px] overflow-hidden rounded-md border border-border bg-popover p-1 font-mono text-xs text-popover-foreground shadow-xl"
                        collisionPadding={8}
                      >
                        <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-muted-foreground/60">
                          Move to workspace
                        </div>
                        {workspaces
                          .filter((w) => w.id !== group.workspaceId)
                          .map((w) => (
                            <ContextMenu.Item
                              key={w.id}
                              onSelect={() =>
                                moveGroupToWorkspace(group.id, w.id)
                              }
                              className="flex cursor-pointer select-none items-center gap-2 rounded px-2 py-1.5 outline-none text-popover-foreground data-[highlighted]:bg-accent"
                            >
                              <FolderTree className="size-3.5 text-muted-foreground" />
                              <span className="truncate">{w.name}</span>
                            </ContextMenu.Item>
                          ))}
                        {workspaces.length <= 1 && (
                          <div className="px-2 py-1.5 text-muted-foreground/50">
                            Only one workspace
                          </div>
                        )}
                        <ContextMenu.Separator className="my-1 h-px bg-border" />
                        <ContextMenu.Item
                          onSelect={() => {
                            for (const id of leafUiIds) removeTab(id);
                          }}
                          className="flex cursor-pointer select-none items-center gap-2 rounded px-2 py-1.5 outline-none text-destructive data-[highlighted]:bg-destructive/15"
                        >
                          <Trash2 className="size-3.5" />
                          <span>Close tab</span>
                        </ContextMenu.Item>
                      </ContextMenu.Content>
                    </ContextMenu.Portal>
                  </ContextMenu.Root>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      <div className="border-t border-border">
        <CostWidgetCompact
          onClick={() => {
            window.dispatchEvent(new CustomEvent("wmux:open-cost"));
          }}
        />
        <PlanUsageCompact />
      </div>
      <footer className="border-t border-border px-2 py-1.5 font-mono text-[10px] text-muted-foreground/60">
        wmux v0.5.0 · {workspaces.length} workspace
        {workspaces.length === 1 ? "" : "s"}
      </footer>
    </aside>
  );
}
