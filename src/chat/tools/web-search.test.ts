import { describe, expect, it, vi } from "vitest";
import type { SecretStore } from "@app/platform";
import type { SettingsSync } from "@app/platform/settings-sync";
import { createWebSearchTool } from "./web-search";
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

function fakeSettings(values: Record<string, unknown>): SettingsSync {
  return {
    setSetting: async () => undefined,
    getSetting: async (key) => values[key] ?? null,
    upsertProgress: async () => undefined,
  };
}

function ctx(signal?: AbortSignal): ToolContext {
  return {
    threadId: "t1",
    moduleId: null,
    signal: signal ?? new AbortController().signal,
    approval: { request: async () => true },
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const tavilyResults = {
  results: [
    { title: "Attention Is All You Need", url: "https://arxiv.org/abs/1706.03762", content: "The dominant sequence transduction models…" },
    { title: "The Illustrated Transformer", url: "https://jalammar.github.io/illustrated-transformer/", content: "A visual guide." },
  ],
};

describe("web_search", () => {
  it("posts to Tavily with the engine-suffixed key and returns a numbered list with sources", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(200, tavilyResults));
    const tool = createWebSearchTool({
      fetchFn: fetchFn as unknown as typeof fetch,
      secretStore: fakeSecrets({ web_search_tavily: "tvly-1" }),
      settings: fakeSettings({}),
    });
    const result = await tool.execute({ query: "attention transformer" }, ctx());
    expect(fetchFn).toHaveBeenCalledWith(
      "https://api.tavily.com/search",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ api_key: "tvly-1", query: "attention transformer", max_results: 5, include_answer: false });
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("1. Attention Is All You Need — https://arxiv.org/abs/1706.03762");
    expect(result.sources).toEqual([
      { title: "Attention Is All You Need", url: "https://arxiv.org/abs/1706.03762" },
      { title: "The Illustrated Transformer", url: "https://jalammar.github.io/illustrated-transformer/" },
    ]);
  });

  it("uses Brave when the engine setting says so and sends the subscription header", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(200, { web: { results: [{ title: "B", url: "https://b.example", description: "d" }] } }));
    const tool = createWebSearchTool({
      fetchFn: fetchFn as unknown as typeof fetch,
      secretStore: fakeSecrets({ web_search_brave: "brave-1" }),
      settings: fakeSettings({ web_search_engine: "brave" }),
    });
    const result = await tool.execute({ query: "q" }, ctx());
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("https://api.search.brave.com/res/v1/web/search?q=q");
    expect((init.headers as Record<string, string>)["X-Subscription-Token"]).toBe("brave-1");
    expect(result.sources?.[0]?.url).toBe("https://b.example");
  });

  it("uses SearXNG without a key when configured", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(200, { results: [{ title: "S", url: "https://s.example", content: "c" }] }));
    const tool = createWebSearchTool({
      fetchFn: fetchFn as unknown as typeof fetch,
      secretStore: fakeSecrets({}),
      settings: fakeSettings({ web_search_engine: "searxng", searxng_url: "http://localhost:8888" }),
    });
    await tool.execute({ query: "q" }, ctx());
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:8888/search?q=q&format=json");
    expect(init.headers).toBeUndefined();
  });

  it("clamps maxResults to 1..10", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(200, tavilyResults));
    const tool = createWebSearchTool({
      fetchFn: fetchFn as unknown as typeof fetch,
      secretStore: fakeSecrets({ web_search_tavily: "k" }),
      settings: fakeSettings({}),
    });
    await tool.execute({ query: "q", maxResults: 99 }, ctx());
    const body = JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as Record<string, unknown>;
    expect(body.max_results).toBe(10);
  });

  it("reports a classified auth error on 401 without leaking the key", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(401, { detail: "Incorrect API key provided: tvly-1" }));
    const tool = createWebSearchTool({
      fetchFn: fetchFn as unknown as typeof fetch,
      secretStore: fakeSecrets({ web_search_tavily: "tvly-1" }),
      settings: fakeSettings({}),
    });
    const result = await tool.execute({ query: "q" }, ctx());
    expect(result.isError).toBe(true);
    expect(result.text).toContain("auth");
    expect(result.text).not.toContain("tvly-1");
  });

  it("times out after 8s and reports Timed out", async () => {
    const fetchFn = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }));
    const tool = createWebSearchTool({
      fetchFn: fetchFn as unknown as typeof fetch,
      secretStore: fakeSecrets({ web_search_tavily: "k" }),
      settings: fakeSettings({}),
      timeoutMs: 50,
    });
    const result = await tool.execute({ query: "q" }, ctx());
    expect(result).toEqual({ isError: true, text: "Timed out" });
  });

  it("reports Cancelled when the caller aborts", async () => {
    const controller = new AbortController();
    const fetchFn = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }));
    const tool = createWebSearchTool({
      fetchFn: fetchFn as unknown as typeof fetch,
      secretStore: fakeSecrets({ web_search_tavily: "k" }),
      settings: fakeSettings({}),
    });
    const pending = tool.execute({ query: "q" }, ctx(controller.signal));
    controller.abort();
    expect(await pending).toEqual({ isError: true, text: "Cancelled" });
  });

  it("refuses to search without a key on a keyed engine", async () => {
    const tool = createWebSearchTool({
      fetchFn: vi.fn() as unknown as typeof fetch,
      secretStore: fakeSecrets({}),
      settings: fakeSettings({}),
    });
    const result = await tool.execute({ query: "q" }, ctx());
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/key/i);
  });
});
