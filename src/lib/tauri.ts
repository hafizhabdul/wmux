import { invoke, Channel } from "@tauri-apps/api/core";

export type PtyEvent =
  | { type: "output"; data: number[] }
  | { type: "exit"; data: { code: number } };

export interface SpawnPtyArgs {
  program: string;
  args: string[];
  cwd?: string | undefined;
  rows: number;
  cols: number;
}

export interface ShellInfo {
  name: string;
  program: string;
  args: string[];
  builtIn: boolean;
}

export async function spawnPty(
  args: SpawnPtyArgs,
  onEvent: (e: PtyEvent) => void,
): Promise<string> {
  const channel = new Channel<PtyEvent>();
  channel.onmessage = onEvent;
  return invoke<string>("spawn_pty", { args, onEvent: channel });
}

export async function writePty(tabId: string, data: Uint8Array): Promise<void> {
  return invoke<void>("write_pty", {
    args: { tabId, data: Array.from(data) },
  });
}

export async function resizePty(
  tabId: string,
  rows: number,
  cols: number,
): Promise<void> {
  return invoke<void>("resize_pty", { args: { tabId, rows, cols } });
}

export async function killPty(tabId: string): Promise<void> {
  return invoke<void>("kill_pty", { tabId });
}

export async function listShells(): Promise<ShellInfo[]> {
  return invoke<ShellInfo[]>("list_shells");
}

export interface GitStatus {
  branch: string;
  dirty: boolean;
}

export async function getGitStatus(cwd: string): Promise<GitStatus | null> {
  const r = await invoke<GitStatus | null>("get_git_status", { cwd });
  return r;
}

export interface HomePath {
  path: string;
}

export async function getHomeDir(): Promise<HomePath | null> {
  return invoke<HomePath | null>("get_home_dir");
}

// ---- Agent detection (M4) ----

export type AgentState = "idle" | "working" | "needs-input" | "done";

export interface AgentEvent {
  tabId: string;
  state: AgentState;
  projectDir: string | null;
  sessionId: string | null;
}

export async function startAgentDetection(
  tabId: string,
  cwd: string,
  onEvent: (e: AgentEvent) => void,
): Promise<void> {
  const channel = new Channel<AgentEvent>();
  channel.onmessage = onEvent;
  return invoke<void>("start_agent_detection", {
    tabId,
    cwd,
    onEvent: channel,
  });
}

export async function stopAgentDetection(tabId: string): Promise<void> {
  return invoke<void>("stop_agent_detection", { tabId });
}

// ---- Persistence (M3) ----

export interface PersistedTab {
  uiId: string;
  shellProgram: string;
  shellArgs: string[];
  shellName: string;
  cwd: string | null;
  title: string;
  // Legacy fields kept for backwards-compat with old state.json files —
  // hydrate code migrates these into TabGroup trees automatically.
  splitWithUiId?: string | null;
  splitDirection?: "horizontal" | "vertical" | null;
  workspaceId?: string | null;
}

export interface PersistedWorkspace {
  id: string;
  name: string;
  createdAt: number;
}

export interface PersistedTabGroup {
  id: string;
  workspaceId: string;
  root: unknown; // SerializedPaneNode shape
  title?: string | null;
  createdAt: number;
}

export interface AppPersistedState {
  workspaces?: PersistedWorkspace[];
  activeWorkspaceId?: string | null;
  tabs: PersistedTab[];
  tabGroups?: PersistedTabGroup[];
  activeUiId: string | null;
}

export async function loadState(): Promise<AppPersistedState | null> {
  return invoke<AppPersistedState | null>("load_state");
}

export async function saveState(state: AppPersistedState): Promise<void> {
  return invoke<void>("save_state", { state });
}

export interface Settings {
  defaultCwd: string | null;
  fontSize: number;
  scrollback: number;
  mentionKeywords: string[];
}

export async function loadSettings(): Promise<Settings> {
  return invoke<Settings>("load_settings");
}

export async function saveSettings(settings: Settings): Promise<void> {
  return invoke<void>("save_settings", { settings });
}

export async function openDataDir(): Promise<string> {
  return invoke<string>("open_data_dir");
}
