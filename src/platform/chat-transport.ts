/**
 * The transport that turns one user turn into a streamed assistant reply.
 *
 * Two implementations, one contract:
 *  - Web: AI SDK `streamText` runs in the browser and talks to the provider directly. The model
 *    instance is built by the caller (`buildModel`) so this module never touches a secret.
 *  - Desktop: the request is forwarded to the existing Rust `cloud_chat` command, which holds the
 *    key in the keychain and streams text back over the `local-chat-chunk` event.
 *
 * `detach()` is deliberately not called `cancel`: on Desktop the Rust side has no abort path today,
 * so detaching only stops THIS side from rendering (late chunks are dropped, `onEnd` is suppressed)
 * while the provider request runs to completion and is billed. On Web it aborts for real via
 * `abortSignal`. Real Desktop cancellation is a stage-5 follow-up.
 */
import { isStepCount, streamText, tool, type ToolSet } from "ai";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { LocalChatChunk } from "@app/platform";
import { ChatError, classifyTransportError } from "@app/chat/errors";
import { contextSystemPrompt } from "@app/chat/prompt";
import type { ChatMessage, ChatPart } from "@app/chat/types";
import type { ApprovalGate, ToolContext, ToolDefinition, ToolResult } from "@app/chat/tools/types";
import { runToolLoop, toolPreamble, type LoopTurn } from "@app/chat/tools/loop";
import { DEFAULT_MAX_REPLY_TOKENS } from "@app/lib/cloud-providers";
import { isDesktop } from "./detect";
import { TEMPLATE } from "@app/chat/prompt";

export interface ChatContext {
  moduleTitle: string;
  mode: string;
  objectives: string[];
  currentStep: string;
  stateJson: string;
}

export interface ChatRequest {
  threadId: string;
  messages: ChatMessage[];
  moduleId: string | null;
  context?: ChatContext;
  /** Tools the model may call this turn (stage 5A). Absent = a plain text reply. */
  tools?: ToolDefinition[];
  /** Consulted before a `needsApproval` tool runs. Defaults to a gate that denies them; the runtime wires the real one. */
  approval?: ApprovalGate;
  /** Already built by the caller; the transport never sees an API key. */
  model: LanguageModelV4;
  providerId: string;
  modelId: string;
  abortSignal?: AbortSignal;
}

export interface ChatStreamCallbacks {
  onPart(part: ChatPart): void;
  onEnd(final: ChatMessage): void;
  onError(error: ChatError): void;
}

export interface ChatStreamHandle {
  /**
   * Stop rendering this stream. Web: aborts the provider request. Desktop: rendering only — the
   * backend request completes regardless (no Rust cancel command exists yet).
   */
  detach(): void;
  /** Resolves when the stream has settled (completed, errored, or detached). */
  done: Promise<void>;
}

export interface ChatTransport {
  stream(request: ChatRequest, callbacks: ChatStreamCallbacks): ChatStreamHandle;
}

type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
type ListenFn = <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;

/** Only text parts are sent to the model in this stage; tool parts arrive with stage 5. */
function textOfParts(parts: ReadonlyArray<ChatPart>): string {
  return parts.filter((part) => part.type === "text").map((part) => (part as { text: string }).text).join("");
}

function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

function isAbort(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && error.name === "AbortError";
}

