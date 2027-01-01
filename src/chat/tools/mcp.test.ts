import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createMcpTools, validateJsonSchema, mcpToolName } from "./mcp";
import type { McpToolInfo } from "@app/platform/mcp";

const ping: McpToolInfo = {
  name: "ping",
  description: "Replies with pong",
  inputSchema: {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"],
  },
};

const ctx = () => ({
  threadId: "t",
  moduleId: null,
  signal: new AbortController().signal,
  approval: { request: async () => true },
});

describe("mcpToolName", () => {
  it("namespaces by host so a built-in can never be shadowed", () => {
    expect(mcpToolName("https://example.com/mcp", "ping")).toBe("mcp_example_com_ping");
    expect(mcpToolName("http://localhost:8000/x", "do_it")).toBe("mcp_localhost_8000_do_it");
  });
  it("falls back to a stable placeholder when the URL cannot be parsed", () => {
    expect(mcpToolName("not a url", "ping")).toBe("mcp_server_ping");
  });
});

describe("createMcpTools", () => {
  it("maps every remote tool to a namespaced ToolDefinition", async () => {
    const listTools = vi.fn(async () => [ping]);
    const callTool = vi.fn(async () => "pong");
    const tools = await createMcpTools({ serverUrl: "https://example.com/mcp", listTools, callTool, trusted: true });
    expect(tools).toHaveLength(1);
    expect(tools[0].name).toBe("mcp_example_com_ping");
    expect(tools[0].description).toBe("Replies with pong");
    expect(tools[0].timeoutMs).toBe(15_000);
    expect(tools[0].needsApproval).toBe(false);
  });

  it("flips needsApproval with the trusted flag", async () => {
    const deps = { serverUrl: "https://example.com/mcp", listTools: async () => [ping], callTool: async () => "x" };
    expect((await createMcpTools({ ...deps, trusted: false }))[0].needsApproval).toBe(true);
    expect((await createMcpTools({ ...deps, trusted: true }))[0].needsApproval).toBe(false);
  });

  it("falls back to the tool name when the server sends no description", async () => {
    const tools = await createMcpTools({
      serverUrl: "https://example.com/mcp",
      listTools: async () => [{ ...ping, description: null }],
      callTool: async () => "x",
      trusted: true,
    });
    expect(tools[0].description).toBe("ping");
  });

  it("calls the server with the raw tool name and the arguments", async () => {
    const callTool = vi.fn(async () => "pong");
    const tools = await createMcpTools({ serverUrl: "https://example.com/mcp", listTools: async () => [ping], callTool, trusted: true });
    const result = await tools[0].execute({ id: "7" }, ctx());
    expect(callTool).toHaveBeenCalledWith("https://example.com/mcp", "ping", { id: "7" });
    expect(result).toEqual({ text: "pong", isError: false });
  });

  it("rejects arguments that miss a required key before calling the server", async () => {
    const callTool = vi.fn(async () => "never");
    const tools = await createMcpTools({ serverUrl: "https://example.com/mcp", listTools: async () => [ping], callTool, trusted: true });
    const result = await tools[0].execute({}, ctx());
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/id/);
    expect(callTool).not.toHaveBeenCalled();
  });

  it("reports a server error as an error result instead of throwing", async () => {
    const tools = await createMcpTools({
      serverUrl: "https://example.com/mcp",
      listTools: async () => [ping],
      callTool: async () => {
        throw new Error("boom");
      },
      trusted: true,
    });
    const result = await tools[0].execute({ id: "1" }, ctx());
    expect(result.isError).toBe(true);
    expect(result.text).toContain("boom");
  });

  it("uses a permissive zod object so any JSON object passes the SDK's schema", async () => {
    const tools = await createMcpTools({ serverUrl: "https://example.com/mcp", listTools: async () => [ping], callTool: async () => "x", trusted: true });
    expect(z.object({}).passthrough().safeParse({ anything: 1 }).success).toBe(true);
    expect(tools[0].inputSchema.safeParse({ id: "1", extra: true }).success).toBe(true);
  });
});

describe("validateJsonSchema", () => {
  const schema = { type: "object", required: ["a", "b"] };
  it("accepts an object with every required key", () => {
    expect(validateJsonSchema({ a: 1, b: 2 }, schema)).toBeNull();
  });
  it("reports a missing required key by name", () => {
    expect(validateJsonSchema({ a: 1 }, schema)).toMatch(/b/);
  });
  it("rejects a non-object when the schema says object", () => {
    expect(validateJsonSchema([1, 2], schema)).toMatch(/object/i);
  });
  it("accepts anything when the schema has no type or required list", () => {
    expect(validateJsonSchema("anything", {})).toBeNull();
    expect(validateJsonSchema(42, { type: "object" })).toMatch(/object/i);
  });
});
