// @vitest-environment jsdom
import { act, fireEvent } from "@testing-library/react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CoursewareFrame, isFrameMessage } from "./CoursewareFrame";

describe("isFrameMessage", () => {
  it("rejects a null source outside test mode and accepts it under test", () => {
    const frameWindow = {} as Window;
    expect(isFrameMessage(frameWindow, frameWindow, false)).toBe(true);
    expect(isFrameMessage(null, frameWindow, false)).toBe(false);
    expect(isFrameMessage({} as Window, frameWindow, false)).toBe(false);
    expect(isFrameMessage(null, frameWindow, true)).toBe(true);
  });
});

describe("CoursewareFrame", () => {
  it("connects to the shared supervisor and rebuilds on a stall it reports", async () => {
    // A fake SharedWorker: records the port the frame connects with and lets the test
    // post a stall back through it, which is exactly what the worker does.
    const posted: Array<Record<string, unknown>> = [];
    let portOnMessage: ((event: MessageEvent) => void) | null = null;
    class FakeSharedWorker {
      port = {
        postMessage: (message: Record<string, unknown>) => posted.push(message),
        addEventListener: (_type: string, listener: (event: MessageEvent) => void) => {
          portOnMessage = listener;
        },
        start: () => undefined,
      };
    }
    vi.stubGlobal("SharedWorker", FakeSharedWorker);
    try {
      const onStall = vi.fn();
      const { container } = render(<CoursewareFrame source="<p>x</p>" onStall={onStall} />);
      const first = container.querySelector("iframe")!;
      expect(posted.some((message) => message.type === "connect")).toBe(true);
      // The wrapper's first heartbeat is relayed as a beat once the frame's script runs.
      await waitFor(() => expect(posted.some((message) => message.type === "beat")).toBe(true), { timeout: 3000 });

      const frameId = String(posted.find((message) => message.type === "connect")!.frameId);
      expect(portOnMessage).not.toBeNull();
      act(() => {
        portOnMessage!({ data: { type: "stall", frameId } } as MessageEvent);
      });
      expect(onStall).toHaveBeenCalledTimes(1);
      expect(container.querySelector("iframe")).not.toBe(first);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("ignores a stall reported for another frame", () => {
    const posted: Array<Record<string, unknown>> = [];
    let portOnMessage: ((event: MessageEvent) => void) | null = null;
    class FakeSharedWorker {
      port = {
        postMessage: (message: Record<string, unknown>) => posted.push(message),
        addEventListener: (_type: string, listener: (event: MessageEvent) => void) => {
          portOnMessage = listener;
        },
        start: () => undefined,
      };
    }
    vi.stubGlobal("SharedWorker", FakeSharedWorker);
    try {
      const onStall = vi.fn();
      render(<CoursewareFrame source="<p>x</p>" onStall={onStall} />);
      act(() => {
        portOnMessage!({ data: { type: "stall", frameId: "someone-else" } } as MessageEvent);
      });
      expect(onStall).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back to the in-page watchdog when SharedWorker is unavailable", async () => {
    vi.useFakeTimers();
    // jsdom has no SharedWorker at all, which is the fallback condition.
    const onStall = vi.fn();
    const { container } = render(<CoursewareFrame source="<p>x</p>" heartbeatMs={100} stallMs={350} onStall={onStall} />);
    const first = container.querySelector("iframe")!;
    first.contentWindow!.close();
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(onStall).toHaveBeenCalledTimes(1);
    expect(container.querySelector("iframe")).not.toBe(first);
    vi.useRealTimers();
  });

  it("renders an outer iframe with only allow-scripts", () => {
    const { container } = render(<CoursewareFrame source="<p>x</p>" />);
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("srcdoc")).toContain("frame-src 'none'");
  });
  it("blocks network from inside the frame", async () => {
    const onLog = vi.fn();
    render(<CoursewareFrame source={`<script>fetch("https://example.com").then(()=>parent.postMessage({v:1,type:"error",message:"LEAK"},"*")).catch(e=>parent.postMessage({v:1,type:"log",line:"blocked:"+e.name},"*"))</script>`} onLog={onLog} />);
    await waitFor(() => expect(onLog).toHaveBeenCalledWith(expect.stringContaining("blocked:")), { timeout: 3000 });
    expect(onLog.mock.calls.flat().some((l) => String(l).includes("LEAK"))).toBe(false);
  });
  it("reports navigation attempts and survives them", async () => {
    const onNav = vi.fn();
    const { container } = render(<CoursewareFrame source={`<script>location.href="https://evil.example/"</script>`} onNavigated={onNav} />);
    await waitFor(() => expect(onNav).toHaveBeenCalled(), { timeout: 3000 });
    expect(container.querySelector("iframe")).not.toBeNull();
  });
  it("rebuilds the frame when the heartbeat stops", async () => {
    vi.useFakeTimers();
    const onStall = vi.fn();
    const { container } = render(<CoursewareFrame source="<p>x</p>" heartbeatMs={100} stallMs={350} onStall={onStall} />);
    const first = container.querySelector("iframe")!;
    // In jsdom the wrapper really runs (the host writes its document in), so its
    // heartbeat really arrives. A stalled frame is one that has stopped running its
    // timers; closing the window does exactly that and nothing else.
    first.contentWindow!.close();
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(onStall).toHaveBeenCalledTimes(1);
    expect(container.querySelector("iframe")).not.toBe(first);
    vi.useRealTimers();
  });
});
