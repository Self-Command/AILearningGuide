import { invoke } from "@tauri-apps/api/core";
import { ChatError } from "@app/chat/errors";
import { isDesktop } from "./detect";

/** A tool a remote MCP server advertises, exactly as Rust's `McpToolInfo` serialises it. */
export interface McpToolInfo {
  name: string;
  description: string | null;
  inputSchema: Record<string, unknown>;
}

export interface Mcp {
  listTools(serverUrl: string): Promise<McpToolInfo[]>;
  callTool(serverUrl: string, name: string, args: unknown): Promise<string>;
}

type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

const DESKTOP_ONLY = "MCP is only available in the desktop app.";
const TIMEOUT_SECONDS = 15;

/**
 * Rust owns the connection (rmcp Streamable HTTP client); the WebView only forwards the URL,
 * tool name, and JSON arguments. The 15 s timeout is enforced on the Rust side so an
 * unresponsive server cannot pin a Tauri command forever.
 */
export function desktopMcp(invokeFn: InvokeFn): Mcp {
  const wrap = (error: unknown) =>
    error instanceof ChatError ? error : new ChatError("unknown", String(error), { provider: "mcp" });
  return {
    async listTools(serverUrl) {
      try {
        const tools = await invokeFn<McpToolInfo[]>("mcp_list_tools", { serverUrl });
        return Array.isArray(tools) ? tools : [];
      } catch (error) {
        throw wrap(error);
      }
    },
    async callTool(serverUrl, name, args) {
      try {
        return await invokeFn<string>("mcp_call_tool", { serverUrl, name, argsJson: JSON.stringify(args ?? {}) });
      } catch (error) {
        throw wrap(error);
      }
    },
  };
}

/** The browser has no MCP transport: every call refuses before touching the network. */
export function webMcp(): Mcp {
  const refuse = async (): Promise<never> => {
    throw new ChatError("unknown", DESKTOP_ONLY, { provider: "mcp" });
  };
  return { listTools: refuse, callTool: refuse };
}

let cached: Mcp | undefined;

/** The platform MCP client, memoised for the session like the other adapters. */
export function mcp(): Mcp {
  cached ??= isDesktop() ? desktopMcp(invoke as InvokeFn) : webMcp();
  return cached;
}

export function mcpListTools(serverUrl: string): Promise<McpToolInfo[]> {
  return mcp().listTools(serverUrl);
}

export function mcpCallTool(serverUrl: string, name: string, args: unknown): Promise<string> {
  return mcp().callTool(serverUrl, name, args);
}

/** Exposed for the settings screen's "Test server" button; mirrors the Rust-side timeout. */
export const MCP_TIMEOUT_SECONDS = TIMEOUT_SECONDS;
