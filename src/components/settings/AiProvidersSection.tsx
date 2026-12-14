import { useEffect, useState } from "react";
import { KeyRound, Pencil, Plus, Trash2, Zap } from "lucide-react";
import {
  llmDeleteProvider,
  llmListModels,
  llmSaveProvider,
  type LlmProviderInfo,
} from "@/lib/tauri";
import { PROVIDER_PRESETS, uniqueProviderId } from "@/lib/llm";
import { useChatStore } from "@/stores/chatStore";

interface Draft {
  /** null = new provider (id derived from the name on save). */
  id: string | null;
  name: string;
  baseUrl: string;
  defaultModel: string;
  apiKey: string;
  removeKey: boolean;
  hasKey: boolean;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Settings → AI Providers. Saves straight to llm.toml + Credential Manager on
 * its own Save button — independent of the dialog's config.toml Save.
 */
export function AiProvidersSection() {
  const providers = useChatStore((s) => s.providers);
  const reload = useChatStore((s) => s.loadProviders);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    void reload();
  }, [reload]);

  const startNew = (presetLabel: string) => {
    const p = PROVIDER_PRESETS.find((x) => x.label === presetLabel);
    if (!p) return;
    setError(null);
    setDraft({
      id: null,
      name: p.label === "Custom" ? "" : p.label,
      baseUrl: p.baseUrl,
      defaultModel: p.defaultModel,
      apiKey: "",
      removeKey: false,
      hasKey: false,
    });
  };

  const startEdit = (p: LlmProviderInfo) => {
    setError(null);
    setDraft({
      id: p.id,
      name: p.name,
      baseUrl: p.baseUrl,
      defaultModel: p.defaultModel,
      apiKey: "",
      removeKey: false,
      hasKey: p.hasKey,
    });
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const id =
        draft.id ??
        uniqueProviderId(
          draft.name,
          providers.map((p) => p.id),
        );
      const key = draft.apiKey.trim() ? draft.apiKey.trim() : draft.removeKey ? "" : null;
      await llmSaveProvider(
        { id, name: draft.name, baseUrl: draft.baseUrl, defaultModel: draft.defaultModel },
        key,
      );
      setDraft(null);
      await reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setConfirmDelete(null);
    try {
      await llmDeleteProvider(id);
      await reload();
    } catch (e) {
      setError(errText(e));
    }
  };

  const test = async (id: string) => {
    setTests((t) => ({ ...t, [id]: "testing…" }));
    try {
      const models = await llmListModels(id);
      setTests((t) => ({ ...t, [id]: `OK — ${models.length} models` }));
    } catch (e) {
      setTests((t) => ({ ...t, [id]: `Failed: ${errText(e)}` }));
    }
  };

  const input =
    "w-full rounded bg-secondary px-2 py-1 font-mono text-xs outline-none focus:ring-1 focus:ring-primary";

  return (
    <div className="flex flex-col gap-4">
      <p className="font-mono text-[10px] text-muted-foreground/70">
        Any OpenAI-compatible endpoint. Open the chat with Ctrl+Shift+A. Providers are saved to{" "}
        <code className="text-foreground">%APPDATA%\wmux\llm.toml</code>; API keys go to Windows
        Credential Manager (never to a file, never back to the UI). Changes here save immediately.
      </p>

      <ul className="flex flex-col gap-1.5">
        {providers.length === 0 && (
          <li className="font-mono text-[11px] text-muted-foreground">No providers yet.</li>
        )}
        {providers.map((p) => (
          <li key={p.id} className="flex flex-col gap-1 rounded border border-border/60 bg-card/40 px-3 py-2">
            <div className="flex items-center gap-2 font-mono text-xs">
              <span className="text-foreground">{p.name}</span>
              <span className="truncate text-[10px] text-muted-foreground">{p.baseUrl}</span>
              <span
                className={
                  p.hasKey
                    ? "flex items-center gap-1 rounded bg-green-500/15 px-1.5 py-0.5 text-[10px] text-green-400"
                    : "rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground"
                }
              >
                {p.hasKey && <KeyRound className="size-2.5" />}
                {p.hasKey ? "key stored" : "no key"}
              </span>
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void test(p.id)}
                  title="Test: list models"
                  className="flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-[10px] hover:bg-accent"
                >
                  <Zap className="size-3" />
                  Test
                </button>
                <button
                  type="button"
                  onClick={() => startEdit(p)}
                  title="Edit"
                  aria-label="Edit"
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Pencil className="size-3" />
                </button>
                {confirmDelete === p.id ? (
                  <button
                    type="button"
                    onClick={() => void remove(p.id)}
                    onBlur={() => setConfirmDelete(null)}
                    autoFocus
                    className="rounded bg-destructive px-2 py-0.5 text-[10px] text-destructive-foreground"
                  >
                    Delete + forget key?
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(p.id)}
                    title="Delete"
                    aria-label="Delete"
                    className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive"
                  >
                    <Trash2 className="size-3" />
                  </button>
                )}
              </div>
            </div>
            {tests[p.id] && (
              <span className="break-words font-mono text-[10px] text-muted-foreground">
                {tests[p.id]}
              </span>
            )}
          </li>
        ))}
      </ul>

      {!draft && (
        <div className="flex items-center gap-2">
          <Plus className="size-3.5 text-muted-foreground" />
          <select
            value=""
            onChange={(e) => startNew(e.target.value)}
            className="w-56 rounded bg-secondary px-2 py-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
            aria-label="Add provider"
          >
            <option value="" disabled>
              Add provider…
            </option>
            {PROVIDER_PRESETS.map((p) => (
              <option key={p.label} value={p.label}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {draft && (
        <div className="flex flex-col gap-2 rounded border border-primary/40 bg-card/40 p-3 font-mono text-xs">
          <span className="text-foreground">{draft.id ? `Edit ${draft.name}` : "New provider"}</span>
          <label className="flex flex-col gap-1">
            Name
            <input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="My provider"
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            Base URL
            <input
              value={draft.baseUrl}
              onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
              placeholder="https://host/v1 (we append /chat/completions)"
              spellCheck={false}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            Default model
            <input
              value={draft.defaultModel}
              onChange={(e) => setDraft({ ...draft, defaultModel: e.target.value })}
              placeholder="optional — pick one in the chat"
              spellCheck={false}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            API key
            <input
              type="password"
              value={draft.apiKey}
              onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
              placeholder={
                draft.hasKey
                  ? "•••••• stored — leave blank to keep"
                  : "optional for local servers"
              }
              autoComplete="off"
              spellCheck={false}
              className={input}
            />
          </label>
          {draft.hasKey && (
            <label className="flex w-fit cursor-pointer items-center gap-2 text-[11px]">
              <input
                type="checkbox"
                checked={draft.removeKey}
                onChange={(e) => setDraft({ ...draft, removeKey: e.target.checked })}
              />
              Remove the stored key
            </label>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy || !draft.name.trim() || !draft.baseUrl.trim()}
              className="rounded bg-primary px-3 py-1 text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
            >
              {busy ? "Saving…" : "Save provider"}
            </button>
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="rounded bg-secondary px-3 py-1 hover:bg-accent"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-1.5 font-mono text-[11px] text-destructive">
          {error}
        </div>
      )}
    </div>
  );
}
