import { describe, expect, it, vi } from "vitest";
import { ChatError } from "../errors";
import type { ProviderConfig } from "../types";
import { listModels } from "./discover";
import { presetById } from "./presets";

const config = (overrides: Partial<ProviderConfig> = {}): ProviderConfig => ({
  id: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "",
  enabled: true,
  ...overrides,
});

/** A fetch stand-in that answers from a queue and records every request it saw. */
function fakeFetch(...responses: Array<{ status: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const next = responses.shift();
    if (!next) throw new Error("fakeFetch: no response queued");
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const header = (init: RequestInit | undefined, name: string) => {
  const headers = new Headers(init?.headers);
  return headers.get(name);
};

describe("listModels — openai protocol", () => {
  it("lists data[].id and drops non-chat models through keepChatModel", async () => {
    const { fetchFn, calls } = fakeFetch({
      status: 200,
      body: { object: "list", data: [{ id: "gpt-5.6-terra" }, { id: "text-embedding-3-large" }, { id: "whisper-1" }, { id: "gpt-6-astra" }] },
    });
    const models = await listModels(presetById("openai")!, config(), "sk-1", fetchFn);
    expect(models.map((m) => m.id)).toEqual(["gpt-5.6-terra", "gpt-6-astra"]);
    expect(models[0]).toEqual({ id: "gpt-5.6-terra", displayName: "gpt-5.6-terra" });
    expect(calls[0].url).toBe("https://api.openai.com/v1/models");
    expect(header(calls[0].init, "authorization")).toBe("Bearer sk-1");
  });

  it("sends no Authorization header when the preset needs no key", async () => {
    const { fetchFn, calls } = fakeFetch({ status: 200, body: { data: [{ id: "llama3.2:latest" }] } });
    const models = await listModels(presetById("ollama")!, config({ id: "ollama", baseUrl: "http://localhost:11434/v1" }), null, fetchFn);
    expect(models).toEqual([{ id: "llama3.2:latest", displayName: "llama3.2:latest" }]);
    expect(header(calls[0].init, "authorization")).toBeNull();
    expect(calls[0].url).toBe("http://localhost:11434/v1/models");
  });

  it("uses the config's base url and merges the preset's extra headers", async () => {
    const { fetchFn, calls } = fakeFetch({ status: 200, body: { data: [] } });
    await listModels(presetById("openrouter")!, config({ id: "openrouter", baseUrl: "https://openrouter.ai/api/v1" }), "k", fetchFn);
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/models");
    expect(header(calls[0].init, "http-referer")).toBe("https://github.com/Fazmin/AILearningGuide");
    expect(header(calls[0].init, "x-title")).toBe("Discover AI");
  });
});

describe("listModels — openrouter enrichment", () => {
  it("keeps context length, modalities, pricing and the tools flag", async () => {
    const { fetchFn } = fakeFetch({
      status: 200,
      body: {
        data: [
          {
            id: "openai/gpt-5.6-terra",
            name: "OpenAI: GPT-5.6 Terra",
            context_length: 400000,
            architecture: { modality: "text->text", input_modalities: ["text", "image"] },
            pricing: { prompt: "0.00000125", completion: "0.00001" },
            supported_parameters: ["tools", "reasoning", "structured_outputs"],
          },
          {
            id: "vendor/plain-model",
            context_length: 8192,
            supported_parameters: ["temperature"],
          },
        ],
      },
    });
    const models = await listModels(presetById("openrouter")!, config({ id: "openrouter", baseUrl: "https://openrouter.ai/api/v1" }), "k", fetchFn);
    expect(models[0]).toEqual({
      id: "openai/gpt-5.6-terra",
      displayName: "OpenAI: GPT-5.6 Terra",
      contextWindow: 400000,
      inputModalities: ["text", "image"],
      supportsTools: true,
      supportsReasoning: true,
      supportsStructuredOutput: true,
      pricing: { prompt: 0.00000125, completion: 0.00001 },
    });
    // A model with no tools/reasoning/structured/pricing entries gets no invented flags.
    expect(models[1]).toEqual({ id: "vendor/plain-model", displayName: "vendor/plain-model", contextWindow: 8192 });
    expect("supportsTools" in models[1]).toBe(false);
    expect("pricing" in models[1]).toBe(false);
  });

  it("does not enrich a non-openrouter compatible endpoint", async () => {
    const { fetchFn } = fakeFetch({
      status: 200,
      body: { data: [{ id: "m", context_length: 999, supported_parameters: ["tools"] }] },
    });
    const models = await listModels(presetById("compatible")!, config({ id: "compatible", baseUrl: "http://gw.local/v1" }), "k", fetchFn);
    expect(models).toEqual([{ id: "m", displayName: "m" }]);
  });
});

describe("listModels — anthropic protocol", () => {
  it("paginates with after_id while has_more and uses display_name", async () => {
    const { fetchFn, calls } = fakeFetch(
      { status: 200, body: { data: [{ id: "claude-fable-5-1", display_name: "Claude Fable 5.1" }], has_more: true, last_id: "claude-fable-5-1" } },
      { status: 200, body: { data: [{ id: "claude-sonnet-5", display_name: "Claude Sonnet 5" }], has_more: false, last_id: "claude-sonnet-5" } },
    );
    const models = await listModels(presetById("anthropic")!, config({ id: "anthropic", baseUrl: "https://api.anthropic.com/v1" }), "sk-ant", fetchFn);
    expect(models).toEqual([
      { id: "claude-fable-5-1", displayName: "Claude Fable 5.1" },
      { id: "claude-sonnet-5", displayName: "Claude Sonnet 5" },
    ]);
    expect(calls).toHaveLength(2);
    // Every page asks for the documented maximum (Anthropic defaults to 20); page two continues after the last id.
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/models?limit=100");
    expect(calls[1].url).toBe("https://api.anthropic.com/v1/models?limit=100&after_id=claude-fable-5-1");
    for (const call of calls) {
      expect(header(call.init, "x-api-key")).toBe("sk-ant");
      expect(header(call.init, "anthropic-version")).toBe("2023-06-01");
    }
  });

  it("falls back to id when display_name is absent", async () => {
    const { fetchFn } = fakeFetch({ status: 200, body: { data: [{ id: "claude-opus-5" }], has_more: false } });
    const models = await listModels(presetById("anthropic")!, config({ id: "anthropic" }), "k", fetchFn);
    expect(models).toEqual([{ id: "claude-opus-5", displayName: "claude-opus-5" }]);
  });
});

describe("listModels — google protocol", () => {
  it("strips the models/ prefix, maps token limits and keeps only generateContent models", async () => {
    const { fetchFn, calls } = fakeFetch({
      status: 200,
      body: {
        models: [
          {
            name: "models/gemini-3.8-flash",
            displayName: "Gemini 3.8 Flash",
            inputTokenLimit: 1048576,
            outputTokenLimit: 65536,
            supportedGenerationMethods: ["generateContent", "countTokens"],
          },
          { name: "models/embedding-001", displayName: "Embedding", supportedGenerationMethods: ["embedContent"] },
          { name: "models/text-bison", displayName: "Legacy", supportedGenerationMethods: ["generateText"] },
        ],
      },
    });
    const models = await listModels(presetById("google")!, config({ id: "google", baseUrl: "https://generativelanguage.googleapis.com/v1beta" }), "AIza", fetchFn);
    expect(models).toEqual([
      { id: "gemini-3.8-flash", displayName: "Gemini 3.8 Flash", contextWindow: 1048576, maxOutput: 65536 },
    ]);
    expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models");
    expect(header(calls[0].init, "x-goog-api-key")).toBe("AIza");
  });
});

describe("listModels — errors", () => {
  it("throws an auth ChatError on 401 with the key redacted", async () => {
    const { fetchFn } = fakeFetch({ status: 401, body: { error: { message: "Incorrect API key provided: sk-live-123" } } });
    const promise = listModels(presetById("openai")!, config(), "sk-live-123", fetchFn);
    await expect(promise).rejects.toBeInstanceOf(ChatError);
    await expect(promise).rejects.toMatchObject({ kind: "auth", status: 401, provider: "openai" });
    await expect(promise).rejects.not.toThrow(/sk-live-123/);
  });

  it("throws a network ChatError when fetch rejects", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(listModels(presetById("openai")!, config(), "k", fetchFn)).rejects.toMatchObject({ kind: "network" });
  });

  it("treats a malformed body as a server error rather than inventing models", async () => {
    const fetchFn = vi.fn(async () => new Response("<html>gateway</html>", { status: 200 })) as unknown as typeof fetch;
    await expect(listModels(presetById("openai")!, config(), "k", fetchFn)).rejects.toBeInstanceOf(ChatError);
  });
});
