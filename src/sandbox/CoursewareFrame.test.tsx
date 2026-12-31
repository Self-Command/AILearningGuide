// @vitest-environment jsdom
import { act, fireEvent } from "@testing-library/react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CoursewareFrame } from "./CoursewareFrame";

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
});
