import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Brain,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useOverlay } from "@/hooks/useOverlay";
import { useChatStore } from "@/stores/chatStore";
import { useActivityBarStore } from "@/stores/activityBarStore";
import { lastAssistantIndex, type ChatMessage } from "@/lib/llm";
import { cn } from "@/lib/utils";
import { CopyButton, Markdown } from "./Markdown";

export function ChatView() {
  // MUST be unconditional and first: the native browser webview paints ON TOP
  // of the DOM; this hides it while the overlay is up (see KerjaanView).
  useOverlay(true);
  const providers = useChatStore((s) => s.providers);
  const chats = useChatStore((s) => s.chats);
  const current = useChatStore((s) => s.current);
  const streaming = useChatStore((s) => s.streamId !== null);
  const error = useChatStore((s) => s.error);

  useEffect(() => {
    const s = useChatStore.getState();
    void s.loadProviders();
    void s.loadChats();
  }, []);

  return (
    <div className="absolute inset-0 z-30 flex bg-background">
      <aside className="flex w-56 shrink-0 flex-col border-r border-border bg-card/30">
        <div className="flex items-center gap-1 border-b border-border p-2">
          <button
            type="button"
            onClick={() => useChatStore.getState().newChat()}
            disabled={streaming}
            className="flex flex-1 items-center gap-2 rounded bg-secondary px-2 py-1.5 font-mono text-xs hover:bg-accent disabled:opacity-40"
          >
            <MessageSquarePlus className="size-3.5" />
            New chat
          </button>
        </div>
        <ul className="flex-1 overflow-y-auto p-1">
          {chats.length === 0 && (
            <li className="px-2 py-3 font-mono text-[10px] text-muted-foreground/60">
              No saved chats yet.
            </li>
          )}
          {chats.map((c) => (
            <li key={c.id} className="group relative">
              <button
                type="button"
                disabled={streaming}
                onClick={() => void useChatStore.getState().openChat(c.id)}
                title={c.title}
                className={cn(
                  "w-full truncate rounded px-2 py-1.5 pr-7 text-left font-mono text-xs disabled:cursor-not-allowed",
                  current?.id === c.id
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                {c.title || "Untitled"}
              </button>
              <button
                type="button"
                disabled={streaming}
                onClick={() => void useChatStore.getState().deleteChat(c.id)}
                title="Delete chat"
                aria-label="Delete chat"
                className="absolute right-1 top-1/2 hidden -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-destructive group-hover:block disabled:hidden"
              >
                <Trash2 className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <ChatHeader />
        {providers.length === 0 ? (
          <NoProviders />
        ) : (
          <Thread messages={current?.messages ?? []} streaming={streaming} />
        )}
        {error && (
          <div className="mx-auto mb-2 w-full max-w-3xl px-4">
            <div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-1.5 font-mono text-[11px] text-destructive">
              {error}
            </div>
          </div>
        )}
        <Composer disabled={providers.length === 0} streaming={streaming} />
      </section>
    </div>
  );
}

function ChatHeader() {
  const providers = useChatStore((s) => s.providers);
  const current = useChatStore((s) => s.current);
  const models = useChatStore((s) => s.models);
  const modelsError = useChatStore((s) => s.modelsError);
  const updateCurrent = useChatStore((s) => s.updateCurrent);
  const loadModels = useChatStore((s) => s.loadModels);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const providerId = current?.providerId ?? null;

  // Fetch the model list once per provider (cached in the store).
  useEffect(() => {
    if (providerId && !models[providerId] && !modelsError[providerId]) void loadModels(providerId);
  }, [providerId, models, modelsError, loadModels]);

  const modelList = providerId ? (models[providerId] ?? []) : [];
  const listId = "wmux-chat-models";

  return (
    <header className="relative flex items-center gap-2 border-b border-border px-3 py-2">
      <select
        value={providerId ?? ""}
        onChange={(e) => {
          const p = providers.find((x) => x.id === e.target.value);
          if (p) updateCurrent({ providerId: p.id, model: p.defaultModel });
        }}
        disabled={providers.length === 0}
        className="rounded bg-secondary px-2 py-1 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
        aria-label="Provider"
      >
        {providers.length === 0 && <option value="">No provider</option>}
        {providers.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {/* Free text + suggestions: any model id works, fetched ones autocomplete. */}
      <input
        list={listId}
        value={current?.model ?? ""}
        onChange={(e) => updateCurrent({ model: e.target.value })}
        placeholder="model id"
        spellCheck={false}
        className="w-72 min-w-0 rounded bg-secondary px-2 py-1 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
        aria-label="Model"
      />
      <datalist id={listId}>
        {modelList.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <button
        type="button"
        onClick={() => providerId && void loadModels(providerId)}
        disabled={!providerId}
        title={
          providerId && modelsError[providerId]
            ? `Model list failed: ${modelsError[providerId]}`
            : `Refresh model list (${modelList.length})`
        }
        className={cn(
          "rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40",
          providerId && modelsError[providerId] && "text-destructive",
        )}
      >
        <RefreshCw className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setSettingsOpen((v) => !v)}
        title="System prompt & temperature"
        aria-pressed={settingsOpen}
        className={cn(
          "rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground",
          settingsOpen && "bg-accent text-foreground",
        )}
      >
        <SlidersHorizontal className="size-3.5" />
      </button>
      <span className="ml-2 truncate font-mono text-[11px] text-muted-foreground">
        {current?.title}
      </span>
      <button
        type="button"
        onClick={() => useActivityBarStore.getState().setChat(false)}
        title="Close (Ctrl+Shift+A)"
        aria-label="Close AI chat"
        className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
      {settingsOpen && current && (
        // Keyed per chat: the prompt draft is local state and must never be
        // carried over (and saved) into another chat.
        <SettingsPopover key={current.id} onClose={() => setSettingsOpen(false)} />
      )}
    </header>
  );
}

function SettingsPopover({ onClose }: { onClose: () => void }) {
  const current = useChatStore((s) => s.current);
  const updateCurrent = useChatStore((s) => s.updateCurrent);
  // Local draft for the prompt: saving to disk on every keystroke is wasteful.
  const [prompt, setPrompt] = useState(current?.systemPrompt ?? "");
  const draft = useRef(prompt);
  const chatId = useRef(current?.id);

  // Writes the draft into the chat it was typed for, and only that chat.
  const commit = useCallback(() => {
    const c = useChatStore.getState().current;
    if (c && c.id === chatId.current && draft.current !== c.systemPrompt) {
      useChatStore.getState().updateCurrent({ systemPrompt: draft.current });
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        commit();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commit, onClose]);

  // Unmount without a blur (overlay closed by Ctrl+Shift+A while typing).
  useEffect(() => commit, [commit]);

  if (!current) return null;

  return (
    <div className="absolute left-3 top-full z-10 mt-1 flex w-96 flex-col gap-3 rounded-lg border border-border bg-popover p-3 shadow-2xl">
      <label className="flex flex-col gap-1 font-mono text-xs">
        System prompt
        <textarea
          value={prompt}
          onChange={(e) => {
            draft.current = e.target.value;
            setPrompt(e.target.value);
          }}
          onBlur={commit}
          rows={5}
          placeholder="You are a helpful assistant."
          className="resize-y rounded bg-secondary px-2 py-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-primary"
        />
      </label>
      <label className="flex flex-col gap-1 font-mono text-xs">
        <span>
          Temperature{" "}
          <span className="text-muted-foreground">
            {current.temperature === null ? "(provider default)" : current.temperature.toFixed(1)}
          </span>
        </span>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={2}
            step={0.1}
            value={current.temperature ?? 1}
            onChange={(e) => updateCurrent({ temperature: Number(e.target.value) })}
            className="flex-1"
          />
          <button
            type="button"
            onClick={() => updateCurrent({ temperature: null })}
            disabled={current.temperature === null}
            className="rounded bg-secondary px-2 py-0.5 text-[10px] hover:bg-accent disabled:opacity-40"
          >
            Default
          </button>
        </div>
      </label>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => {
            commit();
            onClose();
          }}
          className="rounded bg-primary px-3 py-1 font-mono text-xs text-primary-foreground hover:bg-primary/90"
        >
          Done
        </button>
      </div>
    </div>
  );
}

function NoProviders() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 font-mono text-xs text-muted-foreground">
      <p>No AI provider yet.</p>
      <p className="max-w-sm text-center text-[11px] text-muted-foreground/70">
        Add OpenRouter, OpenAI, Groq, DeepSeek, or a local server (Ollama, LM Studio). Your API key
        is stored in Windows Credential Manager.
      </p>
      <button
        type="button"
        onClick={() =>
          window.dispatchEvent(new CustomEvent("wmux:open-settings", { detail: "ai" }))
        }
        className="rounded bg-primary px-3 py-1.5 text-primary-foreground hover:bg-primary/90"
      >
        Settings → AI Providers
      </button>
    </div>
  );
}

function Thread({ messages, streaming }: { messages: ChatMessage[]; streaming: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastIdx = lastAssistantIndex(messages);

  // Follow the stream only while the user is at the bottom; scrolling up to
  // read stops the auto-scroll until they come back down.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  return (
    <div
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className="flex-1 overflow-y-auto"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
        {messages.length === 0 && (
          <p className="mt-20 text-center font-mono text-xs text-muted-foreground/60">
            Ask anything. Enter to send, Shift+Enter for a new line.
          </p>
        )}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={m.id} className="group flex flex-col items-end gap-1">
              <div
                className="max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-secondary px-3 py-2 text-sm"
                style={{ userSelect: "text" }}
              >
                {m.content}
              </div>
              <div className="opacity-0 transition-opacity group-hover:opacity-100">
                <CopyButton text={m.content} />
              </div>
            </div>
          ) : (
            <AssistantMessage
              key={m.id}
              message={m}
              live={streaming && i === messages.length - 1}
              canRegenerate={!streaming && i === lastIdx}
            />
          ),
        )}
      </div>
    </div>
  );
}

function AssistantMessage({
  message: m,
  live,
  canRegenerate,
}: {
  message: ChatMessage;
  live: boolean;
  canRegenerate: boolean;
}) {
  const thinking = live && !m.content;
  return (
    <div className="group flex flex-col gap-1">
      {m.reasoning && (
        // Open while the model is still thinking, collapsed once it answers.
        <details open={thinking} className="rounded border border-border/60 bg-card/40 px-3 py-1.5">
          <summary className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <Brain className="size-3" />
            Reasoning
          </summary>
          <div
            className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-muted-foreground"
            style={{ userSelect: "text" }}
          >
            {m.reasoning}
          </div>
        </details>
      )}
      <div style={{ userSelect: "text" }}>
        {m.content ? (
          <Markdown text={m.content} />
        ) : (
          live && <span className="font-mono text-xs text-muted-foreground animate-pulse">…</span>
        )}
      </div>
      {m.error && (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-1.5 font-mono text-[11px] text-destructive">
          {m.error}
        </div>
      )}
      {!live && (
        <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          {m.content && <CopyButton text={m.content} />}
          {canRegenerate && (
            <button
              type="button"
              onClick={() => void useChatStore.getState().regenerate()}
              title="Regenerate"
              aria-label="Regenerate"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <RotateCcw className="size-3.5" />
            </button>
          )}
          <span className="font-mono text-[10px] text-muted-foreground/60">
            {m.model}
            {m.usage?.total_tokens !== undefined && ` · ${m.usage.total_tokens} tok`}
          </span>
        </div>
      )}
    </div>
  );
}

function Composer({ disabled, streaming }: { disabled: boolean; streaming: boolean }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  // Grow with the content up to ~10 lines.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const send = () => {
    if (streaming || disabled || !text.trim()) return;
    const t = text;
    setText("");
    void useChatStore.getState().send(t);
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4">
      <div className="flex items-end gap-2 rounded-lg border border-border bg-card/60 p-2 focus-within:ring-1 focus-within:ring-primary">
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // isComposing: Enter that confirms an IME candidate must not send.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          rows={1}
          disabled={disabled}
          placeholder={disabled ? "Add a provider first" : "Message…"}
          className="max-h-[220px] flex-1 resize-none bg-transparent px-1 py-1 text-sm outline-none placeholder:text-muted-foreground"
        />
        {streaming ? (
          <button
            type="button"
            onClick={() => useChatStore.getState().stop()}
            title="Stop"
            aria-label="Stop"
            className="rounded bg-secondary p-1.5 text-foreground hover:bg-accent"
          >
            <Square className="size-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={send}
            disabled={disabled || !text.trim()}
            title="Send (Enter)"
            aria-label="Send"
            className="rounded bg-primary p-1.5 text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
          >
            <ArrowUp className="size-4" />
          </button>
        )}
      </div>
    </div>
  );
}
