import { invoke, Channel } from "@tauri-apps/api/core";
import type { Chat, LlmUsage, WireMessage } from "@/lib/llm";
import type { AgentKind } from "@/lib/agents";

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
  /** Agent owning the freshest session for this cwd; null until one is seen. */
  agent: AgentKind | null;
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
  themeName: string;
  remoteEnabled: boolean;
  mcpEnabled: boolean;
  usageAlertPercent: number;
  kerjaanReminderEnabled: boolean;
  kerjaanReminderTime: string;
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

// ---- Mailbox (cross-tab/cross-agent communication) ----

export interface MailboxMessage {
  timestampMs: number;
  sender: string;
  message: string;
  sessionId?: number;
  kind?: string;
}

export async function mailboxSend(
  channel: string,
  message: string,
  opts?: { sender?: string; kind?: string },
): Promise<void> {
  return invoke<void>("mailbox_send", {
    args: { channel, message, sender: opts?.sender, kind: opts?.kind },
  });
}

export async function mailboxListChannels(): Promise<string[]> {
  return invoke<string[]>("mailbox_list_channels");
}

export async function mailboxHistory(
  channel: string,
  limit = 100,
): Promise<MailboxMessage[]> {
  return invoke<MailboxMessage[]>("mailbox_history", { channel, limit });
}

export async function mailboxClear(channel: string): Promise<void> {
  return invoke<void>("mailbox_clear", { channel });
}

export async function mailboxHelperPowershell(): Promise<string> {
  return invoke<string>("mailbox_helper_powershell");
}

export async function mailboxHelperBash(): Promise<string> {
  return invoke<string>("mailbox_helper_bash");
}

// ---- Cost tracker ----

export interface CostSummary {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  estimatedUsd: number;
  sessionCount: number;
  turnCount: number;
}

export interface SessionCost {
  provider: string;
  project: string;
  sessionId: string;
  lastModifiedMs: number;
  usage: CostSummary;
}

export async function getCostToday(): Promise<CostSummary> {
  return invoke<CostSummary>("get_cost_today");
}

export async function getCostTotal(): Promise<CostSummary> {
  return invoke<CostSummary>("get_cost_total");
}

export async function getCostSessions(limit = 20): Promise<SessionCost[]> {
  return invoke<SessionCost[]>("get_cost_sessions", { limit });
}

// ---- Agent plan usage (Claude status-line dump or Codex session logs) ----

export interface RateLimitWindow {
  used_percentage?: number;
  resets_at?: number; // unix seconds
}

export interface ClaudeUsage {
  provider?: "Claude" | "Codex" | string;
  planType?: string;
  updatedAt: number; // unix seconds — when the status line last wrote this
  model?: string;
  costUsd?: number;
  contextPct?: number;
  rateLimits?: Record<string, RateLimitWindow | null> | null;
}

export async function getClaudeUsage(): Promise<ClaudeUsage | null> {
  return invoke<ClaudeUsage | null>("get_claude_usage");
}

// ---- SSH remote ----

export interface SshConfigEntry {
  alias: string;
  hostName: string | null;
  user: string | null;
  port: number | null;
  identityFile: string | null;
}

export async function sshListConfigHosts(): Promise<SshConfigEntry[]> {
  return invoke<SshConfigEntry[]>("ssh_list_config_hosts");
}

export interface KnownHost {
  host: string;
  port: number;
}

export async function sshListKnownHosts(): Promise<KnownHost[]> {
  return invoke<KnownHost[]>("ssh_list_known_hosts");
}

export async function sshCheckAvailable(): Promise<boolean> {
  return invoke<boolean>("ssh_check_available");
}

// ---- Mention-me ----

export interface MentionEvent {
  tabId: string;
  keyword: string;
  snippet: string;
}

export async function setMentionKeywords(keywords: string[]): Promise<void> {
  return invoke<void>("set_mention_keywords", { keywords });
}

// ---- Remote access (phone over Tailscale) ----

export interface RemoteInfo {
  /** Full phone URL incl. token, or null if not on a tailnet. */
  url: string | null;
  enabled: boolean;
}

export async function getRemoteInfo(): Promise<RemoteInfo> {
  return invoke<RemoteInfo>("get_remote_info");
}

export async function setRemoteEnabled(enabled: boolean): Promise<void> {
  return invoke<void>("set_remote_enabled", { enabled });
}

// ---- wmux as an MCP server (127.0.0.1:8474) ----

export interface McpInfo {
  endpoint: string;
  token: string;
  enabled: boolean;
  /** Listener failure (e.g. port taken), null when the server is up. */
  error: string | null;
}

export async function getMcpInfo(): Promise<McpInfo> {
  return invoke<McpInfo>("get_mcp_info");
}

export async function setMcpEnabled(enabled: boolean): Promise<void> {
  return invoke<void>("set_mcp_enabled", { enabled });
}

