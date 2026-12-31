import { describe, expect, it } from "vitest";
import { INNER_CSP, WRAPPER_CSP, withCsp } from "./csp";

describe("sandbox csp", () => {
  it("prepends the meta before any author markup", () => {
    const doc = withCsp("<h1>hi</h1>");
    expect(doc.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(doc.indexOf("<h1>"));
    expect(doc.startsWith("<!doctype html>")).toBe(true);
  });
  it("denies network and frames in the inner document", () => {
    expect(INNER_CSP).toContain("connect-src 'none'");
    expect(INNER_CSP).toContain("default-src 'none'");
    expect(INNER_CSP).not.toContain("frame-src");
  });
  it("the wrapper additionally denies child frames", () => {
    expect(WRAPPER_CSP).toContain("frame-src 'none'");
  });
});
