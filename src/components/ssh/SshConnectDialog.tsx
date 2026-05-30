import { useEffect, useMemo, useState } from "react";
import { Server, X, Plug, Key, Lightbulb } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  sshCheckAvailable,
  sshListConfigHosts,
  sshListKnownHosts,
  sshShellInfo,
  type SshConfigEntry,
} from "@/lib/tauri";
import { useTerminalStore } from "@/stores/terminalStore";
import { useOverlay } from "@/hooks/useOverlay";

interface SshConnectDialogProps {
  open: boolean;
  onClose: () => void;
}

export function SshConnectDialog({ open, onClose }: SshConnectDialogProps) {
  useOverlay(open);
  const addTab = useTerminalStore((s) => s.addTab);
  const [host, setHost] = useState("");
  const [user, setUser] = useState("");
  const [port, setPort] = useState<string>("22");
  const [keyPath, setKeyPath] = useState("");
  const [localForwards, setLocalForwards] = useState("");

  const { data: sshAvailable } = useQuery({
    queryKey: ["ssh", "available"],
    queryFn: sshCheckAvailable,
    enabled: open,
    staleTime: Infinity,
  });
  const { data: configHosts = [] } = useQuery({
    queryKey: ["ssh", "config-hosts"],
    queryFn: sshListConfigHosts,
    enabled: open,
    staleTime: 60_000,
  });
  const { data: knownHosts = [] } = useQuery({
    queryKey: ["ssh", "known-hosts"],
    queryFn: sshListKnownHosts,
    enabled: open,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Reset form when closing
  useEffect(() => {
    if (!open) {
      setHost("");
      setUser("");
      setPort("22");
      setKeyPath("");
      setLocalForwards("");
    }
  }, [open]);

  const canConnect = useMemo(
    () => host.trim().length > 0 && user.trim().length > 0,
    [host, user],
  );

  const handleConnect = () => {
    if (!canConnect) return;
    const portNum = port.trim() ? Number(port.trim()) : 22;
    const forwards = localForwards
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const shell = sshShellInfo({
      host: host.trim(),
      user: user.trim(),
      port: isNaN(portNum) ? 22 : portNum,
      keyPath: keyPath.trim() || undefined,
      localForwards: forwards,
    });

    addTab(shell);
    onClose();
  };

  const populateFromConfig = (entry: SshConfigEntry) => {
    setHost(entry.hostName ?? entry.alias);
    if (entry.user) setUser(entry.user);
    if (entry.port) setPort(String(entry.port));
    if (entry.identityFile) setKeyPath(entry.identityFile);
  };

  const populateFromKnown = (host: string, port: number) => {
    setHost(host);
    setPort(String(port));
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex h-[80vh] w-[88vw] max-w-3xl flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-2xl">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Server className="size-4 text-primary" />
          <span className="font-mono text-sm font-semibold">New SSH connection</span>
          <span className="font-mono text-[10px] text-muted-foreground">
            spawns ssh.exe — uses your ~/.ssh keys & config
          </span>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            <X className="size-3.5" />
          </button>
        </header>

        {sshAvailable === false && (
          <div className="border-b border-yellow-500/30 bg-yellow-500/10 px-3 py-2 font-mono text-[11px] text-yellow-500">
            ⚠️ ssh.exe not found. Install OpenSSH client: Settings → Apps →
            Optional features → Add → "OpenSSH Client".
          </div>
        )}

        <div className="flex flex-1 overflow-hidden">
          <aside className="flex w-56 shrink-0 flex-col border-r border-border bg-card/30 overflow-y-auto">
            <div className="border-b border-border px-3 py-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
              From ~/.ssh/config
            </div>
            <ul className="p-1">
              {configHosts.length === 0 ? (
                <li className="px-2 py-3 font-mono text-[11px] text-muted-foreground">
                  No hosts in ~/.ssh/config
                </li>
              ) : (
                configHosts.map((h) => (
                  <li key={h.alias}>
                    <button
                      type="button"
                      onClick={() => populateFromConfig(h)}
                      className="flex w-full flex-col gap-0.5 rounded px-2 py-1.5 text-left font-mono text-[11px] hover:bg-accent/50"
                    >
                      <span className="text-foreground truncate">{h.alias}</span>
                      <span className="text-[10px] text-muted-foreground/70 truncate">
                        {h.user ? `${h.user}@` : ""}
                        {h.hostName ?? h.alias}
                        {h.port && h.port !== 22 ? `:${h.port}` : ""}
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>

            <div className="border-y border-border px-3 py-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
              Recently connected
            </div>
            <ul className="p-1">
              {knownHosts.length === 0 ? (
                <li className="px-2 py-3 font-mono text-[11px] text-muted-foreground">
                  No hosts in ~/.ssh/known_hosts
                </li>
              ) : (
                knownHosts.map((h) => (
                  <li key={`${h.host}:${h.port}`}>
                    <button
                      type="button"
                      onClick={() => populateFromKnown(h.host, h.port)}
                      className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left font-mono text-[11px] hover:bg-accent/50"
                    >
                      <span className="text-foreground truncate">{h.host}</span>
                      {h.port !== 22 && (
                        <span className="text-[10px] text-muted-foreground/70">
                          :{h.port}
                        </span>
                      )}
                    </button>
                  </li>
                ))
              )}
            </ul>
          </aside>

          <section className="flex flex-1 flex-col p-4 gap-3 overflow-y-auto">
            <div className="grid grid-cols-[1fr_auto] gap-3">
              <Field label="Host" required>
                <input
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="server.example.com  or  198.51.100.1"
                  className="w-full rounded bg-secondary px-2 py-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
                  autoFocus
                />
              </Field>
              <Field label="Port">
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  placeholder="22"
                  className="w-24 rounded bg-secondary px-2 py-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
                />
              </Field>
            </div>

            <Field label="User" required>
              <input
                type="text"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                placeholder="ubuntu  /  root  /  hafizh"
                className="w-full rounded bg-secondary px-2 py-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
              />
            </Field>

            <Field
              label="Private key path"
              hint="Leave empty to use ~/.ssh defaults (id_ed25519, id_rsa, etc.) or whatever ~/.ssh/config specifies."
              icon={<Key className="size-3" />}
            >
              <input
                type="text"
                value={keyPath}
                onChange={(e) => setKeyPath(e.target.value)}
                placeholder="C:\Users\me\.ssh\id_ed25519  (optional)"
                className="w-full rounded bg-secondary px-2 py-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
              />
            </Field>

            <Field
              label="Local port forwards"
              hint="Format: LOCAL_PORT:HOST:REMOTE_PORT — one per line. e.g., 3000:localhost:3000 to access remote's :3000 from your machine."
            >
              <textarea
                value={localForwards}
                onChange={(e) => setLocalForwards(e.target.value)}
                placeholder={"3000:localhost:3000\n5432:localhost:5432"}
                rows={3}
                className="w-full rounded bg-secondary px-2 py-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-primary resize-none"
              />
            </Field>

            <div className="mt-2 flex items-start gap-2 rounded border border-border/40 bg-card/40 p-3 font-mono text-[11px] text-muted-foreground">
              <Lightbulb className="size-3.5 shrink-0 text-yellow-500/70 mt-0.5" />
              <div>
                <p className="text-foreground">First-time host?</p>
                <p>
                  OpenSSH will prompt to verify the host fingerprint in the
                  terminal. Type <code className="text-foreground">yes</code>{" "}
                  and it'll be added to{" "}
                  <code className="text-foreground">~/.ssh/known_hosts</code>.
                </p>
              </div>
            </div>
          </section>
        </div>

        <footer className="flex items-center justify-between border-t border-border px-3 py-2">
          <span className="font-mono text-[10px] text-muted-foreground/60">
            Esc to close
          </span>
          <button
            type="button"
            onClick={handleConnect}
            disabled={!canConnect || sshAvailable === false}
            className="flex items-center gap-1.5 rounded bg-primary px-4 py-1.5 font-mono text-xs text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
          >
            <Plug className="size-3" />
            Connect
          </button>
        </footer>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  required,
  icon,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex items-center gap-1.5 font-mono text-xs text-foreground">
        {icon && <span className="text-muted-foreground">{icon}</span>}
        {label}
        {required && <span className="text-destructive">*</span>}
      </label>
      <div>{children}</div>
      {hint && (
        <p className="font-mono text-[10px] text-muted-foreground/70">
          {hint}
        </p>
      )}
    </div>
  );
}
