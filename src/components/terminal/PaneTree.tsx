import { Group, Panel, Separator } from "react-resizable-panels";
import { Terminal } from "./Terminal";
import { useTerminalStore } from "@/stores/terminalStore";
import type { PaneNode } from "@/lib/paneTree";
import { cn } from "@/lib/utils";

interface PaneTreeProps {
  node: PaneNode;
  active: boolean;
}

/**
 * Recursively renders a pane tree. Each leaf is a Terminal. Each split node
 * is a resizable Group with the two children rendered recursively.
 */
export function PaneTree({ node, active }: PaneTreeProps) {
  const tabs = useTerminalStore((s) => s.tabs);
  const setBackendTabId = useTerminalStore((s) => s.setBackendTabId);
  const setTabExited = useTerminalStore((s) => s.setTabExited);

  if (node.kind === "leaf") {
    const tab = tabs.find((t) => t.uiId === node.tabUiId);
    if (!tab) {
      return (
        <div className="flex h-full w-full items-center justify-center font-mono text-xs text-muted-foreground">
          Pane gone
        </div>
      );
    }
    return (
      <Terminal
        uiId={tab.uiId}
        shell={tab.shell}
        cwd={tab.cwd}
        active={active}
        onReady={(tabId) => setBackendTabId(tab.uiId, tabId)}
        onExit={() => setTabExited(tab.uiId)}
      />
    );
  }

  // Split node
  return (
    <Group
      orientation={node.direction}
      className={cn(
        "h-full w-full",
        node.direction === "horizontal" ? "flex" : "flex flex-col",
      )}
      id={`split-${node.id}`}
    >
      <Panel defaultSize="50%" minSize="10%" className="overflow-hidden">
        <PaneTree node={node.first} active={active} />
      </Panel>
      <Separator
        className={cn(
          "shrink-0 bg-border hover:bg-primary/40 transition-colors",
          node.direction === "horizontal"
            ? "w-px cursor-col-resize"
            : "h-px cursor-row-resize",
        )}
      />
      <Panel defaultSize="50%" minSize="10%" className="overflow-hidden">
        <PaneTree node={node.second} active={active} />
      </Panel>
    </Group>
  );
}
