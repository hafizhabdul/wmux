import { Group, Panel, Separator } from "react-resizable-panels";
import { Terminal } from "./Terminal";
import { useTerminalStore, type Tab } from "@/stores/terminalStore";
import { cn } from "@/lib/utils";

interface PaneTreeProps {
  /** Root tab of this pane tree (does not have a parent splitWithUiId pointing to it). */
  root: Tab;
  active: boolean;
}

/**
 * Recursively renders a pane tree starting from `root`. Walks splitWithUiId
 * pointers; each split node creates a Group with two Panels — left/top is
 * `root` itself as a leaf, right/bottom is the partner subtree (rendered
 * recursively).
 *
 * Restriction: each tab can have splitWithUiId pointing to at most ONE
 * partner. To add an Nth pane, split the deepest existing partner (Ctrl+D
 * while focused inside that pane).
 */
export function PaneTree({ root, active }: PaneTreeProps) {
  const tabs = useTerminalStore((s) => s.tabs);
  const setBackendTabId = useTerminalStore((s) => s.setBackendTabId);
  const setTabExited = useTerminalStore((s) => s.setTabExited);

  const partner = root.splitWithUiId
    ? tabs.find((t) => t.uiId === root.splitWithUiId) ?? null
    : null;

  // Leaf: just render the Terminal for this tab
  if (!partner) {
    return (
      <Terminal
        uiId={root.uiId}
        shell={root.shell}
        cwd={root.cwd}
        active={active}
        onReady={(tabId) => setBackendTabId(root.uiId, tabId)}
        onExit={() => setTabExited(root.uiId)}
      />
    );
  }

  // Split: render Group with self as first panel + partner subtree as second
  const direction = root.splitDirection ?? "horizontal";
  return (
    <Group
      orientation={direction}
      className={cn(
        "h-full w-full",
        direction === "horizontal" ? "flex" : "flex flex-col",
      )}
      id={`split-${root.uiId}`}
    >
      <Panel defaultSize={50} minSize={15} className="overflow-hidden">
        <Terminal
          uiId={root.uiId}
          shell={root.shell}
          cwd={root.cwd}
          active={active}
          onReady={(tabId) => setBackendTabId(root.uiId, tabId)}
          onExit={() => setTabExited(root.uiId)}
        />
      </Panel>
      <Separator
        className={cn(
          "shrink-0 bg-border hover:bg-primary/40 transition-colors",
          direction === "horizontal"
            ? "w-px cursor-col-resize"
            : "h-px cursor-row-resize",
        )}
      />
      <Panel defaultSize={50} minSize={15} className="overflow-hidden">
        <PaneTree root={partner} active={active} />
      </Panel>
    </Group>
  );
}

/**
 * Count leaves in a pane tree (number of PTYs running).
 */
export function countPanes(root: Tab, tabs: Tab[]): number {
  let count = 1;
  let current: Tab | null = root;
  while (current?.splitWithUiId) {
    const partner = tabs.find((t) => t.uiId === current!.splitWithUiId);
    if (!partner) break;
    count++;
    current = partner;
  }
  return count;
}

/**
 * Walk the pane tree starting from root, collecting all leaf tabs.
 */
export function collectPanes(root: Tab, tabs: Tab[]): Tab[] {
  const result: Tab[] = [root];
  let current: Tab | null = root;
  while (current?.splitWithUiId) {
    const partner = tabs.find((t) => t.uiId === current!.splitWithUiId);
    if (!partner) break;
    result.push(partner);
    current = partner;
  }
  return result;
}