/** Runs `promise` with a hard ceiling; a timeout rejects with a named error the caller maps to "Timed out". */
function withTimeout<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new DOMException("Timed out", "TimeoutError")), ms);
    const onAbort = () => reject(new DOMException("Cancelled", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => { clearTimeout(timer); signal.removeEventListener("abort", onAbort); resolve(value); },
      (error) => { clearTimeout(timer); signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

/** The gate used when the caller supplies none: run free tools, refuse anything that needs a learner's OK. */
const defaultApproval: ApprovalGate = {
  request: async () => false,
};

/**
 * Maps our tool definitions onto AI SDK `tool()` objects. The `tool-call` part is emitted from inside
 * `execute` (which receives the authoritative `toolCallId`) so the `tool-call` → `tool-result` order
 * never depends on how `fullStream` interleaves tool parts with text.
 */
function toAiSdkTools(
  defs: ReadonlyArray<ToolDefinition>,
  ctx: Omit<ToolContext, "approval">,
  approval: ApprovalGate,
  callbacks: ChatStreamCallbacks,
): ToolSet {
  const out: ToolSet = {};
  for (const def of defs) {
    out[def.name] = tool({
      description: def.description,
      inputSchema: def.inputSchema,
      execute: async (args: unknown, options: { toolCallId: string }) => {
        callbacks.onPart({ type: "tool-call", toolCallId: options.toolCallId, toolName: def.name, args });
        let result: ToolResult;
        try {
          if (def.needsApproval && !(await approval.request(def.name, args))) {
            result = { text: "Denied", isError: true };
          } else {
            result = await withTimeout(def.execute(args, { ...ctx, approval }), def.timeoutMs, ctx.signal);
          }
        } catch (error) {
          result = {
            text: isAbort(error) ? "Cancelled" : error instanceof Error ? error.message : String(error),
            isError: true,
          };
        }
        callbacks.onPart({ type: "tool-result", toolCallId: options.toolCallId, result: result.text, isError: result.isError });
        return result;
      },
    });
  }
  return out;
}

function finalAssistantMessage(request: ChatRequest, parts: ReadonlyArray<ChatPart>): ChatMessage {
  return {
    id: newRequestId(),
    threadId: request.threadId,
    role: "assistant",
    parts: [...parts],
    createdAt: new Date().toISOString(),
    model: request.modelId,
    provider: request.providerId,
    status: "complete",
  };
}

/** Coalesces consecutive text (and reasoning) deltas so the final message holds whole paragraphs, not crumbs. */
function coalesce(parts: ReadonlyArray<ChatPart>): ChatPart[] {
  const out: ChatPart[] = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (last && (part.type === "text" || part.type === "reasoning") && last.type === part.type) {
      out[out.length - 1] = { ...last, text: (last as { text: string }).text + part.text } as ChatPart;
    } else {
      out.push(part);
    }
  }
  return out;
}

export function webChatTransport(): ChatTransport {
  return {
    stream(request, callbacks) {
      const controller = new AbortController();
      if (request.abortSignal) {
        if (request.abortSignal.aborted) controller.abort();
        else request.abortSignal.addEventListener("abort", () => controller.abort(), { once: true });
      }
      let detached = false;
      let settled = false;
      let resolveDone!: () => void;
      const done = new Promise<void>((resolve) => { resolveDone = resolve; });
      const settle = () => {
        if (!settled) {
          settled = true;
          resolveDone();
        }
      };

      const parts: ChatPart[] = [];
      let failure: ChatError | null = null;
      const toolCtx = { threadId: request.threadId, moduleId: request.moduleId, signal: controller.signal };
      const approval = request.approval ?? defaultApproval;
      try {
        const result = streamText({
          model: request.model,
          system: request.context ? contextSystemPrompt(request.context) : undefined,
          messages: request.messages.map((message) => ({
            role: message.role === "assistant" ? ("assistant" as const) : ("user" as const),
            content: textOfParts(message.parts),
          })),
          ...(request.tools?.length
            ? { tools: toAiSdkTools(request.tools, toolCtx, approval, callbacks), stopWhen: isStepCount(8) }
            : {}),
          abortSignal: controller.signal,
          onError: (error) => {
            if (isAbort(error)) return;
            failure = classifyTransportError(error);
          },
        });
        (async () => {
          try {
            for await (const part of result.fullStream) {
              if (detached) break;
              if (part.type === "text-delta") {
                // streamText's fullStream exposes `text` (the provider-level part uses `delta`;
                // the SDK re-wraps it). Verified against ai@7.1.23 dist/parse-partial-json-*.d.ts.
                const piece: ChatPart = { type: "text", text: part.text };
                parts.push(piece);
                callbacks.onPart(piece);
              } else if (part.type === "reasoning-delta") {
                const piece: ChatPart = { type: "reasoning", text: part.text };
                parts.push(piece);
                callbacks.onPart(piece);
              } else if (part.type === "abort") {
                // The SDK aborted (our detach). Treat exactly like a thrown AbortError: settle silently.
                break;
              } else if (part.type === "error") {
                throw part.error;
              }
            }
          } catch (error) {
            if (!isAbort(error)) failure = classifyTransportError(error);
          }
          if (detached) {
            settle();
            return;
          }
          if (failure) callbacks.onError(failure);
          else callbacks.onEnd(finalAssistantMessage(request, coalesce(parts)));
          settle();
        })();
      } catch (error) {
        // streamText threw synchronously (bad model, invalid options): surface it, never leave `done` hanging.
        if (!detached) callbacks.onError(classifyTransportError(error));
        settle();
      }

      return {
        detach: () => {
          detached = true;
          controller.abort();
          settle();
        },
        done,
      };
    },
  };
}

/** Mirrors `CloudChatRequest` in src-tauri/src/cloud_providers.rs — camelCase keys are the serde contract. */
interface CloudChatRequest {
  requestId: string;
  provider: string;
  model: string | null;
  baseUrl: null;
  moduleTitle: string;
  mode: string;
  objectives: string[];
  currentStep: string;
  stateJson: string;
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  maxReplyTokens: number;
  systemPrompt: string | null;
}

/** Builds the Rust-side request for one model turn of the Desktop tool loop (ruling #1 on the prompt). */
function cloudRequestFor(
  request: ChatRequest,
  turns: ReadonlyArray<LoopTurn>,
  requestId: string,
  withTools: boolean,
): CloudChatRequest {
  const last = turns[turns.length - 1];
  const history = turns.slice(0, -1).slice(-8);
  return {
    requestId,
    provider: request.providerId,
    model: request.modelId,
    baseUrl: null,
    moduleTitle: request.context?.moduleTitle ?? "",
    mode: request.context?.mode ?? "standard",
    objectives: request.context?.objectives ?? [],
    currentStep: request.context?.currentStep ?? "",
    stateJson: request.context?.stateJson ?? "{}",
    message: last?.content ?? "",
    history: history.map((turn) => ({ role: turn.role, content: turn.content })),
    maxReplyTokens: DEFAULT_MAX_REPLY_TOKENS,
    // Ruling #1: the template first, the tool preamble after it. Rust replaces its default template
    // with this string and then renders the `{…}` placeholders into it; because it truncates from
    // the tail at 4,000 chars, putting the preamble last means truncation can only clip tool
    // descriptions, never the lab context. No tools → `null`, exactly as before.
    systemPrompt: withTools ? `${TEMPLATE}\n\n${toolPreamble(request.tools ?? [])}` : null,
  };
}

export function desktopChatTransport(invokeFn: InvokeFn, listenFn: ListenFn): ChatTransport {
  return {
    stream(request, callbacks) {
      const requestId = newRequestId();
      const lastUser = [...request.messages].reverse().find((message) => message.role === "user");
      const prior = request.messages.slice(0, lastUser ? request.messages.indexOf(lastUser) : 0);
      const turnsOf = (messages: ReadonlyArray<ChatMessage>): LoopTurn[] =>
        messages.slice(-8).map((message) => ({
          role: message.role === "assistant" ? "assistant" : "user",
          content: textOfParts(message.parts),
        }));

      let detached = false;
      let settled = false;
      let resolveDone!: () => void;
      const done = new Promise<void>((resolve) => { resolveDone = resolve; });
      let unlisten: (() => void) | undefined;
      const settle = () => {
        if (settled) return;
        settled = true;
        unlisten?.();
        resolveDone();
      };
      const parts: ChatPart[] = [];
      const toolAbort = new AbortController();
      if (request.abortSignal) {
        if (request.abortSignal.aborted) toolAbort.abort();
        else request.abortSignal.addEventListener("abort", () => toolAbort.abort(), { once: true });
      }

      if (request.tools?.length) {
        // Desktop tool loop (text protocol). Only the FINAL reply is streamed as a part: the
        // intermediate replies carry `<tool_call>` markup the learner should never see. Late
        // `local-chat-chunk` events still arrive for every step; they are ignored here and the
        // final text is emitted once, whole.
        const approval = request.approval ?? defaultApproval;
        const ctx: ToolContext = { threadId: request.threadId, moduleId: request.moduleId, signal: toolAbort.signal, approval };
        const question = lastUser ? textOfParts(lastUser.parts) : "";
        const priorTurns: LoopTurn[] = turnsOf(prior);
        const run = runToolLoop({
          question,
          tools: request.tools,
          ctx,
          // The runtime's approval gate matches a request to the `tool-call` part by id, so the
          // call part must be emitted BEFORE the gate is consulted; the same id rides the result
          // part so the card pairs them. Late parts after detach are dropped with everything else.
          onToolCall: (name, args, id) => {
            if (detached) return;
            callbacks.onPart({ type: "tool-call", toolCallId: id, toolName: name, args });
          },
          onToolResult: (id, ok, text) => {
            if (detached) return;
            callbacks.onPart({ type: "tool-result", toolCallId: id, result: text, isError: !ok });
          },
          callModel: async (turns) => {
            const stepRequest = cloudRequestFor(request, [...priorTurns, ...turns], newRequestId(), true);
            return invokeFn<string>("cloud_chat", { request: stepRequest });
          },
        });
        void run.then(
          ({ final }) => {
            if (detached) {
              settle();
              return;
            }
            if (final) callbacks.onPart({ type: "text", text: final });
            callbacks.onEnd(finalAssistantMessage(request, final ? [{ type: "text", text: final }] : []));
            settle();
          },
          (error) => {
            if (!detached) callbacks.onError(classifyTransportError(error));
            settle();
          },
        );
        return {
          detach: () => {
            detached = true;
            toolAbort.abort();
            settle();
          },
          done,
        };
      }

      const cloudRequest: CloudChatRequest = {
        requestId,
        provider: request.providerId,
        model: request.modelId,
        baseUrl: null,
        moduleTitle: request.context?.moduleTitle ?? "",
        mode: request.context?.mode ?? "standard",
        objectives: request.context?.objectives ?? [],
        currentStep: request.context?.currentStep ?? "",
        stateJson: request.context?.stateJson ?? "{}",
        message: lastUser ? textOfParts(lastUser.parts) : "",
        history: turnsOf(prior),
        maxReplyTokens: DEFAULT_MAX_REPLY_TOKENS,
        systemPrompt: null,
      };

      void listenFn<LocalChatChunk>("local-chat-chunk", ({ payload }) => {
        if (detached || payload.requestId !== requestId || !payload.content) return;
        const piece: ChatPart = { type: "text", text: payload.content };
        parts.push(piece);
        callbacks.onPart(piece);
      }).then((stop) => {
        unlisten = stop;
        if (settled) stop();
      });

      invokeFn<string>("cloud_chat", { request: cloudRequest }).then(
        (reply) => {
          if (detached) {
            settle();
            return;
          }
          // Rust emits the same text over the event stream; prefer the assembled reply it resolved with.
          callbacks.onEnd(finalAssistantMessage(request, reply ? [{ type: "text", text: reply }] : coalesce(parts)));
          settle();
        },
        (error) => {
          if (!detached) callbacks.onError(classifyTransportError(error));
          settle();
        },
      );

      return {
        detach: () => {
          detached = true;
          settle();
        },
        done,
      };
    },
  };
}

let cached: ChatTransport | undefined;

/** The transport for this platform, chosen once. Desktop proxies through Rust; Web streams in-browser. */
export function chatTransport(): ChatTransport {
  if (!cached) {
    cached = isDesktop()
      ? desktopChatTransport(invoke as InvokeFn, listen as unknown as ListenFn)
      : webChatTransport();
  }
  return cached;
}
