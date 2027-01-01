import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";
import { z } from "zod";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { webChatTransport, desktopChatTransport, type ChatRequest } from "./chat-transport";
import type { LocalChatChunk } from "@app/platform";
import { ChatError } from "@app/chat/errors";
import type { ChatMessage, ChatPart } from "@app/chat/types";
import type { ToolDefinition } from "@app/chat/tools/types";

const msg = (id: string, role: "user" | "assistant", text: string): ChatMessage => ({
  id,
  threadId: "t1",
  role,
  parts: [{ type: "text", text }],
  createdAt: "2027-01-01T00:00:00.000Z",
});

const request = (overrides: Partial<ChatRequest> = {}): ChatRequest => ({
  threadId: "t1",
  messages: [msg("u1", "user", "What should I notice?")],
  moduleId: "attention",
  context: {
    moduleTitle: "Attention",
    mode: "plain",
    objectives: ["Read an attention pattern"],
    currentStep: "Compare keys",
    stateJson: "{}",
  },
  providerId: "openai" as const,
  modelId: "gpt-5.6-terra",
  ...overrides,
  model: overrides.model ?? new MockLanguageModelV4(),
});

/** A well-formed V4 text stream: each delta must be bracketed by text-start / text-end or the SDK drops it. */
const textStream = (...deltas: string[]) =>
  simulateReadableStream<LanguageModelV4StreamPart>({
    chunks: deltas.flatMap((delta, index) => [
      { type: "text-start" as const, id: `t${index}` },
      { type: "text-delta" as const, id: `t${index}`, delta },
      { type: "text-end" as const, id: `t${index}` },
    ]),
    chunkDelayInMs: 0,
    initialDelayInMs: 0,
  });

