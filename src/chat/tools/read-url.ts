import { z } from "zod";
import type { SecretStore } from "@app/platform";
import type { ToolContext, ToolDefinition, ToolResult } from "./types";

export const READ_URL_TRUNCATE_AT = 12_000;
const TRUNCATION_NOTE = "\n\n[truncated]";
const SAFE_URL = /^https?:/i;

export interface ReadUrlDeps {
  fetchFn?: typeof fetch;
  secretStore: SecretStore;
  /** Test seam; production uses the 8 s default. */
  timeoutMs?: number;
}

const inputSchema = z.object({ url: z.string().trim().min(1) });

/**
 * Reads a public page as markdown through Jina Reader. The URL comes from the model, so it is
 * constrained to http(s) before any request is made; everything else is refused without a fetch.
 */
export function createReadUrlTool(deps: ReadUrlDeps): ToolDefinition {
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 8_000;

  return {
    name: "read_url",
    description:
      "Read one web page and return its main text as markdown. Use it after web_search when a snippet is not enough. Only http(s) URLs are allowed.",
    inputSchema,
    needsApproval: false,
    timeoutMs,
    async execute(args, ctx): Promise<ToolResult> {
      const parsed = inputSchema.safeParse(args);
      if (!parsed.success) return { text: "Invalid arguments for read_url.", isError: true };
      const url = parsed.data.url;
      if (!SAFE_URL.test(url)) return { text: "Only http(s) URLs can be read.", isError: true };
      if (ctx.signal.aborted) return { text: "Cancelled", isError: true };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const cancel = () => controller.abort();
      ctx.signal.addEventListener("abort", cancel, { once: true });
      try {
        const key = await deps.secretStore.get("jina");
        const headers: Record<string, string> = { Accept: "text/plain" };
        if (key) headers.Authorization = `Bearer ${key}`;
        const response = await fetchFn(`https://r.jina.ai/${url}`, { headers, signal: controller.signal });
        if (!response.ok) {
          return { text: `Could not read ${url}: the reader returned HTTP ${response.status}.`, isError: true };
        }
        const text = await response.text();
        const body = text.length > READ_URL_TRUNCATE_AT ? text.slice(0, READ_URL_TRUNCATE_AT) + TRUNCATION_NOTE : text;
        return { text: body, isError: false, sources: [{ url }] };
      } catch (error) {
        if (ctx.signal.aborted) return { text: "Cancelled", isError: true };
        if (isAbort(error)) return { text: "Timed out", isError: true };
        return { text: `Could not read ${url}: ${error instanceof Error ? error.message : String(error)}`, isError: true };
      } finally {
        clearTimeout(timer);
        ctx.signal.removeEventListener("abort", cancel);
      }
    },
  };
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}
