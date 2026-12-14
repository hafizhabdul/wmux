import { useEffect } from "react";
import { useTerminalStore } from "@/stores/terminalStore";
import { collectLeafUiIds } from "@/lib/paneTree";
import { remoteUpdateSnapshot, type RemoteSnapshotTab } from "@/lib/tauri";

/**
 * Pushes a lightweight snapshot of tabs + agent states to the backend remote
 * server whenever the terminal store changes. The phone (over Tailscale) reads
 * this via GET /api/state. Debounced so rapid state flips don't spam IPC.
 */
export function useRemoteSync() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const build = () => {
      const { tabs, tabGroups, workspaces } = useTerminalStore.getState();
      const wsName = new Map(workspaces.map((w) => [w.id, w.name]));
      const tabWorkspace = new Map<string, string>();
      for (const g of tabGroups) {
        for (const leaf of collectLeafUiIds(g.root)) {
          tabWorkspace.set(leaf, g.workspaceId);
        }
      }
      const snap: RemoteSnapshotTab[] = tabs
        .filter((t) => t.tabId)
        .map((t) => ({
          tabId: t.tabId as string,
          title: t.title,
          workspace: wsName.get(tabWorkspace.get(t.uiId) ?? "") ?? "",
          state: t.agentState ?? "idle",
          agent: t.agent,
        }));
      remoteUpdateSnapshot(snap).catch(() => {});
    };

    build();
    const unsub = useTerminalStore.subscribe(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        build();
      }, 400);
    });

    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, []);
}
