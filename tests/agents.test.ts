import { describe, expect, test } from "bun:test";
import { agentLabel } from "@/lib/agents";

describe("agentLabel", () => {
  test("maps every backend agent id", () => {
    expect(agentLabel("claude")).toBe("Claude");
    expect(agentLabel("codex")).toBe("Codex");
    expect(agentLabel("gemini")).toBe("Gemini");
    expect(agentLabel("opencode")).toBe("OpenCode");
  });

  test("passes unknown ids through", () => {
    expect(agentLabel("aider")).toBe("aider");
  });
});
