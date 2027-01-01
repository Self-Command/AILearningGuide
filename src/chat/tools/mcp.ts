import { z } from "zod";
import type { ToolDefinition, ToolResult } from "./types";
import type { McpToolInfo } from "@app/platform/mcp";

/**
 * Remote MCP tools become ordinary `ToolDefinition`s under a namespaced name, so the tool loop
 * and the approval gate treat them exactly like built-ins. The `mcp_<host>_<tool>` prefix means
 * a server can never shadow `web_search` or `open_module`: a built-in always wins a name lookup
 * because the names simply cannot collide.
 */

const FALLBACK_HOST = "server";

/** `https://example.com/mcp` + `ping` → `mcp_example_com_ping`; unparseable URL → `mcp_server_ping`. */
export function mcpToolName(serverUrl: string, tool: string): string {
  let host = FALLBACK_HOST;
  try {
    const parsed = new URL(serverUrl);
    const raw = `${parsed.hostname}${parsed.port ? `_${parsed.port}` : ""}`;
    host = raw.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || FALLBACK_HOST;
  } catch {
    host = FALLBACK_HOST;
  }
  return `mcp_${host}_${tool}`.replace(/[^a-zA-Z0-9_]/g, "_");
}

/**
 * Minimal JSON-Schema check for the subset MCP servers rely on: `type: "object"` plus the
 * `required` keys. Anything more elaborate (nested schemas, formats) is left to the server.
 * Returns `null` when valid, or a one-line reason naming the first problem.
 */
export function validateJsonSchema(value: unknown, schema: Record<string, unknown>): string | null {
  const type = schema.type;
  if (type === "object" && (typeof value !== "object" || value === null || Array.isArray(value))) {
    return `Arguments must be a JSON object.`;
  }
  const required = Array.isArray(schema.required) ? (schema.required as unknown[]) : [];
  if (required.length > 0 && (typeof value !== "object" || value === null || Array.isArray(value))) {
    return `Arguments must be a JSON object.`;
  }
  const record = value as Record<string, unknown>;
  for (const key of required) {
    if (typeof key === "string" && !(key in record)) {
      return `Missing required argument "${key}".`;
    }
  }
  return null;
}

export interface McpToolDeps {
  serverUrl: string;
  listTools(serverUrl: string): Promise<McpToolInfo[]>;
  callTool(serverUrl: string, name: string, args: unknown): Promise<string>;
  /** Trusted servers skip the approval prompt; untrusted ones require it for every call. */
  trusted: boolean;
}

export async function createMcpTools(deps: McpToolDeps): Promise<ToolDefinition[]> {
  const tools = await deps.listTools(deps.serverUrl);
  return tools.map((tool): ToolDefinition => {
    const schema = (tool.inputSchema ?? {}) as Record<string, unknown>;
    return {
      name: mcpToolName(deps.serverUrl, tool.name),
      description: tool.description?.trim() || tool.name,
      // Arbitrary JSON Schema cannot be expressed in zod without a converter; a permissive object
      // satisfies the SDK's schema check and `validateJsonSchema` enforces the server's contract.
      inputSchema: z.object({}).passthrough(),
      needsApproval: !deps.trusted,
      timeoutMs: 15_000,
      async execute(args: unknown): Promise<ToolResult> {
        const invalid = validateJsonSchema(args, schema);
        if (invalid) return { text: invalid, isError: true };
        try {
          const text = await deps.callTool(deps.serverUrl, tool.name, args ?? {});
          return { text: text || "(no output)", isError: false };
        } catch (error) {
          return { text: `MCP tool "${tool.name}" failed: ${error instanceof Error ? error.message : String(error)}`, isError: true };
        }
      },
    };
  });
}
