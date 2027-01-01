import { describe, expect, it, vi } from "vitest";
import { ChatError } from "@app/chat/errors";
import { desktopMcp, mcpCallTool, mcpListTools, webMcp } from "./mcp";

describe("desktopMcp", () => {
  it("lists tools through the Rust command with camelCase args", async () => {
    const calls: unknown[] = [];
    const invoke = async (cmd: string, args?: unknown) => {
      calls.push([cmd, args]);
      return cmd === "mcp_list_tools" ? [{ name: "ping", description: null, inputSchema: { type: "object" } }] : "pong";
    };
    const mcp = desktopMcp(invoke as never);
    const tools = await mcp.listTools("https://example.com/mcp");
    expect(tools[0].name).toBe("ping");
    expect(calls[0]).toEqual(["mcp_list_tools", { serverUrl: "https://example.com/mcp" }]);
    await mcp.callTool("https://example.com/mcp", "ping", { id: 1 });
    expect(calls[1]).toEqual(["mcp_call_tool", { serverUrl: "https://example.com/mcp", name: "ping", argsJson: '{"id":1}' }]);
  });
  it("wraps a Rust error in a ChatError", async () => {
    const mcp = desktopMcp((async () => {
      throw new Error("connection refused");
    }) as never);
    await expect(mcp.listTools("https://x")).rejects.toMatchObject({ kind: "unknown", message: expect.stringContaining("connection refused") });
  });
});

describe("webMcp", () => {
  it("refuses on the web with a clear error and never calls invoke", async () => {
    const invoke = vi.fn();
    const mcp = webMcp();
    await expect(mcp.listTools("https://x")).rejects.toBeInstanceOf(ChatError);
    await expect(mcp.callTool("https://x", "ping", {})).rejects.toMatchObject({ message: /desktop app/ });
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("module-level getters", () => {
  it("exposes the same surface", () => {
    expect(typeof mcpListTools).toBe("function");
    expect(typeof mcpCallTool).toBe("function");
  });
});
