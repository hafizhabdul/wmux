/**
 * Pane tree data model + operations.
 *
 * A TabGroup contains a tree of panes. Each leaf is a PTY (Tab), each internal
 * node is a binary split with a direction. Unlike the previous linked-list
 * model, ANY pane can be re-split — the tree shape supports arbitrary topology.
 */

export type PaneNode =
  | { id: string; kind: "leaf"; tabUiId: string }
  | {
      id: string;
      kind: "split";
      direction: "horizontal" | "vertical";
      first: PaneNode;
      second: PaneNode;
    };

let nodeIdSeq = 0;
export function newNodeId(): string {
  nodeIdSeq += 1;
  return `n${Date.now().toString(36)}-${nodeIdSeq}`;
}

export function leafNode(tabUiId: string): PaneNode {
  return { id: newNodeId(), kind: "leaf", tabUiId };
}

/** Walk the tree, returns all leaf tabUiIds in left-to-right (top-to-bottom) order. */
export function collectLeafUiIds(node: PaneNode): string[] {
  if (node.kind === "leaf") return [node.tabUiId];
  return [...collectLeafUiIds(node.first), ...collectLeafUiIds(node.second)];
}

export function countLeaves(node: PaneNode): number {
  if (node.kind === "leaf") return 1;
  return countLeaves(node.first) + countLeaves(node.second);
}

export function containsLeaf(node: PaneNode, tabUiId: string): boolean {
  if (node.kind === "leaf") return node.tabUiId === tabUiId;
  return (
    containsLeaf(node.first, tabUiId) || containsLeaf(node.second, tabUiId)
  );
}

/**
 * Replace the leaf with matching `targetTabUiId` by a split that puts the
 * old leaf in `first` and a new leaf (with `newTabUiId`) in `second`.
 * Returns the new tree. If target not found, returns the input unchanged.
 */
export function splitAtLeaf(
  tree: PaneNode,
  targetTabUiId: string,
  direction: "horizontal" | "vertical",
  newTabUiId: string,
): PaneNode {
  if (tree.kind === "leaf") {
    if (tree.tabUiId !== targetTabUiId) return tree;
    return {
      id: newNodeId(),
      kind: "split",
      direction,
      first: tree,
      second: leafNode(newTabUiId),
    };
  }
  // Recurse — only one side will contain the target
  if (containsLeaf(tree.first, targetTabUiId)) {
    return {
      ...tree,
      first: splitAtLeaf(tree.first, targetTabUiId, direction, newTabUiId),
    };
  }
  if (containsLeaf(tree.second, targetTabUiId)) {
    return {
      ...tree,
      second: splitAtLeaf(tree.second, targetTabUiId, direction, newTabUiId),
    };
  }
  return tree;
}

/**
 * Remove the leaf with matching `targetTabUiId`. If found:
 *   - If target is root leaf → returns null (caller should remove the whole TabGroup)
 *   - Otherwise → replace the containing split with its remaining child (collapse)
 * Returns the new tree, or null if the tree is now empty.
 */
export function removeFromTree(
  tree: PaneNode,
  targetTabUiId: string,
): PaneNode | null {
  if (tree.kind === "leaf") {
    return tree.tabUiId === targetTabUiId ? null : tree;
  }
  if (containsLeaf(tree.first, targetTabUiId)) {
    const newFirst = removeFromTree(tree.first, targetTabUiId);
    return newFirst === null ? tree.second : { ...tree, first: newFirst };
  }
  if (containsLeaf(tree.second, targetTabUiId)) {
    const newSecond = removeFromTree(tree.second, targetTabUiId);
    return newSecond === null ? tree.first : { ...tree, second: newSecond };
  }
  return tree;
}

/**
 * Serializable wire format for persistence. Avoids functions/circular refs.
 */
export interface SerializedPaneNode {
  id: string;
  kind: "leaf" | "split";
  tabUiId?: string;
  direction?: "horizontal" | "vertical";
  first?: SerializedPaneNode;
  second?: SerializedPaneNode;
}

export function serializeTree(node: PaneNode): SerializedPaneNode {
  if (node.kind === "leaf") {
    return { id: node.id, kind: "leaf", tabUiId: node.tabUiId };
  }
  return {
    id: node.id,
    kind: "split",
    direction: node.direction,
    first: serializeTree(node.first),
    second: serializeTree(node.second),
  };
}

export function deserializeTree(s: SerializedPaneNode): PaneNode | null {
  if (s.kind === "leaf") {
    if (!s.tabUiId) return null;
    return { id: s.id, kind: "leaf", tabUiId: s.tabUiId };
  }
  if (!s.first || !s.second || !s.direction) return null;
  const first = deserializeTree(s.first);
  const second = deserializeTree(s.second);
  if (!first || !second) return null;
  return {
    id: s.id,
    kind: "split",
    direction: s.direction,
    first,
    second,
  };
}