export interface RemoteSnapshotTab {
  tabId: string;
  title: string;
  workspace: string;
  state: AgentState;
  agent: AgentKind | null;
}

/** Push the current tab/agent-state snapshot to the backend remote server. */
export async function remoteUpdateSnapshot(
  tabs: RemoteSnapshotTab[],
): Promise<void> {
  return invoke<void>("remote_update_snapshot", {
    json: JSON.stringify({ tabs }),
  });
}

export interface SshConnectionOpts {
  host: string;
  user: string;
  port?: number | undefined;
  keyPath?: string | undefined;
  localForwards?: string[] | undefined;
  extraArgs?: string[] | undefined;
}

/**
 * Build a ShellInfo for an SSH connection. The resulting object can be passed
 * to `addTab(shell)` — the regular PTY pipeline spawns ssh.exe with these args.
 * No custom backend command needed; OpenSSH handles auth + known_hosts + tunnels.
 */
export function sshShellInfo(opts: SshConnectionOpts): ShellInfo {
  const argv: string[] = ["-tt"];
  if (opts.port && opts.port !== 22) {
    argv.push("-p", String(opts.port));
  }
  if (opts.keyPath?.trim()) {
    argv.push("-i", opts.keyPath.trim());
  }
  for (const fwd of opts.localForwards ?? []) {
    if (fwd.trim()) argv.push("-L", fwd.trim());
  }
  argv.push("-o", "LogLevel=ERROR");
  for (const a of opts.extraArgs ?? []) {
    if (a.trim()) argv.push(a.trim());
  }
  argv.push(`${opts.user}@${opts.host}`);

  return {
    name: `ssh ${opts.user}@${opts.host}${opts.port && opts.port !== 22 ? `:${opts.port}` : ""}`,
    program: "ssh.exe",
    args: argv,
    builtIn: false,
  };
}

// ---- Source Control (git) ----

export interface GitFile {
  path: string;
  origPath: string | null;
  /** Index (staged) status: ".", "M", "A", "D", "R", "C", "?". */
  x: string;
  /** Worktree (unstaged) status: ".", "M", "D", "?". */
  y: string;
}

export interface GitStatusFull {
  repoRoot: string;
  branch: string;
  ahead: number;
  behind: number;
  files: GitFile[];
}

export async function gitStatusFull(cwd: string): Promise<GitStatusFull | null> {
  return invoke<GitStatusFull | null>("git_status_full", { cwd });
}

export async function gitStage(cwd: string, paths: string[]): Promise<void> {
  return invoke<void>("git_stage", { cwd, paths });
}

export async function gitUnstage(cwd: string, paths: string[]): Promise<void> {
  return invoke<void>("git_unstage", { cwd, paths });
}

export async function gitStageAll(cwd: string): Promise<void> {
  return invoke<void>("git_stage_all", { cwd });
}

export async function gitUnstageAll(cwd: string): Promise<void> {
  return invoke<void>("git_unstage_all", { cwd });
}

export async function gitCommit(cwd: string, message: string): Promise<void> {
  return invoke<void>("git_commit", { cwd, message });
}

export async function gitPush(cwd: string): Promise<string> {
  return invoke<string>("git_push", { cwd });
}

export async function gitPull(cwd: string): Promise<string> {
  return invoke<string>("git_pull", { cwd });
}

export async function gitFetch(cwd: string): Promise<string> {
  return invoke<string>("git_fetch", { cwd });
}

export async function gitGenerateCommitMessage(cwd: string): Promise<string> {
  return invoke<string>("git_generate_commit_message", { cwd });
}

export interface GitWorktree {
  /** As git prints it (forward slashes, also on Windows). */
  path: string;
  head: string;
  /** Short branch name; null when detached or bare. */
  branch: string | null;
  isMain: boolean;
  bare: boolean;
  detached: boolean;
  locked: boolean;
  prunable: boolean;
}

export async function gitWorktreeList(cwd: string): Promise<GitWorktree[]> {
  return invoke<GitWorktree[]>("git_worktree_list", { cwd });
}

/** New branch `branch` from HEAD in `<repoParent>/<repoName>.worktrees/<slug>`; returns its path. */
export async function gitWorktreeAdd(cwd: string, branch: string): Promise<string> {
  return invoke<string>("git_worktree_add", { cwd, branch });
}

export async function gitWorktreeRemove(cwd: string, path: string, force: boolean): Promise<void> {
  return invoke<void>("git_worktree_remove", { cwd, path, force });
}

/** Unified diff of one changed file (untracked = all-added). */
export async function gitDiffFile(cwd: string, path: string, staged: boolean): Promise<string> {
  return invoke<string>("git_diff_file", { cwd, path, staged });
}

