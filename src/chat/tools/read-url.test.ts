import { describe, expect, it, vi } from "vitest";
import type { SecretStore } from "@app/platform";
import { createReadUrlTool } from "./read-url";
import type { ToolContext } from "./types";

function fakeSecrets(initial: Record<string, string>): SecretStore {
  const map = new Map(Object.entries(initial));
  return {
    set: async (k, v) => { map.set(k, v); },
    get: async (k) => map.get(k) ?? null,
    delete: async (k) => { map.delete(k); },
    has: async (k) => map.has(k),
  };
}

function ctx(signal?: AbortSignal): ToolContext {
  return { threadId: "t1", moduleId: null, signal: signal ?? new AbortController().signal, approval: { request: async () => true } };
}

describe("read_url", () => {
  it("fetches through Jina Reader and returns the markdown", async () => {
    const fetchFn = vi.fn(async () => new Response("# Hello\n\nBody", { status: 200 }));
    const tool = createReadUrlTool({ fetchFn: fetchFn as unknown as typeof fetch, secretStore: fakeSecrets({}) });
    const result = await tool.execute({ url: "https://example.com/post" }, ctx());
    expect(fetchFn).toHaveBeenCalledWith("https://r.jina.ai/https://example.com/post", expect.anything());
    expect(result).toEqual({ text: "# Hello\n\nBody", isError: false, sources: [{ url: "https://example.com/post" }] });
  });

  it("sends the Jina key as a Bearer header when one is stored", async () => {
    const fetchFn = vi.fn(async () => new Response("ok", { status: 200 }));
    const tool = createReadUrlTool({ fetchFn: fetchFn as unknown as typeof fetch, secretStore: fakeSecrets({ jina: "jina_1" }) });
    await tool.execute({ url: "https://example.com" }, ctx());
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer jina_1");
  });

  it("truncates at 12000 chars and notes it", async () => {
    const long = "x".repeat(20_000);
    const tool = createReadUrlTool({ fetchFn: vi.fn(async () => new Response(long, { status: 200 })) as unknown as typeof fetch, secretStore: fakeSecrets({}) });
    const result = await tool.execute({ url: "https://example.com" }, ctx());
    expect(result.text.length).toBe(12_000 + "\n\n[truncated]".length);
    expect(result.text.endsWith("\n\n[truncated]")).toBe(true);
  });

  it("refuses non-http(s) URLs without fetching", async () => {
    const fetchFn = vi.fn();
    const tool = createReadUrlTool({ fetchFn: fetchFn as unknown as typeof fetch, secretStore: fakeSecrets({}) });
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x"]) {
      const result = await tool.execute({ url }, ctx());
      expect(result.isError).toBe(true);
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("reports a non-2xx status as an error", async () => {
    const tool = createReadUrlTool({ fetchFn: vi.fn(async () => new Response("nope", { status: 404 })) as unknown as typeof fetch, secretStore: fakeSecrets({}) });
    const result = await tool.execute({ url: "https://example.com/missing" }, ctx());
    expect(result.isError).toBe(true);
    expect(result.text).toContain("404");
  });
});


