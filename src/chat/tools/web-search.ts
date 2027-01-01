import { z } from "zod";
import { classifyHttpError } from "@app/chat/errors";
import type { SecretStore } from "@app/platform";
import type { SettingsSync } from "@app/platform/settings-sync";
import type { ToolContext, ToolDefinition, ToolResult } from "./types";

export type SearchEngine = "tavily" | "brave" | "exa" | "searxng";

const ENGINES: ReadonlySet<string> = new Set<SearchEngine>(["tavily", "brave", "exa", "searxng"]);

/** A provider that needs a key; SearXNG is self-hosted and keyless. */
const KEYED: ReadonlySet<string> = new Set<SearchEngine>(["tavily", "brave", "exa"]);

export interface WebSearchDeps {
  fetchFn?: typeof fetch;
  secretStore: SecretStore;
  settings: Pick<SettingsSync, "getSetting">;
  /** Test seam; production uses the 8 s default. */
  timeoutMs?: number;
}

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

const inputSchema = z.object({
  query: z.string().trim().min(1),
  maxResults: z.number().int().optional(),
});

export function createWebSearchTool(deps: WebSearchDeps): ToolDefinition {
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 8_000;

  return {
    name: "web_search",
    description:
      "Search the web for current information. Use it when the learner asks about something recent, a specific URL, or a fact you are not sure of. Returns titles, URLs and snippets; cite the URLs in your answer.",
    inputSchema,
    needsApproval: false,
    timeoutMs,
    async execute(args, ctx) {
      const parsed = inputSchema.safeParse(args);
      if (!parsed.success) return { text: "Invalid arguments for web_search.", isError: true };
      const maxResults = Math.max(1, Math.min(10, parsed.data.maxResults ?? 5));
      const engine = await currentEngine(deps.settings);
      const key = KEYED.has(engine) ? await deps.secretStore.get(`web_search_${engine}`) : null;
      if (KEYED.has(engine) && !key) {
        return { text: `No API key stored for ${engine}. Add one under Settings → AI connection → Web search.`, isError: true };
      }
      if (ctx.signal.aborted) return { text: "Cancelled", isError: true };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const cancel = () => controller.abort();
      ctx.signal.addEventListener("abort", cancel, { once: true });
      try {
        const request = buildRequest(engine, parsed.data.query, maxResults, key, await deps.settings.getSetting("searxng_url"));
        const response = await withTimeout(fetchFn(request.url, request.init), controller.signal);
        if (!response.ok) {
          const body = await response.text().catch(() => "");
          const error = classifyHttpError(response.status, body, engine, key ?? "");
          return { text: `${error.kind}: ${error.message}`, isError: true };
        }
        const hits = normalise(engine, await response.json());
        if (hits.length === 0) return { text: "No results found.", isError: false };
        return {
          text: hits.map((hit, index) => `${index + 1}. ${hit.title} — ${hit.url}\n   ${hit.snippet}`).join("\n"),
          sources: hits.map((hit) => ({ title: hit.title, url: hit.url })),
          isError: false,
        };
      } catch (error) {
        if (ctx.signal.aborted) return { text: "Cancelled", isError: true };
        if (isAbort(error)) return { text: "Timed out", isError: true };
        return { text: `Web search failed: ${error instanceof Error ? error.message : String(error)}`, isError: true };
      } finally {
        clearTimeout(timer);
        ctx.signal.removeEventListener("abort", cancel);
      }
    },
  };
}

async function currentEngine(settings: Pick<SettingsSync, "getSetting">): Promise<SearchEngine> {
  const value = await settings.getSetting("web_search_engine");
  return typeof value === "string" && ENGINES.has(value) ? (value as SearchEngine) : "tavily";
}

interface EngineRequest {
  url: string;
  init: RequestInit;
}

function buildRequest(engine: SearchEngine, query: string, maxResults: number, key: string | null, searxngUrl: unknown): EngineRequest {
  switch (engine) {
    case "tavily":
      return {
        url: "https://api.tavily.com/search",
        init: {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ api_key: key, query, max_results: maxResults, include_answer: false }),
        },
      };
    case "brave":
      return {
        url: `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`,
        init: { headers: { "X-Subscription-Token": key ?? "" } },
      };
    case "exa":
      return {
        url: "https://api.exa.ai/search",
        init: {
          method: "POST",
          headers: { "content-type": "application/json", Authorization: `Bearer ${key ?? ""}` },
          body: JSON.stringify({ query, numResults: maxResults, type: "auto" }),
        },
      };
    case "searxng": {
      const base = typeof searxngUrl === "string" && searxngUrl.trim() ? searxngUrl.trim().replace(/\/+$/, "") : "http://localhost:8888";
      return { url: `${base}/search?q=${encodeURIComponent(query)}&format=json`, init: {} };
    }
  }
}

/** Each engine names its fields differently; unknown shapes yield an empty list rather than invented hits. */
function normalise(engine: SearchEngine, payload: unknown): SearchHit[] {
  const rows: unknown[] =
    engine === "brave"
      ? (((payload as { web?: { results?: unknown[] } })?.web?.results) ?? [])
      : (((payload as { results?: unknown[] })?.results) ?? []);
  return rows.flatMap((row) => {
    const item = row as Record<string, unknown>;
    const url = typeof item.url === "string" ? item.url : typeof item.link === "string" ? item.link : "";
    if (!url) return [];
    const title = typeof item.title === "string" ? item.title : url;
    const snippet =
      typeof item.content === "string" ? item.content : typeof item.description === "string" ? item.description : typeof item.snippet === "string" ? item.snippet : "";
    return [{ title, url, snippet }];
  });
}

function withTimeout(promise: Promise<Response>, signal: AbortSignal): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}
