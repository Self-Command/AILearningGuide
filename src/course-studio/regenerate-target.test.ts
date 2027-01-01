import { describe, expect, it } from "vitest";
import { parseRegenerateTarget } from "./regenerate-target";

describe("parseRegenerateTarget", () => {
  it("passes a step name through", () => {
    expect(parseRegenerateTarget("lab")).toBe("lab");
    expect(parseRegenerateTarget("  content ")).toBe("content");
  });

  it("parses the UI's \"<mode>/<heading>\" form into a section target", () => {
    expect(parseRegenerateTarget("plain/What to notice")).toEqual({
      mode: "plain",
      sectionHeading: "What to notice",
    });
  });

  it("keeps slashes inside the heading", () => {
    expect(parseRegenerateTarget("simple/Try this: a/b")).toEqual({
      mode: "simple",
      sectionHeading: "Try this: a/b",
    });
  });

  it("refuses anything a step-or-section reading would get wrong", () => {
    expect(parseRegenerateTarget("")).toBeNull();
    expect(parseRegenerateTarget("not-a-step")).toBeNull();
    expect(parseRegenerateTarget("french/What to notice")).toBeNull();
    expect(parseRegenerateTarget("plain/")).toBeNull();
  });
});
