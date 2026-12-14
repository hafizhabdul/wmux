import { useEffect, useState } from "react";
import { Command } from "cmdk";
import {
  Plus,
  X,
  ArrowRight,
  ArrowLeft,
  RotateCw,
  Terminal as TerminalIcon,
  Globe,
  FolderOpen,
  Columns2,
  Hash,
  Settings as SettingsIcon,
  DollarSign,
  Server,
  Keyboard,
  Camera,
  Coffee,
  ListTodo,
  Sparkles,
} from "lucide-react";
import { useTerminalStore } from "@/stores/terminalStore";
import { useBrowserStore } from "@/stores/browserStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useActivityBarStore } from "@/stores/activityBarStore";
import { useQuery } from "@tanstack/react-query";
import { listShells, openDataDir } from "@/lib/tauri";
import { FALLBACK_CWD } from "@/lib/defaults";
import { openPath } from "@tauri-apps/plugin-opener";
import { useOverlay } from "@/hooks/useOverlay";

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  useOverlay(open);

  const tabs = useTerminalStore((s) => s.tabs);
  const activeUiId = useTerminalStore((s) => s.activeUiId);
  const addTab = useTerminalStore((s) => s.addTab);
  const removeTab = useTerminalStore((s) => s.removeTab);
  const setActiveTab = useTerminalStore((s) => s.setActiveTab);
  const splitTab = useTerminalStore((s) => s.splitTab);

  const activeTab = tabs.find((t) => t.uiId === activeUiId);

  const { data: shells } = useQuery({
    queryKey: ["shells"],
    queryFn: listShells,
    staleTime: Infinity,
  });

  const browserVisible = useBrowserStore((s) => s.visible);
  const toggleBrowser = useBrowserStore((s) => s.toggle);
  const openBrowser = useBrowserStore((s) => s.open);

  // Ctrl+K / Cmd+K to toggle
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "Escape" && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Reset search when closing
  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);

  const runAndClose = (fn: () => void) => {
    fn();
    setOpen(false);
  };

  const activeIdx = tabs.findIndex((t) => t.uiId === activeUiId);

  const switchNext = () => {
    if (tabs.length < 2) return;
    const next = tabs[(activeIdx + 1) % tabs.length];
    if (next) setActiveTab(next.uiId);
  };
  const switchPrev = () => {
    if (tabs.length < 2) return;
    const prev = tabs[(activeIdx - 1 + tabs.length) % tabs.length];
    if (prev) setActiveTab(prev.uiId);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 backdrop-blur-sm pt-[15vh]"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <Command
        loop
        className="w-full max-w-lg overflow-hidden rounded-lg border border-border bg-popover shadow-2xl"
      >
        <div className="border-b border-border px-3">
          <Command.Input
            value={search}
            onValueChange={setSearch}
            placeholder="Search commands..."
            autoFocus
            className="h-11 w-full bg-transparent font-mono text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
        <Command.List className="max-h-80 overflow-y-auto p-1">
          <Command.Empty className="px-3 py-6 text-center font-mono text-xs text-muted-foreground">
            No commands match
          </Command.Empty>

          <Command.Group
            heading="Tabs"
            className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5"
          >
            {shells?.map((shell) => (
              <PaletteItem
                key={`new-${shell.program}`}
                value={`new tab ${shell.name}`}
                icon={<Plus className="size-3.5" />}
                hint={shell.name}
                label="New tab"
                onSelect={() =>
                  runAndClose(() => {
                    const userCwd = useSettingsStore.getState().defaultCwd;
                    addTab(shell, userCwd ?? FALLBACK_CWD ?? undefined);
                  })
                }
              />
            ))}
            <PaletteItem
              value="new ssh remote connection"
              icon={<Server className="size-3.5" />}
              label="New SSH connection..."
              onSelect={() =>
                runAndClose(() => {
                  window.dispatchEvent(new CustomEvent("wmux:open-ssh"));
                })
              }
            />
            {activeUiId && (
              <PaletteItem
                value="close active tab"
                icon={<X className="size-3.5" />}
                label="Close active tab"
                onSelect={() => runAndClose(() => removeTab(activeUiId))}
              />
            )}
            {activeUiId && activeTab && (
              <>
                <PaletteItem
                  value="split right pane"
                  icon={<Columns2 className="size-3.5" />}
                  label="Split right (active pane)"
                  shortcut="Ctrl+D"
                  onSelect={() =>
                    runAndClose(() => splitTab(activeUiId, "horizontal"))
                  }
                />
                <PaletteItem
                  value="split down pane"
                  icon={<Columns2 className="size-3.5 rotate-90" />}
                  label="Split down (active pane)"
                  shortcut="Ctrl+Shift+D"
                  onSelect={() =>
                    runAndClose(() => splitTab(activeUiId, "vertical"))
                  }
                />
              </>
            )}
            {activeUiId && (
              <PaletteItem
                value="screenshot active pane image clipboard png"
                icon={<Camera className="size-3.5" />}
                label="Screenshot pane → clipboard"
                shortcut="Ctrl+Shift+S"
                onSelect={() =>
                  runAndClose(() => {
                    window.dispatchEvent(
                      new CustomEvent("wmux:screenshot-pane"),
                    );
                  })
                }
              />
            )}
            {tabs.length > 1 && (
              <>
                <PaletteItem
                  value="next tab"
                  icon={<ArrowRight className="size-3.5" />}
                  label="Switch to next tab"
                  shortcut="Ctrl+Tab"
                  onSelect={() => runAndClose(switchNext)}
                />
                <PaletteItem
                  value="prev tab"
                  icon={<ArrowLeft className="size-3.5" />}
                  label="Switch to previous tab"
                  shortcut="Ctrl+Shift+Tab"
                  onSelect={() => runAndClose(switchPrev)}
                />
              </>
            )}
          </Command.Group>

          {tabs.length > 0 && (
            <Command.Group
              heading="Switch to tab"
              className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5"
            >
              {tabs.map((tab, i) => (
                <PaletteItem
                  key={`switch-${tab.uiId}`}
                  value={`switch ${tab.title} ${tab.cwd ?? ""}`}
                  icon={<TerminalIcon className="size-3.5" />}
                  label={`${i + 1}. ${tab.title}`}
                  hint={tab.cwd}
                  active={tab.uiId === activeUiId}
                  onSelect={() => runAndClose(() => setActiveTab(tab.uiId))}
                />
              ))}
            </Command.Group>
          )}

          <Command.Group
            heading="Browser"
            className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5"
          >
            <PaletteItem
              value="toggle browser pane"
              icon={<Globe className="size-3.5" />}
              label={browserVisible ? "Close browser pane" : "Open browser pane"}
              onSelect={() => runAndClose(toggleBrowser)}
            />
            <PaletteItem
              value="open localhost:3000"
              icon={<Globe className="size-3.5" />}
              label="Open localhost:3000"
              onSelect={() =>
                runAndClose(() => openBrowser("http://localhost:3000"))
              }
            />
            <PaletteItem
              value="open localhost:5173"
              icon={<Globe className="size-3.5" />}
              label="Open localhost:5173 (Vite default)"
              onSelect={() =>
                runAndClose(() => openBrowser("http://localhost:5173"))
              }
            />
            <PaletteItem
              value="open lounge break relax social media youtube"
              icon={<Coffee className="size-3.5" />}
              label="Open Lounge (break)"
              onSelect={() =>
                runAndClose(() => {
                  useActivityBarStore.getState().setView("lounge");
                })
              }
            />
            <PaletteItem
              value="kerjaan task kantor todo papan board coret excalidraw"
              icon={<ListTodo className="size-3.5" />}
              label="Buka Kerjaan (task kantor)"
              shortcut="Ctrl+Shift+T"
              onSelect={() =>
                runAndClose(() => {
                  useActivityBarStore.getState().setKerjaan(true);
                })
              }
            />
            <PaletteItem
              value="ai chat llm openrouter openai groq deepseek ollama lm studio model gpt ask"
              icon={<Sparkles className="size-3.5" />}
              label="Open AI Chat"
              shortcut="Ctrl+Shift+A"
              onSelect={() =>
                runAndClose(() => {
                  useActivityBarStore.getState().setChat(true);
                })
              }
            />
          </Command.Group>

          <Command.Group
            heading="Mailbox"
            className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5"
          >
            <PaletteItem
              value="open mailbox"
              icon={<Hash className="size-3.5" />}
              label="Open Mailbox"
              shortcut="Ctrl+Shift+M"
              onSelect={() =>
                runAndClose(() => {
                  window.dispatchEvent(new CustomEvent("wmux:open-mailbox"));
                })
              }
            />
            <PaletteItem
              value="show cost agent usage today"
              icon={<DollarSign className="size-3.5" />}
              label="Show agent usage / cost"
              onSelect={() =>
                runAndClose(() => {
                  window.dispatchEvent(new CustomEvent("wmux:open-cost"));
                })
              }
            />
            <PaletteItem
              value="open settings preferences"
              icon={<SettingsIcon className="size-3.5" />}
              label="Open Settings"
              shortcut="Ctrl+,"
              onSelect={() =>
                runAndClose(() => {
                  window.dispatchEvent(new CustomEvent("wmux:open-settings"));
                })
              }
            />
            <PaletteItem
              value="show keyboard shortcuts help"
              icon={<Keyboard className="size-3.5" />}
              label="Show keyboard shortcuts"
              shortcut="Ctrl+?"
              onSelect={() =>
                runAndClose(() => {
                  window.dispatchEvent(new CustomEvent("wmux:open-help"));
                })
              }
            />
          </Command.Group>

          <Command.Group
            heading="App"
            className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5"
          >
            <PaletteItem
              value="reload window"
              icon={<RotateCw className="size-3.5" />}
              label="Reload window"
              onSelect={() => runAndClose(() => window.location.reload())}
            />
            <PaletteItem
              value="open data dir folder"
              icon={<FolderOpen className="size-3.5" />}
              label="Open wmux data folder"
              onSelect={() =>
                runAndClose(() => {
                  openDataDir()
                    .then((path) => openPath(path))
                    .catch(console.error);
                })
              }
            />
          </Command.Group>
        </Command.List>
        <div className="border-t border-border px-3 py-1.5 font-mono text-[10px] text-muted-foreground/60 flex items-center justify-between">
          <span>↑↓ navigate · ↵ select · esc close</span>
          <span>wmux</span>
        </div>
      </Command>
    </div>
  );
}

interface PaletteItemProps {
  value: string;
  icon: React.ReactNode;
  label: string;
  hint?: string | undefined;
  shortcut?: string | undefined;
  active?: boolean | undefined;
  onSelect: () => void;
}

function PaletteItem({
  value,
  icon,
  label,
  hint,
  shortcut,
  active,
  onSelect,
}: PaletteItemProps) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 font-mono text-xs text-popover-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
    >
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {active && (
        <span className="font-mono text-[10px] text-primary">● active</span>
      )}
      {hint && (
        <span className="font-mono text-[10px] text-muted-foreground/70 truncate max-w-[200px]">
          {hint}
        </span>
      )}
      {shortcut && (
        <kbd className="rounded border border-border bg-secondary/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          {shortcut}
        </kbd>
      )}
    </Command.Item>
  );
}
