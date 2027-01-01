import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APICallError } from "@ai-sdk/provider";
import type { LanguageModelV4CallOptions, LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import type { ProviderConfig } from "@app/chat/types";
import { probeCapabilities, withTimeout } from "./capabilities";

// The module imports providerConfigStore from @app/platform at top level, so the mock must be
// hoisted; the recorder array is shared through vi.hoisted.
const store = vi.hoisted(() => {
  const upserts: ProviderConfig[] = [];
  return {
    upserts,
    providerConfigStore: () => ({
      get: async () => null,
      list: async () => [],
      upsert: async (config: ProviderConfig) => {
        upserts.push(config);
      },
    }),
  };
});
vi.mock("@app/platform", () => ({ providerConfigStore: store.providerConfigStore }));

const usage: LanguageModelV4GenerateResult["usage"] = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const okResult = (text: string): LanguageModelV4GenerateResult => ({
  content: [{ type: "text", text }],
  finishReason: { unified: "stop", raw: "stop" },
  usage,
  warnings: [],
});

/** A reply that calls the ping tool, which is what a tools-capable model returns. */
const toolCallResult = (): LanguageModelV4GenerateResult => ({
  ...okResult(""),
  content: [{ type: "tool-call", toolCallId: "c1", toolName: "ping", input: "{}" }],
  finishReason: { unified: "tool-calls", raw: "tool_calls" },
});

const config: ProviderConfig = { id: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", enabled: true };

/** Records every doGenerate call so a test can assert which ladder rung was reached. */
function recorder(doGenerate: (options: LanguageModelV4CallOptions) => LanguageModelV4GenerateResult) {
  const calls: LanguageModelV4CallOptions[] = [];
  const model = new MockLanguageModelV4({
    provider: "deepseek.chat",
    modelId: "deepseek-chat",
    doGenerate: async (options) => {
      calls.push(options);
      return doGenerate(options);
    },
  });
  return { model, calls };
}

const apiError = (status: number, message: string) =>
  new APICallError({ message, url: "https://x", requestBodyValues: {}, statusCode: status, responseBody: message });

describe("probeCapabilities", () => {
  beforeEach(() => {
    store.upserts.length = 0;
  });

  it("reports tools and toolChoice when the model accepts both", async () => {
    const { model, calls } = recorder(({ tools, toolChoice }) => {
      if (tools?.length) return toolCallResult();
      return okResult('{"ok":true}');
    });
    const caps = await probeCapabilities(model, config);
    expect(caps.tools).toBe(true);
    expect(caps.toolChoice).toBe(true);
    expect(caps.structuredOutput).toBe("strict");
    expect(calls[0].tools?.map((t) => t.name)).toEqual(["ping"]);
    expect(calls[1].toolChoice).toEqual({ type: "tool", toolName: "ping" });
  });

  it("marks tools false when the provider rejects a tools request, and skips the toolChoice probe", async () => {
    const { model, calls } = recorder(({ tools }) => {
      if (tools?.length) throw apiError(400, "This model does not support tools");
      return okResult('{"ok":true}');
    });
    const caps = await probeCapabilities(model, config);
    expect(caps.tools).toBe(false);
    expect(caps.toolChoice).toBe(false);
    expect(calls.filter((c) => c.toolChoice?.type === "tool")).toHaveLength(0);
    expect(caps.structuredOutput).toBe("strict");
  });

  it("marks toolChoice false when a forced tool choice violates the provider", async () => {
    const { model } = recorder(({ tools, toolChoice }) => {
      if (tools?.length && toolChoice?.type === "tool") throw apiError(400, "tool_choice 'required' is not supported");
      if (tools?.length) return toolCallResult();
      return okResult('{"ok":true}');
    });
    const caps = await probeCapabilities(model, config);
    expect(caps.tools).toBe(true);
    expect(caps.toolChoice).toBe(false);
  });

  it("reports tools false when the endpoint is unreachable, rather than guessing true", async () => {
    const { model } = recorder(({ tools }) => {
      if (tools?.length) throw apiError(503, "upstream down");
      return okResult('{"ok":true}');
    });
    const caps = await probeCapabilities(model, config);
    expect(caps.tools).toBe(false);
    expect(caps.toolChoice).toBe(false);
  });

  it("lands on 'schema' when strict is refused but a plain schema is accepted", async () => {
    const { model, calls } = recorder(({ providerOptions }) => {
      const strict = (providerOptions?.openai as { strictJsonSchema?: boolean } | undefined)?.strictJsonSchema;
      if (strict === true) throw apiError(400, "strict json schema is not supported");
      return okResult('{"ok":true}');
    });
    const caps = await probeCapabilities(model, config);
    expect(caps.structuredOutput).toBe("schema");
    const jsonCalls = calls.filter((c) => c.responseFormat?.type === "json");
    expect(jsonCalls).toHaveLength(2);
  });

  it("lands on 'json-object' when only response_format json_object works", async () => {
    const { model } = recorder(({ responseFormat }) => {
      if (responseFormat?.type === "json" && responseFormat.schema) throw apiError(400, "json_schema is not supported");
      return okResult('{"ok":true}');
    });
    const caps = await probeCapabilities(model, config);
    expect(caps.structuredOutput).toBe("json-object");
  });

  it("lands on 'none' when every structured form is refused", async () => {
    const { model } = recorder(({ responseFormat }) => {
      if (responseFormat?.type === "json") throw apiError(400, "no json");
      return okResult("pong");
    });
    const caps = await probeCapabilities(model, config);
    expect(caps.structuredOutput).toBe("none");
  });

  it("stops the ladder at 'none' when the endpoint is unreachable rather than rejecting", async () => {
    const { model, calls } = recorder(() => {
      throw apiError(503, "upstream down");
    });
    const caps = await probeCapabilities(model, config);
    expect(caps.structuredOutput).toBe("none");
    // A 503 is not evidence about the next rung, so the ladder must not keep asking.
    expect(calls.filter((c) => c.responseFormat?.type === "json")).toHaveLength(1);
  });

  it("does not count a 200 whose body does not match the schema", async () => {
    const { model } = recorder(() => okResult("I cannot do JSON"));
    const caps = await probeCapabilities(model, config);
    expect(caps.structuredOutput).toBe("none");
  });

  it("never throws: a timeout on every probe yields all-false", async () => {
    vi.useFakeTimers();
    try {
      const { model } = recorder(
        () =>
          new Promise<LanguageModelV4GenerateResult>(() => {
            /* never resolves */
          }) as unknown as LanguageModelV4GenerateResult,
      );
      const pending = probeCapabilities(model, config, 50);
      await vi.advanceTimersByTimeAsync(10_000);
      const caps = await pending;
      expect(caps).toEqual({ tools: false, toolChoice: false, structuredOutput: "none", checkedAt: expect.any(String) });
    } finally {
      vi.useRealTimers();
    }
  });

  it("caches the result on the provider config", async () => {
    const { model } = recorder(({ tools }) =>
      tools?.length ? toolCallResult() : okResult('{"ok":true}'),
    );
    await probeCapabilities(model, config);
    expect(store.upserts).toHaveLength(1);
    expect(store.upserts[0].id).toBe("deepseek");
    expect(store.upserts[0].capabilities?.tools).toBe(true);
  });
});

describe("withTimeout", () => {
  it("resolves with the fallback when the promise exceeds the budget", async () => {
    await expect(withTimeout(new Promise<number>(() => {}), 20, -1)).resolves.toBe(-1);
  });
  it("resolves with the value when the promise wins", async () => {
    await expect(withTimeout(Promise.resolve(7), 20, -1)).resolves.toBe(7);
  });
});

describe("structured ladder request shapes", () => {
  it("walks all three rungs in order and the last one carries no schema", async () => {
    const { model, calls } = recorder(() => okResult("not json at all"));
    await probeCapabilities(model, config);
    const jsonCalls = calls.filter((c) => c.responseFormat?.type === "json");
    expect(jsonCalls.map((c) => c.responseFormat)).toEqual([
      { type: "json", schema: expect.any(Object) },
      { type: "json", schema: expect.any(Object) },
      { type: "json" },
    ]);
    // A body that is not a JSON object must not be recorded as json-object support.
    expect(jsonCalls).toHaveLength(3);
  });
});
