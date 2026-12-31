import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import { RpcHost, PROTOCOL_VERSION } from "./protocol";
import { buildInner, buildWrapper, writeFrameDocument } from "./wrapper";

/** jsdom reports the source of every frame message as null; the wrapper accepts null only under test. */
const TEST_MODE = import.meta.env.MODE === "test";

/**
 * A real browser always sets `source` to the frame's window, so a message whose
 * source is anything else did not come from the courseware and is ignored. jsdom
 * reports `null` for every frame message, so under test — and only under test —
 * a null source is taken as the frame's.
 */
export function isFrameMessage(source: MessageEvent["source"], frameWindow: Window | null | undefined, testMode: boolean): boolean {
  return source === frameWindow || (testMode && source === null);
}

export interface CoursewareFrameProps {
  /** The courseware HTML. It is wrapped in the inner document's CSP before it runs. */
  source: string;
  /** Capabilities the frame may call on the host. Defaults to none. */
  capabilities?: string[];
  timeoutMs?: number;
  /** Answers an RPC call from the frame. Absent means every call is `CAP_DENIED`-equivalent. */
  onResult?: (cap: string, method: string, args: unknown) => Promise<unknown>;
  /** Log and error lines the frame emits on its own window. */
  onLog?: (line: string) => void;
  /** The inner frame loaded a second time, i.e. tried to navigate. */
  onNavigated?: (url: string) => void;
  /** How often the wrapper reports it is alive. Default 1000 ms. */
  heartbeatMs?: number;
  /** How long without a heartbeat counts as a stall. Default 3000 ms. */
  stallMs?: number;
  /** The frame stopped answering heartbeats and was rebuilt. */
  onStall?: () => void;
  className?: string;
}

/**
 * Mounts AI-generated courseware inside a double-`srcdoc` sandbox and hosts the
 * RPC channel for it.
 *
 * The outer iframe only ever holds our wrapper document; the wrapper creates the
 * inner frame that runs `source`. The host never puts model output directly in a
 * frame it controls, and never gives the inner frame `allow-same-origin`.
 */
export function CoursewareFrame({
  source,
  capabilities = [],
  timeoutMs = 5_000,
  onResult,
  onLog,
  onNavigated,
  heartbeatMs = 1_000,
  stallMs = 3_000,
  onStall,
  className,
}: CoursewareFrameProps): JSX.Element {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const propsRef = useRef({ onResult, onLog, onNavigated, onStall, capabilities, timeoutMs, source });
  propsRef.current = { onResult, onLog, onNavigated, onStall, capabilities, timeoutMs, source };
  // Bumped on stall so React discards the old iframe and mounts a fresh one.
  const [generation, setGeneration] = useState(0);
  // Ticks since the last heartbeat. A counter rather than a clock: under fake timers
  // the clock never moves, and a stalled frame's own clock is not trustworthy anyway.
  const ticksSinceBeat = useRef(0);

  // The RPC host dispatches by capability name, so every allowed capability gets its
  // own handler. Handlers read the latest props through a ref so a re-render never
  // drops an in-flight call.
  const host = useMemo(() => {
    const handlers: Record<string, (method: string, args: unknown) => Promise<unknown>> = {};
    for (const cap of capabilities) {
      handlers[cap] = async (method, args) => propsRef.current.onResult?.(cap, method, args) ?? null;
    }
    return new RpcHost(capabilities, timeoutMs, handlers);
  }, [capabilities, timeoutMs]);

  const post = useCallback((message: unknown) => {
    const win = frameRef.current?.contentWindow;
    win?.postMessage(message, "*");
  }, []);

  // Receive everything the wrapper relays (it posts to parent.window).
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const fromFrame = isFrameMessage(event.source, frameRef.current?.contentWindow, TEST_MODE);
      if (!fromFrame) return;
      const data = event.data as Record<string, unknown>;
      if (!data || typeof data !== "object" || data.v !== PROTOCOL_VERSION) return;

      if (data.type === "heartbeat") {
        ticksSinceBeat.current = 0;
        return;
      }
      if (data.type === "ready") {
        post({ v: PROTOCOL_VERSION, type: "content", html: buildInner(propsRef.current.source) });
        return;
      }
      if (data.type === "log" && typeof data.line === "string") {
        propsRef.current.onLog?.(data.line);
        return;
      }
      if (data.type === "error" && typeof data.message === "string") {
        propsRef.current.onLog?.(`error: ${data.message}`);
        return;
      }
      if (data.type === "navigated" && typeof data.url === "string") {
        propsRef.current.onNavigated?.(data.url);
        return;
      }
      void host.handle(data, post);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [host, post]);

  // The watchdog. A frame that stops sending heartbeats is stuck (an infinite loop in
  // the courseware blocks its own timers, so no other signal would arrive); the only
  // reliable way out is to discard the frame and mount a new one. It ticks at the
  // heartbeat interval and counts missed beats, so `stallMs / heartbeatMs` missed
  // beats in a row is a stall.
  useEffect(() => {
    const ticksPerStall = Math.max(1, Math.floor(stallMs / Math.max(1, heartbeatMs)));
    const timer = window.setInterval(() => {
      ticksSinceBeat.current += 1;
      if (ticksSinceBeat.current >= ticksPerStall) {
        ticksSinceBeat.current = 0;
        propsRef.current.onStall?.();
        setGeneration((value) => value + 1);
      }
    }, heartbeatMs);
    return () => window.clearInterval(timer);
  }, [heartbeatMs, stallMs]);

  // Mount the wrapper. jsdom does not execute a `srcdoc` document's scripts, so the
  // host writes the document explicitly; a real browser would have loaded it from
  // `srcdoc` and this write is idempotent for it. Re-runs on every generation.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    ticksSinceBeat.current = 0;
    writeFrameDocument(frame, buildWrapper(heartbeatMs, TEST_MODE));
  }, [generation, heartbeatMs]);

  return (
    <iframe
      key={generation}
      ref={frameRef}
      className={className}
      title="courseware-sandbox"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={buildWrapper(heartbeatMs, TEST_MODE)}
    />
  );
}
