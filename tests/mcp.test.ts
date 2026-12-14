import { describe, expect, test } from "bun:test";
import { isWebUrl, maskToken, mcpAddCommand } from "@/lib/mcp";

describe("mcpAddCommand", () => {
  test("builds the claude mcp add line with the bearer header", () => {
    expect(mcpAddCommand("http://127.0.0.1:8474/mcp", "abc123")).toBe(
      'claude mcp add --transport http wmux http://127.0.0.1:8474/mcp --header "Authorization: Bearer abc123"',
    );
  });
});

describe("maskToken", () => {
  test("keeps only the ends of a long token", () => {
    const masked = maskToken("0123456789abcdef0123456789abcdef");
    expect(masked.startsWith("0123")).toBe(true);
    expect(masked.endsWith("cdef")).toBe(true);
    expect(masked).not.toContain("456789");
  });
  test("fully masks a short token", () => {
    expect(maskToken("abcd")).toBe("••••");
  });
});

describe("isWebUrl", () => {
  test("accepts http and https", () => {
    expect(isWebUrl("https://example.com/x?y=1")).toBe(true);
    expect(isWebUrl("http://localhost:3000")).toBe(true);
  });
  test("rejects other schemes and garbage", () => {
    expect(isWebUrl("file:///C:/Windows/win.ini")).toBe(false);
    expect(isWebUrl("javascript:alert(1)")).toBe(false);
    expect(isWebUrl("not a url")).toBe(false);
    expect(isWebUrl("")).toBe(false);
  });
});