describe("webChatTransport", () => {
  it("emits text parts as they stream, then ends with a complete assistant message", async () => {
    const model = new MockLanguageModelV4({ doStream: async () => ({ stream: textStream("Hello", " ", "world") }) });
    const parts: ChatPart[] = [];
    const ended: { message?: ChatMessage } = {};
    const handle = webChatTransport().stream(request({ model }), {
      onPart: (part) => parts.push(part),
      onEnd: (message) => { ended.message = message; },
      onError: vi.fn(),
    });
    await handle.done;
    const final = ended.message!;
    // The SDK may coalesce consecutive deltas (a lone " " merges with its neighbour), so assert on
    // what must hold — every part is text and nothing was lost — not on the exact chunk count.
    expect(parts.every((part) => part.type === "text")).toBe(true);
    expect(parts.map((part) => (part as { text: string }).text).join("")).toBe("Hello world");
    expect(parts.length).toBeGreaterThanOrEqual(2);
    expect(final).toBeDefined();
    expect(final.role).toBe("assistant");
    expect(final.status).toBe("complete");
    expect(final.threadId).toBe("t1");
    expect(final.model).toBe("gpt-5.6-terra");
    expect(final.provider).toBe("openai");
    expect(final.parts).toEqual([{ type: "text", text: "Hello world" }]);
  });

  it("sends the Rust-identical system prompt and only text parts as model messages", async () => {
    let seenOptions: unknown;
    const model = new MockLanguageModelV4({
      doStream: async (options) => {
        seenOptions = options;
        return { stream: textStream("ok") };
      },
    });
    await webChatTransport().stream(request({ model }), { onPart: () => {}, onEnd: () => {}, onError: vi.fn() }).done;
    // streamText folds `system` into the prompt as a leading system message before calling the model.
    const options = seenOptions as { prompt: Array<{ role: string; content: unknown }> };
    expect(options.prompt[0].role).toBe("system");
    const systemText = JSON.stringify(options.prompt[0].content);
    expect(systemText).toContain('You are the topic guide for the learning module \\"Attention\\".');
    expect(systemText).toContain("- Read an attention pattern");
    expect(options.prompt.slice(1).map((m) => m.role)).toEqual(["user"]);
    expect(JSON.stringify(options.prompt[1].content)).toContain("What should I notice?");
  });

  it("detaching aborts the request and suppresses onEnd and onError", async () => {
    let signalSeenBySdk: AbortSignal | undefined;
    // A stream that never finishes on its own; detach must cut it. The mock errors the stream when
    // the transport's own AbortController fires.
    const model = new MockLanguageModelV4({
      doStream: async (options) => {
        signalSeenBySdk = options.abortSignal;
        return {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(streamController) {
            streamController.enqueue({ type: "text-start", id: "t0" });
            streamController.enqueue({ type: "text-delta", id: "t0", delta: "partial" });
          },
          cancel() { /* the SDK cancels the underlying stream once its signal fires */ },
        }),
        };
      },
    });
    const onEnd = vi.fn();
    const onError = vi.fn();
    const parts: ChatPart[] = [];
    const handle = webChatTransport().stream(request({ model }), {
      onPart: (part) => parts.push(part),
      onEnd,
      onError,
    });
    await vi.waitFor(() => expect(parts).toHaveLength(1));
    handle.detach();
    await handle.done;
    expect(signalSeenBySdk?.aborted).toBe(true);
    expect(parts).toEqual([{ type: "text", text: "partial" }]);
    expect(onEnd).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports a provider error as a ChatError and never calls onEnd", async () => {
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(streamController) {
            streamController.enqueue({ type: "error", error: new Error("upstream exploded") });
          },
        }),
      }),
    });
    const onError = vi.fn();
    const onEnd = vi.fn();
    await webChatTransport().stream(request({ model }), { onPart: () => {}, onEnd, onError }).done;
    expect(onEnd).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0][0]).toBeInstanceOf(ChatError);
    expect(onError.mock.calls[0][0].message).toContain("upstream exploded");
  });

  // ---- tool loop (stage 5A, Task 4) ----

  /** A V4 stream that emits one `ping` tool call, then (on the next step) a text answer. */
  const toolThenText = (toolName: string, input: unknown, answer: string) => {
    let step = 0;
    return new MockLanguageModelV4({
      doStream: async () => {
        step += 1;
        if (step === 1) {
          return {
            stream: simulateReadableStream<LanguageModelV4StreamPart>({
              chunks: [
                { type: "tool-input-start" as const, id: "tc0", toolName },
                { type: "tool-input-delta" as const, id: "tc0", delta: JSON.stringify(input) },
                { type: "tool-input-end" as const, id: "tc0" },
                // streamText parses a tool-call chunk's `input` as a raw JSON string (it calls .trim()),
                // which is what real providers emit after the tool-input-* deltas.
                { type: "tool-call" as const, toolCallId: "tc0", toolName, input: JSON.stringify(input) },
                // The SDK runs a step's client tools only after the step's terminal chunk.
                {
                  type: "finish" as const,
                  // V4 finish reasons are { unified, raw }; the SDK reads `.unified` to decide whether
                  // to run the step's client tools (it runs for "stop" and "tool-calls").
                  finishReason: { unified: "tool-calls" as const, raw: "tool-calls" },
                  usage: {
                    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
                    outputTokens: { total: 1, text: 1, reasoning: 0 },
                  },
                },
              ],
              chunkDelayInMs: 0,
              initialDelayInMs: 0,
            }),
          };
        }
        return { stream: textStream(answer) };
      },
    });
  };

  const pingTool = (overrides: Partial<ToolDefinition> = {}): ToolDefinition => ({
    name: "ping",
    description: "No-op ping.",
    inputSchema: z.object({ n: z.number() }),
    needsApproval: false,
    timeoutMs: 8000,
    execute: async () => ({ text: "pong" }),
    ...overrides,
  });

  it("emits tool-call, then tool-result, then the final text when the model calls a tool", async () => {
    const execute = vi.fn(async (args: unknown) => ({ text: `pong:${(args as { n: number }).n}` }));
    const parts: ChatPart[] = [];
    const ended: { message?: ChatMessage } = {};
    await webChatTransport().stream(
      request({ model: toolThenText("ping", { n: 3 }, "all done"), tools: [pingTool({ execute })] }),
      { onPart: (part) => parts.push(part), onEnd: (m) => { ended.message = m; }, onError: vi.fn() },
    ).done;
    const types = parts.map((p) => p.type);
    expect(types.indexOf("tool-call")).toBeGreaterThanOrEqual(0);
    expect(types.indexOf("tool-result")).toBeGreaterThan(types.indexOf("tool-call"));
    expect(types.lastIndexOf("text")).toBeGreaterThan(types.indexOf("tool-result"));
    expect(execute).toHaveBeenCalledWith({ n: 3 }, expect.objectContaining({ threadId: "t1", moduleId: "attention" }));
    const call = parts.find((p) => p.type === "tool-call") as { toolName: string; args: unknown; toolCallId: string };
    expect(call.toolName).toBe("ping");
    expect(call.args).toEqual({ n: 3 });
    expect(typeof call.toolCallId).toBe("string");
    const result = parts.find((p) => p.type === "tool-result") as { toolCallId: string; result: unknown; isError?: boolean };
    expect(result.toolCallId).toBe(call.toolCallId);
    expect(result.result).toBe("pong:3");
    expect(result.isError).toBeFalsy();
    expect(ended.message?.status).toBe("complete");
  });

  it("turns a throwing tool into an error tool-result instead of a stream error", async () => {
    const execute = vi.fn(async () => { throw new Error("disk on fire"); });
    const parts: ChatPart[] = [];
    const onError = vi.fn();
    const onEnd = vi.fn();
    await webChatTransport().stream(
      request({ model: toolThenText("ping", { n: 1 }, "recovered"), tools: [pingTool({ execute })] }),
      { onPart: (part) => parts.push(part), onEnd, onError },
    ).done;
    const result = parts.find((p) => p.type === "tool-result") as { isError?: boolean; result: unknown };
    expect(result.isError).toBe(true);
    expect(String(result.result)).toContain("disk on fire");
    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("denies a needsApproval tool under the default gate and never runs it", async () => {
    const execute = vi.fn(async () => ({ text: "should not run" }));
    const parts: ChatPart[] = [];
    await webChatTransport().stream(
      request({ model: toolThenText("ping", { n: 1 }, "ok"), tools: [pingTool({ needsApproval: true, execute })] }),
      { onPart: (part) => parts.push(part), onEnd: () => {}, onError: vi.fn() },
    ).done;
    const result = parts.find((p) => p.type === "tool-result") as { isError?: boolean; result: unknown };
    expect(execute).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(String(result.result)).toMatch(/denied/i);
  });

  it("honours a caller-supplied approval gate", async () => {
    const execute = vi.fn(async () => ({ text: "ran" }));
    const approval = { request: vi.fn(async () => true) };
    const parts: ChatPart[] = [];
    await webChatTransport().stream(
      request({ model: toolThenText("ping", { n: 1 }, "ok"), tools: [pingTool({ needsApproval: true, execute })], approval }),
      { onPart: (part) => parts.push(part), onEnd: () => {}, onError: vi.fn() },
    ).done;
    expect(approval.request).toHaveBeenCalledWith("ping", { n: 1 });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("aborts an in-flight tool's signal when the stream is detached", async () => {
    let toolSignal: AbortSignal | undefined;
    let release!: () => void;
    const execute = vi.fn(
      (_args: unknown, ctx: { signal: AbortSignal }) =>
        new Promise<{ text: string }>((resolve) => {
          toolSignal = ctx.signal;
          release = () => resolve({ text: "late" });
        }),
    );
    const parts: ChatPart[] = [];
    const handle = webChatTransport().stream(
      request({ model: toolThenText("ping", { n: 1 }, "never reached"), tools: [pingTool({ execute })] }),
      { onPart: (part) => parts.push(part), onEnd: vi.fn(), onError: vi.fn() },
    );
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    handle.detach();
    await handle.done;
    expect(toolSignal?.aborted).toBe(true);
    release();
  });
});

describe("desktopChatTransport", () => {
  type Listener = (event: { payload: LocalChatChunk }) => void;

  function harness(reply = "Full reply") {
    const calls: Array<[string, unknown]> = [];
    const listeners = new Map<string, Listener>();
    const unlisten = vi.fn();
    const invoke = vi.fn(async (cmd: string, args?: unknown) => {
      calls.push([cmd, args]);
      return reply;
    });
    const listen = vi.fn(async (event: string, handler: Listener) => {
      listeners.set(event, handler);
      return unlisten;
    });
    const emit = (chunk: LocalChatChunk) => listeners.get("local-chat-chunk")?.({ payload: chunk });
    return { calls, invoke, listen, unlisten, emit };
  }

  const base = () => ({
    threadId: "t1",
    messages: [msg("u1", "user", "first"), msg("a1", "assistant", "answer"), msg("u2", "user", "second")],
    moduleId: "attention",
    context: { moduleTitle: "Attention", mode: "plain", objectives: ["Read an attention pattern"], currentStep: "Compare keys", stateJson: "{\"head\":3}" },
    model: new MockLanguageModelV4(),
    providerId: "openai" as const,
    modelId: "gpt-5.6-terra",
  });

  it("maps the request to the exact CloudChatRequest the Rust side deserialises", async () => {
    const h = harness();
    await desktopChatTransport(h.invoke as never, h.listen as never).stream(base(), { onPart: () => {}, onEnd: () => {}, onError: vi.fn() }).done;
    expect(h.calls).toHaveLength(1);
    const [cmd, args] = h.calls[0];
    expect(cmd).toBe("cloud_chat");
    const request = (args as { request: Record<string, unknown> }).request;
    expect(Object.keys(request).sort()).toEqual(
      ["baseUrl", "currentStep", "history", "maxReplyTokens", "message", "mode", "model", "moduleTitle", "objectives", "provider", "requestId", "stateJson", "systemPrompt"].sort(),
    );
    expect(request.provider).toBe("openai");
    expect(request.model).toBe("gpt-5.6-terra");
    expect(request.baseUrl).toBeNull();
    expect(request.moduleTitle).toBe("Attention");
    expect(request.mode).toBe("plain");
    expect(request.objectives).toEqual(["Read an attention pattern"]);
    expect(request.currentStep).toBe("Compare keys");
    expect(request.stateJson).toBe('{"head":3}');
    expect(request.message).toBe("second");
    expect(request.history).toEqual([
      { role: "user", content: "first" },
      { role: "assistant", content: "answer" },
    ]);
    expect(request.maxReplyTokens).toBe(800);
    expect(request.systemPrompt).toBeNull();
    expect(typeof request.requestId).toBe("string");
    expect((request.requestId as string).length).toBeGreaterThan(10);
    expect(h.listen).toHaveBeenCalledWith("local-chat-chunk", expect.any(Function));
  });

  it("streams chunks with the matching requestId as text parts and ends with the full reply", async () => {
    const h = harness("Hello world");
    const parts: ChatPart[] = [];
    const ended: { message?: ChatMessage } = {};
    const handle = desktopChatTransport(h.invoke as never, h.listen as never).stream(base(), {
      onPart: (part) => parts.push(part),
      onEnd: (message) => { ended.message = message; },
      onError: vi.fn(),
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const requestId = (h.calls[0][1] as { request: { requestId: string } }).request.requestId;
    h.emit({ requestId, content: "Hel", done: false });
    h.emit({ requestId: "someone-elses-request", content: "INTRUDER", done: false });
    h.emit({ requestId, content: "lo", done: false });
    await handle.done;
    expect(parts).toEqual([{ type: "text", text: "Hel" }, { type: "text", text: "lo" }]);
    expect(ended.message?.parts).toEqual([{ type: "text", text: "Hello world" }]);
    expect(ended.message?.status).toBe("complete");
    expect(h.unlisten).toHaveBeenCalled();
  });

  it("ignores a chunk that arrives after detach and still settles without onEnd", async () => {
    const h = harness();
    let resolveInvoke!: (value: string) => void;
    const original = h.invoke.getMockImplementation()!;
    h.invoke.mockImplementation((cmd: string, args?: unknown) => {
      original(cmd, args); // keep recording the call so the test can read the requestId
      return new Promise<string>((resolve) => { resolveInvoke = resolve; });
    });
    const parts: ChatPart[] = [];
    const onEnd = vi.fn();
    const handle = desktopChatTransport(h.invoke as never, h.listen as never).stream(base(), {
      onPart: (part) => parts.push(part),
      onEnd,
      onError: vi.fn(),
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const requestId = (h.calls[0][1] as { request: { requestId: string } }).request.requestId;
    h.emit({ requestId, content: "before", done: false });
    handle.detach();
    h.emit({ requestId, content: "after", done: false });
    resolveInvoke("late full reply");
    await handle.done;
    expect(parts).toEqual([{ type: "text", text: "before" }]);
    expect(onEnd).not.toHaveBeenCalled();
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });

  it("surfaces an invoke rejection as onError and unsubscribes", async () => {
    const h = harness();
    h.invoke.mockRejectedValue(new Error("No key is stored for this provider."));
    const onError = vi.fn();
    const onEnd = vi.fn();
    await desktopChatTransport(h.invoke as never, h.listen as never).stream(base(), { onPart: () => {}, onEnd, onError }).done;
    expect(onEnd).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0][0]).toBeInstanceOf(ChatError);
    expect(h.unlisten).toHaveBeenCalled();
  });

  describe("with tools (text-protocol loop)", () => {
    const pingTool = (execute: ToolDefinition["execute"]): ToolDefinition => ({
      name: "web_search",
      description: "Search the web",
      inputSchema: z.object({ query: z.string() }),
      needsApproval: false,
      execute,
      timeoutMs: 1_000,
    });

    it("sends TEMPLATE + tool preamble as the systemPrompt and loops until a plain reply", async () => {
      const h = harness();
      h.invoke.mockImplementation(async (cmd: string, args?: unknown) => {
        h.calls.push([cmd, args]);
        const request = (args as { request: { message: string } }).request;
        return request.message.includes("<tool_result>")
          ? "Attention is a weighted sum."
          : '<tool_call>{"name":"web_search","arguments":{"query":"attention"}}</tool_call>';
      });
      const execute = vi.fn(async () => ({ text: "Search results here" }));
      const onPart = vi.fn();
      const onEnd = vi.fn();
      await desktopChatTransport(h.invoke as never, h.listen as never)
        .stream({ ...base(), tools: [pingTool(execute)] }, { onPart, onEnd, onError: vi.fn() })
        .done;

      expect(h.calls).toHaveLength(2);
      const first = (h.calls[0][1] as { request: Record<string, unknown> }).request;
      const second = (h.calls[1][1] as { request: Record<string, unknown> }).request;
      // Ruling #1: the template comes first, the preamble after — so Rust's 4k tail truncation can
      // never clip the lab context.
      expect(first.systemPrompt).toBeTypeOf("string");
      const prompt = first.systemPrompt as string;
      expect(prompt.startsWith('You are the topic guide for the learning module "{module_title}".')).toBe(true);
      expect(prompt.indexOf("Available tools:")).toBeGreaterThan(prompt.indexOf("Current live interactive state:"));
      expect(prompt).toContain("- web_search: Search the web (input: query)");
      // The final reply is streamed as a text part (the intermediate reply carries tool markup and
      // is never shown), flanked by the tool call and its result so the card can render them.
      const parts = onPart.mock.calls.map((call) => call[0] as { type: string; toolCallId?: string; toolName?: string; text?: string; isError?: boolean });
      expect(parts.map((part) => part.type)).toEqual(["tool-call", "tool-result", "text"]);
      expect(parts[0]).toMatchObject({ type: "tool-call", toolName: "web_search", args: { query: "attention" } });
      expect(parts[1]).toMatchObject({ type: "tool-result", isError: false });
      expect(parts[1].toolCallId).toBe(parts[0].toolCallId);
      expect(parts[2]).toEqual({ type: "text", text: "Attention is a weighted sum." });
      expect(onEnd).toHaveBeenCalledOnce();
      expect(execute).toHaveBeenCalledTimes(1);
      // Ruling #2: the second call's history alternates user/assistant; the tool result is its own
      // user turn following the assistant's tool-call reply.
      // The earlier conversation (`first` / `answer`) precedes the question; the loop's turns follow.
      expect(second.history).toEqual([
        { role: "user", content: "first" },
        { role: "assistant", content: "answer" },
        { role: "user", content: "second" },
        { role: "assistant", content: '<tool_call>{"name":"web_search","arguments":{"query":"attention"}}</tool_call>' },
      ]);
      expect(second.message).toContain("<tool_result>");
      expect(second.message).toContain('"ok":true');
      expect(second.message).toContain("Search results here");
      for (let i = 1; i < (second.history as Array<{ role: string }>).length; i += 1) {
        const history = second.history as Array<{ role: string }>;
        expect(history[i].role === "user" && history[i - 1].role === "user").toBe(false);
      }
    });

    it("leaves the request byte-identical to today when no tools are registered", async () => {
      const h = harness();
      await desktopChatTransport(h.invoke as never, h.listen as never).stream(base(), { onPart: () => {}, onEnd: () => {}, onError: vi.fn() }).done;
      const request = (h.calls[0][1] as { request: Record<string, unknown> }).request;
      expect(request.systemPrompt).toBeNull();
      expect(request.message).toBe("second");
    });

    it("emits the tool-call part BEFORE the gate, so a needsApproval tool waits for the user on desktop", async () => {
      const h = harness();
      h.invoke.mockImplementation(async (cmd: string, args?: unknown) => {
        h.calls.push([cmd, args]);
        const request = (args as { request: { message: string } }).request;
        return request.message.includes("<tool_result>")
          ? "Opened Attention."
          : '<tool_call>{"name":"open_module","arguments":{"moduleIdOrSlug":"attention"}}</tool_call>';
      });
      const execute = vi.fn(async () => ({ text: "Opened Attention" }));
      const openTool: ToolDefinition = { ...pingTool(execute), name: "open_module", needsApproval: true };
      // A gate that mirrors the runtime's: it can only answer once the call part exists, keyed by id.
      let announce!: (id: string) => void;
      const announced = new Promise<string>((resolve) => (announce = resolve));
      const approval = {
        request: vi.fn(async (_name: string) => {
          const id = await announced;
          return id.length > 0;
        }),
      };
      const onPart = vi.fn((part: { type: string; toolCallId?: string }) => {
        if (part.type === "tool-call") announce(part.toolCallId!);
      });
      const onEnd = vi.fn();
      const handle = desktopChatTransport(h.invoke as never, h.listen as never).stream(
        { ...base(), tools: [openTool], approval },
        { onPart, onEnd, onError: vi.fn() },
      );
      await handle.done;
      // The gate was consulted only after the call part was announced, and the tool ran once.
      expect(approval.request).toHaveBeenCalledWith("open_module", { moduleIdOrSlug: "attention" });
      expect(execute).toHaveBeenCalledOnce();
      const parts = onPart.mock.calls.map((call) => call[0] as { type: string; toolCallId?: string; isError?: boolean });
      expect(parts.map((part) => part.type)).toEqual(["tool-call", "tool-result", "text"]);
      expect(parts[1].toolCallId).toBe(parts[0].toolCallId);
      expect(parts[1].isError).toBe(false);
      expect(onEnd).toHaveBeenCalledOnce();
    });
  });
});

