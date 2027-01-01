import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { extractToolCall, runToolLoop, toolPreamble } from "./loop";
import type { ToolDefinition } from "./types";

type Turn = { role: "user" | "assistant"; content: string };

function def(name: string, impl: ToolDefinition["execute"], needsApproval = false): ToolDefinition {
  return {
    name,
    description: `The ${name} tool`,
    inputSchema: z.object({ q: z.string().optional() }),
    needsApproval,
    execute: impl,
    timeoutMs: 1_000,
  };
}

const ctx = () => ({
  threadId: "t1",
  moduleId: "attention",
  signal: new AbortController().signal,
  approval: { request: vi.fn(async () => true) },
});

/** Records every `turns` array the model is asked about so adjacency can be asserted per step. */
function scripted(...replies: string[]) {
  const seen: Turn[][] = [];
  let index = 0;
  const callModel = vi.fn(async (turns: Turn[]) => {
    seen.push(turns.map((turn) => ({ ...turn })));
    const reply = replies[Math.min(index, replies.length - 1)];
    index += 1;
    return reply;
  });
  return { callModel, seen };
}

function noAdjacentUserTurns(turns: Turn[]): boolean {
  for (let i = 1; i < turns.length; i += 1) {
    if (turns[i].role === "user" && turns[i - 1].role === "user") return false;
  }
  return true;
}

describe("extractToolCall", () => {
  it("reads the first balanced tool_call block out of surrounding prose", () => {
    const reply = 'Sure.\n<tool_call>{"name":"web_search","arguments":{"query":"attention"}}</tool_call>\nDone.';
    expect(extractToolCall(reply)).toEqual({ name: "web_search", arguments: { query: "attention" } });
  });
  it("finds a block inside a fenced code block", () => {
    const reply = '```\n<tool_call>{"name":"read_url","arguments":{"url":"https://x.test"}}</tool_call>\n```';
    expect(extractToolCall(reply)).toEqual({ name: "read_url", arguments: { url: "https://x.test" } });
  });
  it("returns null when the JSON inside the tags is malformed", () => {
    expect(extractToolCall('<tool_call>{not json}</tool_call>')).toBeNull();
  });
  it("returns null when there is no tool_call block", () => {
    expect(extractToolCall("Just a normal answer.")).toBeNull();
  });
});

describe("toolPreamble", () => {
  it("names every tool with its description and schema keys, under the length budget", () => {
    const tools = [
      def("web_search", async () => ({ text: "ok" })),
      def("read_url", async () => ({ text: "ok" })),
    ];
    const text = toolPreamble(tools);
    expect(text).toContain('<tool_call>{"name":"<tool>","arguments":{');
    expect(text).toContain("Available tools:");
    expect(text).toContain("- web_search: The web_search tool (input: q)");
    expect(text).toContain("- read_url: The read_url tool (input: q)");
    expect(text.length).toBeLessThan(1_200);
  });
});

