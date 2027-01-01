import type { ToolDefinition, ToolSelection } from "./types";

/**
 * Which flag a tool needs. A tool whose name is not listed here is offered whatever the flags say,
 * so an MCP tool registered later is never silently dropped.
 */
const requiresWeb = new Set<string>(["web_search", "read_url"]);
const requiresScope = new Set<string>(["get_current_lab_state", "open_module"]);

const registry = new Map<string, ToolDefinition>();

/** Adds a tool. Registration order is the order the model sees them in. */
export function registerTool(def: ToolDefinition): void {
  if (registry.has(def.name)) {
    throw new Error(`A tool named "${def.name}" is already registered.`);
  }
  registry.set(def.name, def);
}

/** The registered tools the model may use for this message, in registration order. */
export function toolsFor(selection: ToolSelection): ToolDefinition[] {
  return [...registry.values()].filter((tool) => {
    if (requiresWeb.has(tool.name)) return selection.web;
    if (requiresScope.has(tool.name)) return selection.scoped;
    return true;
  });
}

/** Test-only: empties the registry so one test's registrations do not leak into the next. */
export function resetToolsForTests(): void {
  registry.clear();
}
