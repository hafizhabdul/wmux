// AI chat: pure helpers + the on-disk chat shape. No Tauri imports here so
// `bun test` can load it directly.

export type WireRole = "system" | "user" | "assistant";

export interface WireMessage {
  role: WireRole;
  content: string;
}

/** OpenAI `usage` object, passed through verbatim from the last stream chunk. */
export interface LlmUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  /** Set when the request failed; such a reply is never sent back as context. */
  error?: string;
  model?: string;
  usage?: LlmUsage;
}

/** One file in %APPDATA%\wmux\chats\<id>.json. Rust only reads id/title/updatedAt. */
export interface Chat {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  providerId: string | null;
  model: string;
  systemPrompt: string;
  /** null = let the provider decide. */
  temperature: number | null;
  messages: ChatMessage[];
}

export interface ProviderPreset {
  label: string;
  baseUrl: string;
  defaultModel: string;
  /** Local servers run without a key. */
  needsKey: boolean;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openrouter/auto",
    needsKey: true,
  },
  {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    needsKey: true,
  },
  {
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    needsKey: true,
  },
  {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    needsKey: true,
  },
  {
    label: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "",
    needsKey: false,
  },
  {
    label: "LM Studio",
    baseUrl: "http://localhost:1234/v1",
    defaultModel: "",
    needsKey: false,
  },
  { label: "Custom", baseUrl: "", defaultModel: "", needsKey: false },
];

const TITLE_MAX = 48;

/** Chat title from the first user message: first non-empty line, whitespace collapsed. */
export function autoTitle(text: string): string {
  const line =
    text
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .find((l) => l.length > 0) ?? "";
  if (!line) return "New chat";
  const chars = Array.from(line); // never cut an emoji / surrogate pair in half
  return chars.length > TITLE_MAX
    ? `${chars.slice(0, TITLE_MAX - 1).join("").trimEnd()}…`
    : line;
}

/**
 * Request context: system prompt first (if any), then the conversation. Failed
 * or empty replies are dropped — resending an error string as if the model had
 * said it would poison the next answer — together with the question they
 * failed to answer, so roles still alternate user/assistant (llama.cpp / LM
 * Studio chat templates and deepseek-reasoner reject two user turns in a row).
 */
export function toWireMessages(
  chat: Pick<Chat, "systemPrompt" | "messages">,
): WireMessage[] {
  const out: WireMessage[] = [];
  const sys = chat.systemPrompt.trim();
  if (sys) out.push({ role: "system", content: sys });
  for (const m of chat.messages) {
    if (m.role === "assistant" && (m.error || !m.content.trim())) {
      if (out[out.length - 1]?.role === "user") out.pop();
      continue;
    }
    if (!m.content.trim()) continue;
    // Backstop for histories that still have two same-role turns in a row.
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role) prev.content += `\n\n${m.content}`;
    else out.push({ role: m.role, content: m.content });
  }
  return out;
}

/**
 * Provider id from its display name. It becomes a file key and the Credential
 * Manager user name, so it must match the backend allowlist: [a-z0-9-], ≤ 64.
 */
export function uniqueProviderId(name: string, existing: readonly string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "provider";
  if (!existing.includes(base)) return base;
  for (let n = 2; ; n++) {
    const id = `${base}-${n}`;
    if (!existing.includes(id)) return id;
  }
}

/** Ids for chats/messages/streams: base36 time + random, safe for file names. */
export function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Index of the last message if it is an assistant reply (regenerate target). */
export function lastAssistantIndex(messages: readonly ChatMessage[]): number {
  const i = messages.length - 1;
  return i >= 0 && messages[i]?.role === "assistant" ? i : -1;
}
