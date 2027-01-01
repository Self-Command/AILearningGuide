/**
 * The text-protocol tool loop used by the Desktop transport.
 *
 * Rust's `cloud_chat` has no `tools` field and must not change, so the Desktop side cannot use the
 * AI SDK's native tool calling. Instead the model is told, in the system prompt, to answer with a
 * `<tool_call>{"name":…,"arguments":…}</tool_call>` block; this loop parses that block out of the
 * plain-text reply, runs the tool in TypeScript, and hands the result back as text. The Web
 * transport does not use this module — it passes real tools to `streamText`.
 */
import type { ToolContext, ToolDefinition } from "./types";

export interface LoopTurn {
  role: "user" | "assistant";
  content: string;
}

export interface RunToolLoopOptions {
  /** The learner's message, which becomes the first (and only) user turn the model sees. */
  question: string;
  /** Calls the model with the current turns and returns its plain-text reply. */
  callModel: (turns: LoopTurn[]) => Promise<string>;
  tools: ReadonlyArray<ToolDefinition>;
  ctx: ToolContext;
  maxSteps?: number;
  /** Fired as soon as a call is parsed and BEFORE the approval gate is consulted, so the host can
   *  surface the call while the user is still deciding. The id is the one the gate lookup and the
   *  `tool-result` part both use. */
  onToolCall?: (name: string, args: unknown, toolCallId: string) => void;
  /** Fired after execution (or a refusal) with the outcome the model is fed. */
  onToolResult?: (toolCallId: string, ok: boolean, text: string) => void;
  /** Id generator for tool calls; injectable so tests are deterministic. */
  newId?: () => string;
}

export interface RunToolLoopResult {
  final: string;
  steps: number;
}

const OPEN = "<tool_call>";
const CLOSE = "</tool_call>";

const defaultNewId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

/**
 * Reads the first `<tool_call>…</tool_call>` whose body is a JSON object with a string `name`.
 * Tolerates surrounding prose and fenced code. Malformed JSON inside the tags yields `null`, which
 * the loop treats as a final answer — the model is never asked to retry a syntactically broken call
 * because that tends to loop.
 */
export function extractToolCall(reply: string): { name: string; arguments: unknown } | null {
  let from = 0;
  while (from < reply.length) {
    const start = reply.indexOf(OPEN, from);
    if (start === -1) return null;
    const end = reply.indexOf(CLOSE, start + OPEN.length);
    if (end === -1) return null;
    const body = reply.slice(start + OPEN.length, end).trim();
    from = end + CLOSE.length;
    try {
      const parsed = JSON.parse(body) as unknown;
      if (parsed && typeof parsed === "object" && typeof (parsed as { name?: unknown }).name === "string") {
        return { name: (parsed as { name: string }).name, arguments: (parsed as { arguments?: unknown }).arguments ?? {} };
      }
    } catch {
      // Try a later block if there is one.
    }
  }
  return null;
}

/**
 * The instructions appended AFTER the topic-guide template. Kept short: Rust truncates the system
 * prompt at 4,000 characters from the tail, and the template must never be what gets clipped.
 */
export function toolPreamble(tools: ReadonlyArray<ToolDefinition>): string {
  const lines = tools.map((tool) => {
    const keys = schemaKeys(tool);
    return `- ${tool.name}: ${tool.description} (input: ${keys})`;
  });
  return [
    "You can call tools. To call one, reply with exactly:",
    '<tool_call>{"name":"<tool>","arguments":{…}}</tool_call>',
    "A tool that fits the learner's request MUST be called rather than described or declined; answering in text when a tool applies is a failure.",
    "Requests to build a course or lesson are not off-topic: they are exactly what the course tools are for.",
    "Available tools:",
    ...lines,
  ].join("\n");
}

function schemaKeys(tool: ToolDefinition): string {
  const shape = (tool.inputSchema as unknown as { shape?: Record<string, unknown> }).shape;
  return shape ? Object.keys(shape).join(", ") : "none";
}

function toolResultTurn(name: string, ok: boolean, text: string): LoopTurn {
  return { role: "user", content: `<tool_result>${JSON.stringify({ name, ok, text })}</tool_result>` };
}

/**
 * Runs the loop. Turn shape per step: `… user(original)`, `assistant(reply with the tool call)`,
 * `user(<tool_result>)`. The tool result is its own user turn only because the turn before it is
 * the assistant's reply — the loop never produces two adjacent `user` turns, which Anthropic's
 * Messages API rejects.
 */
export async function runToolLoop(options: RunToolLoopOptions): Promise<RunToolLoopResult> {
  const { question, callModel, tools, ctx, onToolCall, onToolResult } = options;
  const newId = options.newId ?? defaultNewId;
  const maxSteps = options.maxSteps ?? 8;
  const byName = new Map(tools.map((tool) => [tool.name, tool] as const));
  const turns: LoopTurn[] = [{ role: "user", content: question }];
  let steps = 0;

  while (steps < maxSteps) {
    steps += 1;
    if (ctx.signal.aborted) break;
    const reply = await callModel(turns);
    const call = extractToolCall(reply);
    if (!call) return { final: reply, steps };
    turns.push({ role: "assistant", content: reply });
    const toolCallId = newId();
    onToolCall?.(call.name, call.arguments, toolCallId);

    const tool = byName.get(call.name);
    let ok = false;
    let text: string;
    if (!tool) {
      text = `Unknown tool "${call.name}"`;
    } else if (tool.needsApproval && !(await ctx.approval.request(tool.name, call.arguments))) {
      text = "Denied";
    } else {
      try {
        const result = await tool.execute(call.arguments, ctx);
        ok = !result.isError;
        text = result.text;
      } catch (error) {
        text = error instanceof Error ? error.message : String(error);
      }
    }
    turns.push(toolResultTurn(call.name, ok, text));
    onToolResult?.(toolCallId, ok, text);
  }

  return { final: "", steps };
}
