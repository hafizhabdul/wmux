import { useEffect, useState } from "react";
import {
  Settings as SettingsIcon,
  X,
  Save,
  FolderOpen,
  Palette,
  Smartphone,
  Copy,
} from "lucide-react";
import {
  openDataDir,
  getRemoteInfo,
  type RemoteInfo,
  type Settings,
} from "@/lib/tauri";
import { openPath } from "@tauri-apps/plugin-opener";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";
import { THEMES } from "@/lib/themes";
import { useOverlay } from "@/hooks/useOverlay";
import { AiProvidersSection } from "./AiProvidersSection";
import { McpServerSection } from "./McpServerSection";

export type SettingsSection =
  | "appearance"
  | "behavior"
  | "mailbox"
  | "remote"
  | "mcp"
  | "ai"
  | "advanced";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  /** Section to show when the dialog opens (e.g. the chat's "add provider" link). */
  initialSection?: SettingsSection | null;
}

export function SettingsDialog({ open, onClose, initialSection }: SettingsDialogProps) {
  useOverlay(open);
  const [section, setSection] = useState<SettingsSection>("appearance");

  useEffect(() => {
    if (open && initialSection) setSection(initialSection);
  }, [open, initialSection]);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Use primitive selectors to avoid Zustand re-render loop from object literals.
  const defaultCwd = useSettingsStore((s) => s.defaultCwd);
  const fontSize = useSettingsStore((s) => s.fontSize);
  const scrollback = useSettingsStore((s) => s.scrollback);
  const mentionKeywords = useSettingsStore((s) => s.mentionKeywords);
  const themeName = useSettingsStore((s) => s.themeName);
  const remoteEnabled = useSettingsStore((s) => s.remoteEnabled);
  const mcpEnabled = useSettingsStore((s) => s.mcpEnabled);
  const usageAlertPercent = useSettingsStore((s) => s.usageAlertPercent);
  const kerjaanReminderEnabled = useSettingsStore(
    (s) => s.kerjaanReminderEnabled,
  );
  const kerjaanReminderTime = useSettingsStore((s) => s.kerjaanReminderTime);
  const storeUpdate = useSettingsStore((s) => s.update);

  const [remoteInfo, setRemoteInfo] = useState<RemoteInfo | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && !draft) {
      setDraft({
        defaultCwd,
        fontSize,
        scrollback,
        mentionKeywords,
        themeName,
        remoteEnabled,
        mcpEnabled,
        usageAlertPercent,
        kerjaanReminderEnabled,
        kerjaanReminderTime,
      });
    }
  }, [
    open,
    draft,
    defaultCwd,
    fontSize,
    scrollback,
    mentionKeywords,
    themeName,
    remoteEnabled,
    mcpEnabled,
    usageAlertPercent,
    kerjaanReminderEnabled,
    kerjaanReminderTime,
  ]);

  useEffect(() => {
    if (open) {
      getRemoteInfo()
        .then(setRemoteInfo)
        .catch(() => setRemoteInfo(null));
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      setDraft(null);
      setDirty(false);
    }
  }, [open]);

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

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((d) => (d ? { ...d, [key]: value } : d));
    setDirty(true);
  };

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await storeUpdate(draft);
      setDirty(false);
    } catch (e) {
      console.error("save settings failed", e);
    } finally {
      setSaving(false);
    }
  };

  const handleBrowseCwd = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: "Pick default working directory",
        ...(draft?.defaultCwd ? { defaultPath: draft.defaultCwd } : {}),
      });
      if (typeof picked === "string") update("defaultCwd", picked);
    } catch (e) {
      console.error("folder picker failed", e);
    }
  };

  const handleOpenDataDir = async () => {
    try {
      const path = await openDataDir();
      await openPath(path);
    } catch (e) {
      console.error(e);
    }
  };

  if (!open || !draft) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex h-[78vh] w-[88vw] max-w-3xl flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-2xl">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <SettingsIcon className="size-4 text-primary" />
          <span className="font-mono text-sm font-semibold">Settings</span>
          {dirty && (
            <span className="rounded bg-yellow-500/15 px-1.5 py-0.5 font-mono text-[10px] text-yellow-500">
              unsaved
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={!dirty || saving}
              className="flex items-center gap-1 rounded bg-primary px-3 py-1 font-mono text-xs text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
            >
              <Save className="size-3" />
              {saving ? "Saving..." : "Save"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </header>

        <div className="flex flex-1 overflow-hidden">
          <aside className="flex w-44 shrink-0 flex-col border-r border-border bg-card/30 p-1">
            {(
              [
                ["appearance", "Appearance"],
                ["behavior", "Behavior"],
                ["mailbox", "Mailbox"],
                ["remote", "Remote (phone)"],
                ["mcp", "MCP Server"],
                ["ai", "AI Providers"],
                ["advanced", "Advanced"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                className={cn(
                  "rounded px-3 py-1.5 text-left font-mono text-xs",
                  section === id
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </aside>

          <section className="flex-1 overflow-y-auto p-4">
            {section === "appearance" && (
              <div className="flex flex-col gap-4">
                <Field
                  label="Theme"
                  hint="Terminal color scheme. Applies live to all panes."
                  icon={<Palette className="size-3" />}
                >
                  <select
                    value={draft.themeName}
                    onChange={(e) => update("themeName", e.target.value)}
                    className="w-56 rounded bg-secondary px-2 py-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
                  >
                    {THEMES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Theme preview"
                  hint="Each color shows how that ANSI slot will render."
                >
                  <ThemePreview themeId={draft.themeName} />
                </Field>
                <Field
                  label="Font size"
                  hint="Terminal font size in pixels. Applies live to all panes."
                >
                  <input
                    type="number"
                    min={8}
                    max={32}
                    value={draft.fontSize}
                    onChange={(e) =>
                      update("fontSize", Number(e.target.value) || 13)
                    }
                    className="w-24 rounded bg-secondary px-2 py-1 font-mono text-sm outline-none focus:ring-1 focus:ring-primary"
                  />
                </Field>
              </div>
            )}

            {section === "behavior" && (
              <div className="flex flex-col gap-4">
                <Field
                  label="Default working directory"
                  hint="New tabs open in this directory. Leave empty to use home."
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={draft.defaultCwd ?? ""}
                      onChange={(e) =>
                        update("defaultCwd", e.target.value || null)
                      }
                      placeholder="e.g. C:\Users\you\projects (leave empty for home)"
                      className="w-full rounded bg-secondary px-2 py-1 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
                    />
                    <button
                      type="button"
                      onClick={handleBrowseCwd}
                      className="flex shrink-0 items-center gap-1.5 rounded bg-secondary px-3 py-1 font-mono text-xs hover:bg-accent"
                    >
                      <FolderOpen className="size-3.5" />
                      Browse
                    </button>
                  </div>
                </Field>
                <Field
                  label="Scrollback lines"
                  hint="Maximum lines kept in xterm scrollback per pane."
                >
                  <input
                    type="number"
                    min={100}
                    max={50000}
                    step={100}
                    value={draft.scrollback}
                    onChange={(e) =>
                      update("scrollback", Number(e.target.value) || 2000)
                    }
                    className="w-32 rounded bg-secondary px-2 py-1 font-mono text-sm outline-none focus:ring-1 focus:ring-primary"
                  />
                </Field>
                <Field
                  label="Plan-usage alert (%)"
                  hint="Pop an OS notification when Claude or Codex plan usage crosses this percentage. Set 0 to turn off. Shown in the Plan usage widget below the cost tracker."
                >
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    value={draft.usageAlertPercent}
                    onChange={(e) =>
                      update(
                        "usageAlertPercent",
                        Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                      )
                    }
                    className="w-24 rounded bg-secondary px-2 py-1 font-mono text-sm outline-none focus:ring-1 focus:ring-primary"
                  />
                </Field>
                <Field
                  label="Pengingat pagi (Kerjaan)"
                  hint="Sekali sehari, toast OS: 'N task hari ini, M nunggak'. Notifnya cuma jalan kalau wmux lagi nyala — kalau baru dibuka lewat jam ini dan belum kekirim hari itu, dikirim sekali pas start."
                >
                  <label className="flex w-fit cursor-pointer items-center gap-2 rounded bg-secondary px-3 py-1.5 font-mono text-xs">
                    <input
                      type="checkbox"
                      checked={draft.kerjaanReminderEnabled}
                      onChange={(e) =>
                        update("kerjaanReminderEnabled", e.target.checked)
                      }
                    />
                    Nyalakan pengingat
                  </label>
                  <input
                    type="time"
                    value={draft.kerjaanReminderTime}
                    // Kosongin satu segmen aja bikin value jadi "" — jangan
                    // ditulis ke draft, nanti jam tersimpan ketimpa di tengah
                    // pengetikan. Diamkan: state tetap, DOM biarin apa adanya.
                    onChange={(e) => {
                      if (e.target.value)
                        update("kerjaanReminderTime", e.target.value);
                    }}
                    className="mt-2 w-32 rounded bg-secondary px-2 py-1 font-mono text-sm outline-none focus:ring-1 focus:ring-primary"
                  />
                </Field>
              </div>
            )}

            {section === "mailbox" && (
              <div className="flex flex-col gap-4">
                <Field
                  label="Mention keywords"
                  hint="Comma-separated patterns. When matched in ANY pane's output, fires an OS toast notification + brings the matching tab to focus on click. Each entry is treated as a case-insensitive regex; invalid regex falls back to literal. Throttled 1 toast per tab per 5s."
                >
                  <input
                    type="text"
                    value={draft.mentionKeywords.join(", ")}
                    onChange={(e) =>
                      update(
                        "mentionKeywords",
                        e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      )
                    }
                    placeholder="@hafizh, URGENT, BUILD FAILED, ATTENTION"
                    className="w-full rounded bg-secondary px-2 py-1 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
                  />
                </Field>
                <div className="rounded border border-border/40 bg-card/40 p-3 font-mono text-[11px] text-muted-foreground">
                  <p className="mb-1 text-foreground">Mailbox channels</p>
                  <p>
                    Channels live in{" "}
                    <code className="text-foreground">
                      %APPDATA%\wmux\mailbox\
                    </code>{" "}
                    as JSONL files. Press <kbd>Ctrl+Shift+M</kbd> to open the
                    panel.
                  </p>
                </div>
              </div>
            )}

            {section === "remote" && (
              <div className="flex flex-col gap-4">
                <Field
                  label="Access wmux from your phone"
                  hint="Control the terminal sessions running on this machine from your phone, over your private Tailscale network. Anything you type is injected into the real session here."
                  icon={<Smartphone className="size-3" />}
                >
                  <label className="flex w-fit cursor-pointer items-center gap-2 rounded bg-secondary px-3 py-1.5 font-mono text-xs">
                    <input
                      type="checkbox"
                      checked={draft.remoteEnabled}
                      onChange={(e) =>
                        update("remoteEnabled", e.target.checked)
                      }
                    />
                    Enable remote access
                  </label>
                </Field>

                {!remoteInfo?.url && (
                  <div className="rounded border border-yellow-500/30 bg-yellow-500/10 p-3 font-mono text-[11px] text-yellow-200/90">
                    No Tailscale interface detected. Install Tailscale and sign
                    in on this machine, then reopen wmux — the phone URL will
                    appear here.
                  </div>
                )}

                {remoteInfo?.url && (
                  <Field
                    label="Phone URL"
                    hint="Open this in Safari on your iPhone (must be signed in to the same Tailscale account). Tap Share → Add to Home Screen for an app-like icon. The token in the URL is your secret — don't share it."
                  >
                    <div className="flex items-center gap-2">
                      <input
                        readOnly
                        value={remoteInfo.url}
                        onFocus={(e) => e.currentTarget.select()}
                        className="w-full rounded bg-secondary px-2 py-1 font-mono text-[11px] outline-none focus:ring-1 focus:ring-primary"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(
                              remoteInfo.url ?? "",
                            );
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1500);
                          } catch {
                            /* clipboard unavailable; URL is selectable */
                          }
                        }}
                        className="flex shrink-0 items-center gap-1.5 rounded bg-secondary px-3 py-1 font-mono text-xs hover:bg-accent"
                      >
                        <Copy className="size-3.5" />
                        {copied ? "Copied" : "Copy"}
                      </button>
                    </div>
                  </Field>
                )}

                <div className="rounded border border-border/40 bg-card/40 p-3 font-mono text-[11px] text-muted-foreground">
                  <p className="mb-1 text-foreground">How it works</p>
                  <p>
                    wmux runs a tiny web server bound only to your Tailscale IP
                    (not your WiFi/LAN), protected by a secret token. Your phone
                    sees each tab's live agent state and can type replies — sent
                    straight into the real session on this machine. Disable the
                    toggle above to shut it off instantly.
                  </p>
                </div>
              </div>
            )}

            {section === "mcp" && (
              <McpServerSection
                enabled={draft.mcpEnabled}
                onToggle={(v) => update("mcpEnabled", v)}
              />
            )}

            {section === "ai" && <AiProvidersSection />}

            {section === "advanced" && (
              <div className="flex flex-col gap-4">
                <Field
                  label="Data directory"
                  hint="Where wmux stores tabs, settings, and mailbox messages."
                >
                  <button
                    type="button"
                    onClick={handleOpenDataDir}
                    className="flex items-center gap-2 rounded bg-secondary px-3 py-1.5 font-mono text-xs hover:bg-accent"
                  >
                    <FolderOpen className="size-3.5" />
                    Open wmux data folder
                  </button>
                </Field>
                <div className="rounded border border-border/40 bg-card/40 p-3 font-mono text-[11px] text-muted-foreground">
                  <p className="mb-1 text-foreground">Manual edits</p>
                  <p>
                    Settings are saved to{" "}
                    <code className="text-foreground">
                      %APPDATA%\wmux\config.toml
                    </code>{" "}
                    — you can edit it directly. State (tabs, workspaces,
                    splits) lives in{" "}
                    <code className="text-foreground">state.json</code>.
                  </p>
                </div>
              </div>
            )}
          </section>
        </div>

        <footer className="flex items-center justify-between border-t border-border px-3 py-1.5 font-mono text-[10px] text-muted-foreground/60">
          <span>Ctrl+, to open · Esc to close</span>
          <span>
            {dirty
              ? "Click Save to write changes to config.toml"
              : "Settings synced"}
          </span>
        </footer>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  icon,
  children,
}: {
  label: string;
  hint?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex items-center gap-1.5 font-mono text-xs text-foreground">
        {icon && <span className="text-muted-foreground">{icon}</span>}
        {label}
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

function ThemePreview({ themeId }: { themeId: string }) {
  const t = THEMES.find((x) => x.id === themeId)?.theme;
  if (!t) return null;
  const slots: Array<[string, string | undefined]> = [
    ["bg", t.background],
    ["fg", t.foreground],
    ["red", t.red],
    ["green", t.green],
    ["yellow", t.yellow],
    ["blue", t.blue],
    ["magenta", t.magenta],
    ["cyan", t.cyan],
    ["br-blue", t.brightBlue],
    ["br-green", t.brightGreen],
  ];
  return (
    <div
      className="rounded border border-border p-3 font-mono text-[11px]"
      style={{ background: t.background, color: t.foreground }}
    >
      <div className="mb-2">
        <span style={{ color: t.green }}>$ </span>
        <span style={{ color: t.blue }}>echo </span>
        <span style={{ color: t.yellow }}>"hello, wmux"</span>
        <br />
        <span style={{ color: t.foreground }}>hello, wmux</span>
      </div>
      <div className="flex flex-wrap gap-1">
        {slots.map(([name, color]) => (
          <span
            key={name}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5"
            style={{
              background: color,
              color: name === "bg" ? t.foreground : t.background,
              border: name === "bg" ? `1px solid ${t.foreground}` : "none",
              fontSize: "10px",
            }}
            title={`${name}: ${color}`}
          >
            {name}
          </span>
        ))}
      </div>
    </div>
  );
}
