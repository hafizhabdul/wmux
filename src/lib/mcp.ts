/** Pure helpers for the wmux MCP server settings + event handling. */

/** Ready-to-paste Claude Code registration for the wmux MCP endpoint. */
export function mcpAddCommand(endpoint: string, token: string): string {
  return `claude mcp add --transport http wmux ${endpoint} --header "Authorization: Bearer ${token}"`;
}

/** Show only the ends of a secret, e.g. `ab12…cd34`. */
export function maskToken(token: string): string {
  if (token.length <= 8) return "•".repeat(token.length);
  return `${token.slice(0, 4)}${"•".repeat(12)}${token.slice(-4)}`;
}

/**
 * http(s) only. The backend already checks before emitting `mcp-open-browser`;
 * re-checked here because the webview must never navigate to file:// or
 * javascript: no matter who emitted the event.
 */
export function isWebUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "";
  } catch {
    return false;
  }
}