// ---- Native browser webview ----

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function browserOpen(url: string, b: BrowserBounds): Promise<void> {
  return invoke<void>("browser_open", { url, ...b });
}
export async function browserNavigate(url: string): Promise<void> {
  return invoke<void>("browser_navigate", { url });
}
export async function browserSetBounds(b: BrowserBounds): Promise<void> {
  return invoke<void>("browser_set_bounds", { ...b });
}
export async function browserShow(): Promise<void> {
  return invoke<void>("browser_show");
}
export async function browserHide(): Promise<void> {
  return invoke<void>("browser_hide");
}
export async function browserClose(): Promise<void> {
  return invoke<void>("browser_close");
}
export async function browserBack(): Promise<void> {
  return invoke<void>("browser_back");
}
export async function browserForward(): Promise<void> {
  return invoke<void>("browser_forward");
}
export async function browserReload(): Promise<void> {
  return invoke<void>("browser_reload");
}

// ---- Kerjaan boards (Excalidraw, one file per project) ----

// One promise chain per board id. Without it the save from an outgoing
// <KerjaanBoard> and the load from the incoming one (project A -> B -> A) are
// two independent invokes: the load can be served before the save's atomic
// rename lands, so the board reloads stale content and is then written back —
// or, on Windows, the read hits the rename as a sharing violation.
const boardIo = new Map<string, Promise<unknown>>();

function queueBoard<T>(id: string, run: () => Promise<T>): Promise<T> {
  // `.then(run, run)` so one failed call does not poison the rest of the chain.
  const next = (boardIo.get(id) ?? Promise.resolve()).then(run, run);
  boardIo.set(id, next);
  // Drop the entry once idle: the map stays the size of the boards in flight.
  void next.catch(() => {}).then(() => {
    if (boardIo.get(id) === next) boardIo.delete(id);
  });
  return next;
}

/**
 * Raw serializeAsJSON() output, or null if this project has no board file yet.
 * REJECTS on a read or permission error — null means "absent", never "could not
 * read". Callers must not open an empty canvas on rejection (that would
 * overwrite the board they failed to read).
 */
export async function loadBoard(id: string): Promise<string | null> {
  return queueBoard(id, () => invoke<string | null>("load_board", { id }));
}

export async function saveBoard(id: string, json: string): Promise<void> {
  return queueBoard(id, () => invoke<void>("save_board", { id, json }));
}

export async function deleteBoard(id: string): Promise<void> {
  return queueBoard(id, () => invoke<void>("delete_board", { id }));
}

// ---- AI chat (bring-your-own-key, OpenAI-compatible) ----

export interface LlmProvider {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
}

/** The API key itself never comes back from Rust — only whether one is stored. */
export interface LlmProviderInfo extends LlmProvider {
  hasKey: boolean;
}

export type LlmEvent =
  | { type: "delta"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "done"; usage: LlmUsage | null }
  | { type: "error"; message: string };

export interface ChatMeta {
  id: string;
  title: string;
  updatedAt: number;
}

export async function llmListProviders(): Promise<LlmProviderInfo[]> {
  return invoke<LlmProviderInfo[]>("llm_list_providers");
}

/** apiKey: null = keep the stored key, "" = delete it, else store it. */
export async function llmSaveProvider(
  provider: LlmProvider,
  apiKey: string | null,
): Promise<void> {
  return invoke<void>("llm_save_provider", { provider, apiKey });
}

export async function llmDeleteProvider(id: string): Promise<void> {
  return invoke<void>("llm_delete_provider", { id });
}

export async function llmListModels(providerId: string): Promise<string[]> {
  return invoke<string[]>("llm_list_models", { providerId });
}

/**
 * Resolves when the stream is over (done, error or cancelled). Failures arrive
 * as `error` events, not as a rejection.
 */
export async function llmChat(
  args: {
    streamId: string;
    providerId: string;
    model: string;
    messages: WireMessage[];
    temperature: number | null;
    maxTokens: number | null;
  },
  onEvent: (e: LlmEvent) => void,
): Promise<void> {
  const channel = new Channel<LlmEvent>();
  channel.onmessage = onEvent;
  return invoke<void>("llm_chat", { ...args, onEvent: channel });
}

export async function llmCancel(streamId: string): Promise<void> {
  return invoke<void>("llm_cancel", { streamId });
}

export async function llmListChats(): Promise<ChatMeta[]> {
  return invoke<ChatMeta[]>("llm_list_chats");
}

/** null = no such chat. Rejects on a read error — never treat that as empty. */
export async function llmLoadChat(id: string): Promise<Chat | null> {
  return invoke<Chat | null>("llm_load_chat", { id });
}

export async function llmSaveChat(chat: Chat): Promise<void> {
  return invoke<void>("llm_save_chat", { id: chat.id, chat });
}

export async function llmDeleteChat(id: string): Promise<void> {
  return invoke<void>("llm_delete_chat", { id });
}
