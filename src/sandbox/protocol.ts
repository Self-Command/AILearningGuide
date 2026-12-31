/**
 * The message protocol between a sandboxed courseware frame and its host.
 *
 * Pure TypeScript: no DOM, no React, no timers beyond the global ones, so the
 * same module runs unchanged on both ends of a `MessageChannel` and unit-tests
 * in a bare Node environment. Transport is injected (`post`/`reply`), so the
 * protocol never touches `window` or a `MessagePort` directly.
 */

export const PROTOCOL_VERSION = 1 as const;

/** Capabilities a frame may ask the host for. The allow-list is per frame. */
export type CapName = "heartbeat" | "log" | "sdk.pure" | "sdk.host" | "nav";

export type RpcErrorCode = "CAP_DENIED" | "TIMEOUT" | "BAD_ARGS" | "BUSY" | "INTERNAL";

export interface RpcError {
  code: RpcErrorCode;
  message: string;
}

/** A call from the frame to the host. */
export interface RpcRequest {
  v: typeof PROTOCOL_VERSION;
  type: "call";
  id: string;
  cap: string;
  method: string;
  args: unknown;
}

/** The host's answer to one call, by id. */
export type RpcResponse =
  | { v: typeof PROTOCOL_VERSION; type: "result"; id: string; ok: true; value: unknown }
  | { v: typeof PROTOCOL_VERSION; type: "result"; id: string; ok: false; error: RpcError };

/** One-way events either side may emit; every variant carries the protocol version. */
export type RpcEvent =
  | { v: typeof PROTOCOL_VERSION; type: "handshake"; capabilities: string[] }
  | { v: typeof PROTOCOL_VERSION; type: "handshake:ack"; sessionId: string; allowed: string[]; timeoutMs: number }
  | { v: typeof PROTOCOL_VERSION; type: "navigated"; url: string }
  | { v: typeof PROTOCOL_VERSION; type: "error"; message: string };

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: RpcError) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Minimal shape check shared by both ends so malformed traffic is dropped uniformly. */
function isRpcRequest(message: unknown): message is RpcRequest {
  if (!message || typeof message !== "object") return false;
  const candidate = message as Record<string, unknown>;
  return (
    candidate.v === PROTOCOL_VERSION &&
    candidate.type === "call" &&
    typeof candidate.id === "string" &&
    typeof candidate.cap === "string" &&
    typeof candidate.method === "string"
  );
}

function isRpcResponse(message: unknown): message is RpcResponse {
  if (!message || typeof message !== "object") return false;
  const candidate = message as Record<string, unknown>;
  if (candidate.v !== PROTOCOL_VERSION || candidate.type !== "result" || typeof candidate.id !== "string") {
    return false;
  }
  if (candidate.ok === true) return true;
  if (candidate.ok === false) {
    const error = candidate.error;
    return Boolean(error && typeof error === "object" && typeof (error as RpcError).code === "string");
  }
  return false;
}

/**
 * Request ids come from `crypto.randomUUID` where it exists. The client also runs
 * inside the sandboxed frame, which on non-secure origins (http:// dev previews,
 * file://) has no `randomUUID`; there, a random suffix plus a timestamp keeps ids
 * unique enough for the lifetime of one frame.
 */
function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

/** The frame side: sends calls, matches replies by id, and times out unanswered ones. */
export class RpcClient {
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly post: (message: unknown) => void,
    private readonly allowed: readonly string[],
    private readonly timeoutMs: number,
  ) {}

  call<T>(cap: string, method: string, args: unknown): Promise<T> {
    if (!this.allowed.includes(cap)) {
      return Promise.reject({ code: "CAP_DENIED", message: `Capability "${cap}" is not allowed on this client` } satisfies RpcError);
    }
    const id = newRequestId();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject({ code: "TIMEOUT", message: `Call ${cap}.${method} (${id}) got no answer within ${this.timeoutMs} ms` });
      }, this.timeoutMs);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      this.post({ v: PROTOCOL_VERSION, type: "call", id, cap, method, args } satisfies RpcRequest);
    });
  }

  /** Feed one message from the host. Replies for unknown ids are dropped. */
  handle(message: unknown): void {
    if (!isRpcResponse(message)) return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.ok) pending.resolve(message.value);
    else pending.reject(message.error);
  }
}

type HostHandler = (method: string, args: unknown) => Promise<unknown>;

/** The host side: validates calls against an allow-list and dispatches to handlers. */
export class RpcHost {
  constructor(
    private readonly allowed: readonly string[],
    private readonly timeoutMs: number,
    private readonly handlers: Readonly<Record<string, HostHandler>>,
  ) {}

  /**
   * Handle one message from the frame. Malformed traffic is ignored rather than
   * answered, so a buggy or hostile frame cannot make the host reply to garbage.
   */
  async handle(message: unknown, reply: (message: unknown) => void): Promise<void> {
    if (!isRpcRequest(message)) return;
    const { id, cap, method, args } = message;
    if (!this.allowed.includes(cap)) {
      reply({
        v: PROTOCOL_VERSION,
        type: "result",
        id,
        ok: false,
        error: { code: "CAP_DENIED", message: `Capability "${cap}" is not allowed on this host` },
      } satisfies RpcResponse);
      return;
    }
    const handler = this.handlers[cap];
    if (!handler) {
      reply({
        v: PROTOCOL_VERSION,
        type: "result",
        id,
        ok: false,
        error: { code: "INTERNAL", message: `Capability "${cap}" is allowed but has no handler` },
      } satisfies RpcResponse);
      return;
    }
    try {
      const value = await handler(method, args);
      reply({ v: PROTOCOL_VERSION, type: "result", id, ok: true, value } satisfies RpcResponse);
    } catch (error) {
      reply({
        v: PROTOCOL_VERSION,
        type: "result",
        id,
        ok: false,
        error: {
          code: "INTERNAL",
          message: error instanceof Error ? error.message : String(error),
        },
      } satisfies RpcResponse);
    }
  }
}
