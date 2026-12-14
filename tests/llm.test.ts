import { describe, expect, test } from "bun:test";
import {
  autoTitle,
  lastAssistantIndex,
  newId,
  PROVIDER_PRESETS,
  toWireMessages,
  uniqueProviderId,
  type ChatMessage,
} from "@/lib/llm";

const msg = (role: ChatMessage["role"], content: string, extra: Partial<ChatMessage> = {}) =>
  ({ id: newId(), role, content, ...extra }) as ChatMessage;

describe("autoTitle", () => {
  test("first non-empty line, whitespace collapsed", () => {
    expect(autoTitle("\n\n  how   do I\tsort  \nsecond line")).toBe("how do I sort");
  });

  test("long text is cut with an ellipsis", () => {
    const t = autoTitle("a".repeat(100));
    expect(Array.from(t).length).toBe(48);
    expect(t.endsWith("…")).toBe(true);
  });

  test("never splits an emoji", () => {
    const t = autoTitle("😀".repeat(60));
    expect(t).toBe(`${"😀".repeat(47)}…`);
  });

  test("blank input falls back", () => {
    expect(autoTitle("   \n  ")).toBe("New chat");
  });
});

describe("toWireMessages", () => {
  test("system prompt first, then the conversation", () => {
    const out = toWireMessages({
      systemPrompt: "  be terse ",
      messages: [msg("user", "hi"), msg("assistant", "hello")],
    });
    expect(out).toEqual([
      { role: "system", content: "be terse" },
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
    ]);
  });

  test("blank system prompt omitted; failed and empty replies dropped with their question", () => {
    const out = toWireMessages({
      systemPrompt: " ",
      messages: [
        msg("user", "q1"),
        msg("assistant", "a1"),
        msg("user", "q2"),
        msg("assistant", "HTTP 401", { error: "HTTP 401" }),
        msg("user", "q3"),
        msg("assistant", ""), // Stop before the first token
        msg("user", "q4"), // the message being sent now
      ],
    });
    expect(out).toEqual([
      { role: "user", content: "q1" },
      { role: "assistant", content: "a1" },
      { role: "user", content: "q4" },
    ]);
  });

  test("roles always alternate: leftover same-role turns are merged", () => {
    const out = toWireMessages({
      systemPrompt: "sys",
      messages: [msg("user", "a"), msg("user", "  "), msg("user", "b"), msg("assistant", "c")],
    });
    expect(out).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "a\n\nb" },
      { role: "assistant", content: "c" },
    ]);
  });

  test("reasoning is never sent back as context", () => {
    const out = toWireMessages({
      systemPrompt: "",
      messages: [msg("assistant", "answer", { reasoning: "secret thoughts" })],
    });
    expect(out).toEqual([{ role: "assistant", content: "answer" }]);
  });
});

describe("uniqueProviderId", () => {
  test("slugs the name to the backend allowlist", () => {
    expect(uniqueProviderId("LM Studio", [])).toBe("lm-studio");
    expect(uniqueProviderId("  My..Server!! ", [])).toBe("my-server");
    expect(uniqueProviderId("日本", [])).toBe("provider");
  });

  test("suffixes on collision", () => {
    expect(uniqueProviderId("OpenRouter", ["openrouter"])).toBe("openrouter-2");
    expect(uniqueProviderId("OpenRouter", ["openrouter", "openrouter-2"])).toBe("openrouter-3");
  });

  test("every preset yields a valid id", () => {
    for (const p of PROVIDER_PRESETS) {
      expect(uniqueProviderId(p.label, [])).toMatch(/^[a-z0-9-]{1,64}$/);
    }
  });
});

describe("ids and regenerate target", () => {
  test("newId is file-name safe and unique", () => {
    const ids = new Set(Array.from({ length: 200 }, newId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]{1,64}$/);
  });

  test("lastAssistantIndex only when the last message is a reply", () => {
    expect(lastAssistantIndex([])).toBe(-1);
    expect(lastAssistantIndex([msg("user", "a")])).toBe(-1);
    expect(lastAssistantIndex([msg("user", "a"), msg("assistant", "b")])).toBe(1);
  });
});
