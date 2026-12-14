import { useEffect, useState } from "react";
import { Copy, Eye, EyeOff, Plug } from "lucide-react";
import { getMcpInfo, type McpInfo } from "@/lib/tauri";
import { maskToken, mcpAddCommand } from "@/lib/mcp";

interface McpServerSectionProps {
  /** Draft value — written to config.toml by the dialog's Save, like Remote. */
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
}

/** Settings → MCP Server: opt-in toggle, endpoint, token, `claude mcp add`. */
export function McpServerSection({ enabled, onToggle }: McpServerSectionProps) {
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    getMcpInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard unavailable; fields are selectable */
    }
  };

  const shownToken = info ? (showToken ? info.token : maskToken(info.token)) : "";
  const command = info ? mcpAddCommand(info.endpoint, info.token) : "";
  const shownCommand = info ? mcpAddCommand(info.endpoint, shownToken) : "";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center gap-1.5 font-mono text-xs text-foreground">
          <Plug className="size-3 text-muted-foreground" />
          wmux as an MCP server
        </span>
        <label className="flex w-fit cursor-pointer items-center gap-2 rounded bg-secondary px-3 py-1.5 font-mono text-xs">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onToggle(e.target.checked)}
          />
          Enable MCP server
        </label>
        <p className="font-mono text-[10px] text-muted-foreground/70">
          Lets an agent (Claude Code, Codex, ...) list your tabs, read their
          screens, type into them, use the mailbox, open URLs in the browser
          pane and show notifications. Listens on 127.0.0.1 only and needs the
          token below. Off by default — click Save to apply.
        </p>
      </div>

      {info?.error && (
        <div className="rounded border border-yellow-500/30 bg-yellow-500/10 p-3 font-mono text-[11px] text-yellow-200/90">
          {info.error}. Another wmux build may already hold the port — close it
          and restart wmux.
        </div>
      )}

      {info && (
        <>
          <Row label="Endpoint">
            <input
              readOnly
              value={info.endpoint}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded bg-secondary px-2 py-1 font-mono text-[11px] outline-none focus:ring-1 focus:ring-primary"
            />
            <CopyButton
              done={copied === "endpoint"}
              onClick={() => copy("endpoint", info.endpoint)}
            />
          </Row>

          <Row label="Bearer token">
            <input
              readOnly
              value={shownToken}
              className="w-full rounded bg-secondary px-2 py-1 font-mono text-[11px] outline-none focus:ring-1 focus:ring-primary"
            />
            <button
              type="button"
              onClick={() => setShowToken((v) => !v)}
              title={showToken ? "Hide token" : "Show token"}
              className="flex shrink-0 items-center rounded bg-secondary px-2 py-1 hover:bg-accent"
            >
              {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </button>
            <CopyButton
              done={copied === "token"}
              onClick={() => copy("token", info.token)}
            />
          </Row>

          <Row
            label="Add to Claude Code"
            hint="Run once in any terminal. The token is a secret: anyone holding it can type into your terminals while the server is on."
          >
            <code className="block w-full break-all rounded bg-secondary px-2 py-1 font-mono text-[11px]">
              {shownCommand}
            </code>
            <CopyButton
              done={copied === "command"}
              onClick={() => copy("command", command)}
            />
          </Row>
        </>
      )}
    </div>
  );
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-mono text-xs text-foreground">{label}</span>
      <div className="flex items-center gap-2">{children}</div>
      {hint && (
        <p className="font-mono text-[10px] text-muted-foreground/70">{hint}</p>
      )}
    </div>
  );
}

function CopyButton({ done, onClick }: { done: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex shrink-0 items-center gap-1.5 rounded bg-secondary px-3 py-1 font-mono text-xs hover:bg-accent"
    >
      <Copy className="size-3.5" />
      {done ? "Copied" : "Copy"}
    </button>
  );
}
