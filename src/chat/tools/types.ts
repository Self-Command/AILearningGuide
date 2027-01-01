import type { ZodType } from "zod";

/** What a tool hands back to the model. `text` is what the model reads; `sources` feed the source cards. */
export interface ToolResult {
  text: string;
  isError?: boolean;
  sources?: Array<{ url: string; title?: string }>;
}

/** Lets the runtime pause a tool that needs the learner's OK before it runs. */
export interface ApprovalGate {
  request(toolName: string, args: unknown): Promise<boolean>;
}

/** Everything a tool may need about the conversation it is running for. */
export interface ToolContext {
  threadId: string;
  moduleId: string | null;
  /** Aborted when the learner stops the stream; long-running tools must honour it. */
  signal: AbortSignal;
  approval: ApprovalGate;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: ZodType;
  /** Tools that change what the learner is looking at ask first. */
  needsApproval: boolean;
  execute(args: unknown, ctx: ToolContext): Promise<ToolResult>;
  timeoutMs: number;
}

/** The names the registry knows how to gate. Anything else is always offered. */
export type GatedToolName = "web_search" | "read_url" | "get_current_lab_state" | "open_module" | "search_course";

export interface ToolSelection {
  /** The composer's Web toggle: web_search and read_url are only offered when on. */
  web: boolean;
  /** A lab is in scope: get_current_lab_state and open_module are only offered then. */
  scoped: boolean;
}
