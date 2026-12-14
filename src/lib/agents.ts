/**
 * Coding agents wmux detects in a tab (src-tauri/src/agent.rs `AgentEvent.agent`).
 * Pure module — imported by `tests/agents.test.ts` under `bun test` (no DOM, no Tauri).
 */

export type AgentKind = "claude" | "codex" | "gemini" | "opencode";

const LABELS: Record<AgentKind, string> = {
  claude: "Claude",
  codex: "Codex",
  gemini: "Gemini",
  opencode: "OpenCode",
};

/** Display name for an agent id; unknown ids (newer backend) pass through as-is. */
export function agentLabel(agent: string): string {
  return LABELS[agent as AgentKind] ?? agent;
}
