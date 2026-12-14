import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  llmCancel,
  llmChat,
  llmDeleteChat,
  llmListChats,
  llmListModels,
  llmListProviders,
  llmLoadChat,
  llmSaveChat,
  type ChatMeta,
  type LlmProviderInfo,
} from "@/lib/tauri";
import {
  autoTitle,
  lastAssistantIndex,
  newId,
  toWireMessages,
  type Chat,
  type ChatMessage,
} from "@/lib/llm";

type ChatSettings = Pick<Chat, "providerId" | "model" | "systemPrompt" | "temperature">;

interface ChatStore {
  providers: LlmProviderInfo[];
  /** Model ids fetched per provider (GET /models). */
  models: Record<string, string[]>;
  modelsError: Record<string, string>;
  chats: ChatMeta[];
  current: Chat | null;
  /** Non-null while a reply streams. */
  streamId: string | null;
  /** List/load/save failure shown above the thread. */
  error: string | null;
  // Persisted: what a new chat starts with.
  lastProviderId: string | null;
  lastModel: string;

  loadProviders: () => Promise<void>;
  loadModels: (providerId: string) => Promise<void>;
  loadChats: () => Promise<void>;
  newChat: () => void;
  openChat: (id: string) => Promise<void>;
  deleteChat: (id: string) => Promise<void>;
  updateCurrent: (patch: Partial<ChatSettings>) => void;
  send: (text: string) => Promise<void>;
  regenerate: () => Promise<void>;
  stop: () => void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ponytail: while a reply streams, switching / creating / deleting chats is
// disabled (UI + store guards on `streamId`) instead of tracking several live
// streams. `send`/`regenerate` claim `streamId` synchronously, before any
// await, so there is no unlocked window; patches are still pinned to the chat
// id as a backstop. Closing the overlay is fine: the stream lives in this
// store, not in the component.
export const useChatStore = create<ChatStore>()(
  persist(
    (set, get) => {
      const blankChat = (): Chat => {
        const { providers, lastProviderId, lastModel } = get();
        const provider =
          providers.find((p) => p.id === lastProviderId) ?? providers[0] ?? null;
        const model =
          provider && provider.id === lastProviderId && lastModel
            ? lastModel
            : (provider?.defaultModel ?? "");
        const now = Date.now();
        return {
          id: newId(),
          title: "New chat",
          createdAt: now,
          updatedAt: now,
          providerId: provider?.id ?? null,
          model,
          systemPrompt: "",
          temperature: null,
          messages: [],
        };
      };

      /** Write to disk and keep the sidebar list in sync. Never throws. */
      const save = async (chat: Chat) => {
        set((s) => ({
          chats: [
            { id: chat.id, title: chat.title, updatedAt: chat.updatedAt },
            ...s.chats.filter((c) => c.id !== chat.id),
          ],
        }));
        try {
          await llmSaveChat(chat);
        } catch (e) {
          set({ error: `Save chat failed: ${errText(e)}` });
        }
      };

      /** Patch the last message of `chatId` — never of whatever chat is open now. */
      const patchLast = (chatId: string, fn: (m: ChatMessage) => ChatMessage) =>
        set((s) => {
          const c = s.current;
          const last = c?.messages[c.messages.length - 1];
          if (!c || c.id !== chatId || !last) return {};
          return { current: { ...c, messages: [...c.messages.slice(0, -1), fn(last)] } };
        });

      /** Stream id whose Stop was pressed before the backend registered it. */
      let stopped: string | null = null;

      /**
       * Streams into the trailing (empty) assistant message of `chat`, which the
       * caller already put in `current` together with `streamId`.
       */
      const runStream = async (chat: Chat, streamId: string, providerId: string) => {
        const patch = (fn: (m: ChatMessage) => ChatMessage) => patchLast(chat.id, fn);

        // Deltas can arrive hundreds per second; re-rendering markdown for each
        // one is wasteful. Buffer and flush at most every 50 ms.
        let text = "";
        let reasoning = "";
        let timer: ReturnType<typeof setTimeout> | null = null;
        const flush = () => {
          if (timer) clearTimeout(timer);
          timer = null;
          if (!text && !reasoning) return;
          const t = text;
          const r = reasoning;
          text = "";
          reasoning = "";
          patch((m) => ({
            ...m,
            content: m.content + t,
            ...(r ? { reasoning: (m.reasoning ?? "") + r } : {}),
          }));
        };
        const schedule = () => {
          if (!timer) timer = setTimeout(flush, 50);
        };

        try {
          // Stop pressed while the chat was being saved: the backend never saw
          // this stream, so its cancel was a no-op — just don't start it.
          if (stopped !== streamId) {
            await llmChat(
              {
                streamId,
                providerId,
                model: chat.model.trim(),
                messages: toWireMessages({
                  systemPrompt: chat.systemPrompt,
                  messages: chat.messages.slice(0, -1),
                }),
                temperature: chat.temperature,
                maxTokens: null,
              },
              (e) => {
                if (e.type === "delta") {
                  text += e.text;
                  schedule();
                } else if (e.type === "reasoning") {
                  reasoning += e.text;
                  schedule();
                } else if (e.type === "done") {
                  flush();
                  const usage = e.usage;
                  if (usage) patch((m) => ({ ...m, usage }));
                } else {
                  flush();
                  patch((m) => ({ ...m, error: e.message }));
                }
              },
            );
          }
        } catch (e) {
          patch((m) => ({ ...m, error: errText(e) }));
        }
        flush();
        stopped = null;
        set({ streamId: null });
        const done = get().current;
        if (done?.id === chat.id) await save({ ...done, updatedAt: Date.now() });
      };

      return {
        providers: [],
        models: {},
        modelsError: {},
        chats: [],
        current: null,
        streamId: null,
        error: null,
        lastProviderId: null,
        lastModel: "",

        loadProviders: async () => {
          try {
            const providers = await llmListProviders();
            set({ providers });
            const cur = get().current;
            if (!cur) {
              set({ current: blankChat() });
            } else if (!cur.providerId || !providers.some((p) => p.id === cur.providerId)) {
              // Provider deleted (or none yet): fall back so Send can work.
              const p = providers[0];
              if (p) get().updateCurrent({ providerId: p.id, model: cur.model || p.defaultModel });
            }
          } catch (e) {
            set({ error: `Load providers failed: ${errText(e)}` });
          }
        },

        loadModels: async (providerId) => {
          try {
            const ids = await llmListModels(providerId);
            set((s) => {
              const modelsError = { ...s.modelsError };
              delete modelsError[providerId];
              return { models: { ...s.models, [providerId]: ids }, modelsError };
            });
          } catch (e) {
            set((s) => ({ modelsError: { ...s.modelsError, [providerId]: errText(e) } }));
          }
        },

        loadChats: async () => {
          try {
            set({ chats: await llmListChats() });
          } catch (e) {
            set({ error: `Load chats failed: ${errText(e)}` });
          }
        },

        newChat: () => {
          if (get().streamId) return;
          set({ current: blankChat(), error: null });
        },

        openChat: async (id) => {
          if (get().streamId) return;
          try {
            const chat = await llmLoadChat(id);
            // A send started while this load was in flight owns `current` now.
            if (get().streamId) return;
            if (!chat) {
              set((s) => ({ chats: s.chats.filter((c) => c.id !== id) }));
              return;
            }
            set({ current: chat, error: null });
          } catch (e) {
            set({ error: `Open chat failed: ${errText(e)}` });
          }
        },

        deleteChat: async (id) => {
          if (get().streamId) return;
          try {
            await llmDeleteChat(id);
            set((s) => ({ chats: s.chats.filter((c) => c.id !== id) }));
            if (get().current?.id === id) set({ current: blankChat() });
          } catch (e) {
            set({ error: `Delete chat failed: ${errText(e)}` });
          }
        },

        updateCurrent: (patch) => {
          const cur = get().current;
          if (!cur) return;
          const next = { ...cur, ...patch };
          set({
            current: next,
            ...(patch.providerId !== undefined ? { lastProviderId: patch.providerId } : {}),
            ...(patch.model !== undefined ? { lastModel: patch.model } : {}),
          });
          // A chat exists on disk once it has a message; keep its settings too.
          if (next.messages.length > 0 && !get().streamId) void save(next);
        },

        send: async (text) => {
          const cur = get().current;
          if (!cur || get().streamId || !text.trim()) return;
          if (!cur.providerId || !cur.model.trim()) {
            set({ error: "Pick a provider and a model first." });
            return;
          }
          const now = Date.now();
          const chat: Chat = {
            ...cur,
            title: cur.messages.length === 0 ? autoTitle(text) : cur.title,
            updatedAt: now,
            messages: [
              ...cur.messages,
              { id: newId(), role: "user", content: text },
              { id: newId(), role: "assistant", content: "", model: cur.model.trim() },
            ],
          };
          // Claim the stream before the first await: from here on the UI is
          // locked and nothing else can replace `current`.
          const streamId = newId();
          set({ current: chat, streamId, error: null });
          await save(chat);
          await runStream(chat, streamId, cur.providerId);
        },

        regenerate: async () => {
          const cur = get().current;
          if (!cur || get().streamId) return;
          const i = lastAssistantIndex(cur.messages);
          if (i < 0 || !cur.providerId || !cur.model.trim()) return;
          const chat: Chat = {
            ...cur,
            messages: [
              ...cur.messages.slice(0, i),
              { id: newId(), role: "assistant", content: "", model: cur.model.trim() },
            ],
          };
          const streamId = newId();
          set({ current: chat, streamId, error: null });
          await runStream(chat, streamId, cur.providerId);
        },

        stop: () => {
          const id = get().streamId;
          if (!id) return;
          stopped = id;
          void llmCancel(id).catch(() => {});
        },
      };
    },
    {
      name: "wmux-chat",
      partialize: (s) => ({ lastProviderId: s.lastProviderId, lastModel: s.lastModel }),
    },
  ),
);