describe("runToolLoop", () => {
  it("executes a tool call, feeds the result back, and returns the second reply as final", async () => {
    const execute = vi.fn(async (_args: unknown) => ({ text: "Search results here" }));
    const { callModel, seen } = scripted(
      '<tool_call>{"name":"web_search","arguments":{"query":"attention"}}</tool_call>',
      "Attention is a weighted sum.",
    );
    const result = await runToolLoop({
      question: "What is attention?",
      callModel,
      tools: [def("web_search", execute)],
      ctx: ctx(),
    });
    expect(result).toEqual({ final: "Attention is a weighted sum.", steps: 2 });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toEqual({ query: "attention" });
    expect(callModel).toHaveBeenCalledTimes(2);
    const second = seen[1];
    expect(second.map((turn) => turn.role)).toEqual(["user", "assistant", "user"]);
    expect(second[2].content).toContain("<tool_result>");
    expect(second[2].content).toContain('"name":"web_search"');
    expect(second[2].content).toContain('"ok":true');
    expect(second[2].content).toContain("Search results here");
  });

  it("ends after one step when the reply has no tool call", async () => {
    const { callModel, seen } = scripted("Plain answer.");
    const result = await runToolLoop({ question: "What is attention?", callModel, tools: [def("web_search", async () => ({ text: "x" }))], ctx: ctx() });
    expect(result).toEqual({ final: "Plain answer.", steps: 1 });
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(seen[0]).toHaveLength(1);
  });

  it("treats a malformed tool_call block as the final answer", async () => {
    const execute = vi.fn(async () => ({ text: "x" }));
    const { callModel } = scripted("<tool_call>{not json}</tool_call>");
    const result = await runToolLoop({ question: "What is attention?", callModel, tools: [def("web_search", execute)], ctx: ctx() });
    expect(result.final).toBe("<tool_call>{not json}</tool_call>");
    expect(result.steps).toBe(1);
    expect(execute).not.toHaveBeenCalled();
  });

  it("reports a throwing tool as ok=false and keeps looping", async () => {
    const execute = vi.fn(async () => {
      throw new Error("boom");
    });
    const { callModel, seen } = scripted(
      '<tool_call>{"name":"web_search","arguments":{}}</tool_call>',
      "Recovered.",
    );
    const result = await runToolLoop({ question: "What is attention?", callModel, tools: [def("web_search", execute)], ctx: ctx() });
    expect(result).toEqual({ final: "Recovered.", steps: 2 });
    const fed = seen[1][2].content;
    expect(fed).toContain('"ok":false');
    expect(fed).toContain("boom");
  });

  it("denies a needsApproval tool when the gate refuses, and never runs it", async () => {
    const execute = vi.fn(async () => ({ text: "x" }));
    const approval = { request: vi.fn(async () => false) };
    const { callModel, seen } = scripted(
      '<tool_call>{"name":"open_module","arguments":{"moduleIdOrSlug":"attention"}}</tool_call>',
      "Okay, not opening it.",
    );
    const result = await runToolLoop({
      question: "What is attention?",
      callModel,
      tools: [def("open_module", execute, true)],
      ctx: { ...ctx(), approval },
    });
    expect(result.final).toBe("Okay, not opening it.");
    expect(execute).not.toHaveBeenCalled();
    const fed = seen[1][2].content;
    expect(fed).toContain('"ok":false');
    expect(fed).toContain("Denied");
  });

  it("announces a tool call BEFORE the gate is consulted, with the id the gate and result share", async () => {
    const execute = vi.fn(async () => ({ text: "opened" }));
    const order: string[] = [];
    const onToolCall = vi.fn((name: string, _args: unknown, id: string) => {
      order.push(`call:${name}:${id}`);
    });
    const approval = {
      request: vi.fn(async (name: string) => {
        order.push(`gate:${name}`);
        return true;
      }),
    };
    const onToolResult = vi.fn((id: string, ok: boolean, text: string) => {
      order.push(`result:${id}:${ok}:${text}`);
    });
    const { callModel } = scripted(
      '<tool_call>{"name":"open_module","arguments":{"moduleIdOrSlug":"attention"}}</tool_call>',
      "Opened it.",
    );
    await runToolLoop({
      question: "Open attention",
      callModel,
      tools: [def("open_module", execute, true)],
      ctx: { ...ctx(), approval },
      onToolCall,
      onToolResult,
      newId: () => "call-7",
    });
    expect(order).toEqual(["call:open_module:call-7", "gate:open_module", "result:call-7:true:opened"]);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("reports a denied call as a tool result so the card can show the outcome", async () => {
    const onToolResult = vi.fn();
    const { callModel } = scripted(
      '<tool_call>{"name":"open_module","arguments":{}}</tool_call>',
      "Fine.",
    );
    await runToolLoop({
      question: "Open it",
      callModel,
      tools: [def("open_module", vi.fn(async () => ({ text: "x" })), true)],
      ctx: { ...ctx(), approval: { request: async () => false } },
      onToolResult,
      newId: () => "call-8",
    });
    expect(onToolResult).toHaveBeenCalledWith("call-8", false, "Denied");
  });

  it("never hands the model two adjacent user turns at any step", async () => {
    const { callModel, seen } = scripted(
      '<tool_call>{"name":"web_search","arguments":{"q":"1"}}</tool_call>',
      '<tool_call>{"name":"web_search","arguments":{"q":"2"}}</tool_call>',
      "Final.",
    );
    await runToolLoop({ question: "What is attention?", callModel, tools: [def("web_search", async () => ({ text: "r" }))], ctx: ctx() });
    expect(seen).toHaveLength(3);
    for (const turns of seen) expect(noAdjacentUserTurns(turns)).toBe(true);
    // The tool results accumulate as user turns, each preceded by the assistant reply that called them.
    expect(seen[2].map((turn) => turn.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
  });

  it("stops at maxSteps even if the model keeps calling tools", async () => {
    const { callModel } = scripted('<tool_call>{"name":"web_search","arguments":{}}</tool_call>');
    const result = await runToolLoop({ question: "What is attention?", callModel, tools: [def("web_search", async () => ({ text: "r" }))], ctx: ctx(), maxSteps: 3 });
    expect(result.steps).toBe(3);
    expect(callModel).toHaveBeenCalledTimes(3);
  });

  it("refuses a tool the model names but that was not registered", async () => {
    const { callModel, seen } = scripted(
      '<tool_call>{"name":"delete_everything","arguments":{}}</tool_call>',
      "Fine.",
    );
    await runToolLoop({ question: "What is attention?", callModel, tools: [], ctx: ctx() });
    const fed = seen[1][2].content;
    expect(fed).toContain('"ok":false');
    expect(fed).toContain("Unknown tool");
  });
});
