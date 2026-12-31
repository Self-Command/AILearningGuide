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
