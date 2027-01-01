import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { registerTool, resetToolsForTests, toolsFor } from "./registry";
import type { ToolContext, ToolDefinition } from "./types";

function definition(name: string, overrides: Partial<ToolDefinition> = {}): ToolDefinition {
  return {
    name,
    description: `${name} tool`,
    inputSchema: z.object({}),
    needsApproval: false,
    execute: async () => ({ text: name }),
    timeoutMs: 8_000,
    ...overrides,
  };
}

const names = (opts: { web: boolean; scoped: boolean }) => toolsFor(opts).map((tool) => tool.name);

describe("tool registry", () => {
  beforeEach(() => {
    resetToolsForTests();
    registerTool(definition("search_course"));
    registerTool(definition("get_current_lab_state"));
    registerTool(definition("open_module"));
    registerTool(definition("web_search"));
    registerTool(definition("read_url"));
  });

  it("returns only the course search when neither web nor a lab is in scope", () => {
    expect(names({ web: false, scoped: false })).toEqual(["search_course"]);
  });

  it("adds the lab tools when a lab is in scope", () => {
    expect(names({ web: false, scoped: true })).toEqual([
      "search_course",
      "get_current_lab_state",
      "open_module",
    ]);
  });

  it("adds the web tools when the web toggle is on", () => {
    expect(names({ web: true, scoped: false })).toEqual(["search_course", "web_search", "read_url"]);
  });

  it("returns everything in registration order when both are on", () => {
    expect(names({ web: true, scoped: true })).toEqual([
      "search_course",
      "get_current_lab_state",
      "open_module",
      "web_search",
      "read_url",
    ]);
  });

  it("passes unknown tools through regardless of the flags", () => {
    registerTool(definition("mcp_example_ping"));
    expect(names({ web: false, scoped: false })).toEqual(["search_course", "mcp_example_ping"]);
  });

  it("never returns a tool whose flag is false", () => {
    for (const web of [false, true]) {
      for (const scoped of [false, true]) {
        const returned = names({ web, scoped });
        if (!web) expect(returned).not.toContain("web_search");
        if (!web) expect(returned).not.toContain("read_url");
        if (!scoped) expect(returned).not.toContain("get_current_lab_state");
        if (!scoped) expect(returned).not.toContain("open_module");
      }
    }
  });

  it("rejects a duplicate name", () => {
    expect(() => registerTool(definition("search_course"))).toThrow(/search_course/);
  });

  it("keeps the registered tool's definition intact", () => {
    const ctx = { threadId: "t", moduleId: null, signal: new AbortController().signal, approval: { request: async () => true } } satisfies ToolContext;
    const tool = toolsFor({ web: false, scoped: false })[0];
    return expect(tool.execute({}, ctx)).resolves.toEqual({ text: "search_course" });
  });
});
