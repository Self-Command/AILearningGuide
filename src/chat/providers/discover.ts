import { keepChatModel } from "@app/lib/cloud-providers";
import { ChatError, classifyHttpError, classifyTransportError } from "../errors";
import type { ModelInfo, ProviderConfig } from "../types";
import type { ProviderPreset } from "./presets";

/**
 * Model discovery: ask a vendor which models the user's key can see, and shape the answer into
 * `ModelInfo[]` whatever wire protocol the vendor speaks. Three protocols, three response shapes;
 * one normalised list. Values a vendor does not publish stay absent rather than guessed.
 *
 * Errors are typed (`ChatError`) so the settings page can tell a bad key from a dead network from
 * a gateway without a `/models` endpoint. Showing a manual model-id field is the caller's job.
 */

/** Anthropic pages its model list; 100 is the documented maximum per page. */
const ANTHROPIC_PAGE_LIMIT = 100;
/** Stops a misbehaving gateway that reports `has_more: true` forever. */
const MAX_PAGES = 20;

type FetchLike = typeof fetch;

interface RequestInput {
  url: string;
  headers: Record<string, string>;
}

async function getJson(fetchFn: FetchLike, request: RequestInput, provider: string, secret: string | null): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(request.url, { headers: request.headers });
  } catch (error) {
    throw classifyTransportError(error);
  }
  const body = await response.text();
  if (!response.ok) {
    throw classifyHttpError(response.status, body, provider, secret ?? "");
  }
  try {
    return JSON.parse(body);
  } catch {
    // A 200 whose body is not JSON (an HTML gateway page, a captive portal) is not a model list.
    throw new ChatError("server", `The provider returned a response that is not JSON.`, { provider });
  }
}

function listOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : [];
}

function string(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function number(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** USD-per-token strings ("0.00000125") to numbers; anything unparseable is dropped, not zeroed. */
function pricing(value: unknown): ModelInfo["pricing"] {
  if (!value || typeof value !== "object") return undefined;
  const row = value as Record<string, unknown>;
  const prompt = number(row.prompt);
  const completion = number(row.completion);
  return prompt !== undefined && completion !== undefined ? { prompt, completion } : undefined;
}

function isOpenRouter(preset: ProviderPreset, config: ProviderConfig): boolean {
  return (config.baseUrl || preset.baseUrl).includes("openrouter.ai");
}

/** OpenAI and every OpenAI-compatible gateway: `{ data: [{ id, ... }] }`. */
function openAiModels(payload: unknown, enrich: boolean): ModelInfo[] {
  const data = payload && typeof payload === "object" ? (payload as Record<string, unknown>).data : undefined;
  return listOf(data).flatMap((row) => {
    const id = string(row.id);
    if (!id || !keepChatModel(id)) return [];
    const info: ModelInfo = { id, displayName: string(row.name) ?? id };
    if (enrich) {
      const contextWindow = number(row.context_length);
      if (contextWindow !== undefined) info.contextWindow = contextWindow;
      const rawModalities = row.architecture && typeof row.architecture === "object"
        ? (row.architecture as Record<string, unknown>).input_modalities
        : undefined;
      if (Array.isArray(rawModalities)) {
        const modalitiesList = rawModalities.filter((m): m is string => typeof m === "string");
        if (modalitiesList.length) info.inputModalities = modalitiesList;
      }
      const params = Array.isArray(row.supported_parameters) ? row.supported_parameters.filter((p): p is string => typeof p === "string") : [];
      if (params.includes("tools")) info.supportsTools = true;
      if (params.includes("reasoning")) info.supportsReasoning = true;
      if (params.includes("structured_outputs")) info.supportsStructuredOutput = true;
      const price = pricing(row.pricing);
      if (price) info.pricing = price;
    }
    return [info];
  });
}

/**
 * Anthropic: `{ data: [{ id, display_name? }], has_more, last_id }`, paged with `after_id`.
 * The preset's base url already ends in `/v1`, so the path is appended once, like every other protocol.
 */
async function anthropicModels(fetchFn: FetchLike, baseUrl: string, modelsPath: string, headers: Record<string, string>, secret: string | null): Promise<ModelInfo[]> {
  const models: ModelInfo[] = [];
  let afterId: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = new URL(`${baseUrl}${modelsPath}`);
    url.searchParams.set("limit", String(ANTHROPIC_PAGE_LIMIT));
    if (afterId) url.searchParams.set("after_id", afterId);
    const payload = await getJson(fetchFn, { url: url.toString(), headers }, "anthropic", secret) as Record<string, unknown>;
    for (const row of listOf(payload.data)) {
      const id = string(row.id);
      if (!id) continue;
      models.push({ id, displayName: string(row.display_name) ?? id });
    }
    if (payload.has_more !== true) break;
    const last = string(payload.last_id);
    if (!last || last === afterId) break;
    afterId = last;
  }
  return models;
}

/** Google: `{ models: [{ name: "models/<id>", displayName, inputTokenLimit, outputTokenLimit, supportedGenerationMethods }] }`. */
function googleModels(payload: unknown): ModelInfo[] {
  const models = payload && typeof payload === "object" ? (payload as Record<string, unknown>).models : undefined;
  return listOf(models).flatMap((row) => {
    const methods = Array.isArray(row.supportedGenerationMethods)
      ? row.supportedGenerationMethods.filter((m): m is string => typeof m === "string")
      : [];
    if (!methods.includes("generateContent")) return [];
    const name = string(row.name);
    if (!name) return [];
    const id = name.startsWith("models/") ? name.slice("models/".length) : name;
    const info: ModelInfo = { id, displayName: string(row.displayName) ?? id };
    const contextWindow = number(row.inputTokenLimit);
    if (contextWindow !== undefined) info.contextWindow = contextWindow;
    const maxOutput = number(row.outputTokenLimit);
    if (maxOutput !== undefined) info.maxOutput = maxOutput;
    return [info];
  });
}

/**
 * Lists the models a provider's key can see. `fetchFn` is injectable so tests never touch the network.
 * Throws a `ChatError` on any failure; callers decide whether to fall back to manual model entry.
 */
export async function listModels(
  preset: ProviderPreset,
  config: ProviderConfig,
  secret: string | null,
  fetchFn: FetchLike = fetch,
): Promise<ModelInfo[]> {
  const baseUrl = (config.baseUrl || preset.baseUrl).replace(/\/+$/, "");
  if (!baseUrl) {
    throw new ChatError("unknown", "Enter a base URL for this provider before listing models.", { provider: preset.id });
  }
  const headers: Record<string, string> = { ...(preset.extraHeaders ?? {}), ...(config.extraHeaders ?? {}) };

  if (preset.protocol === "anthropic") {
    return anthropicModels(fetchFn, baseUrl, preset.modelsPath, { ...headers, "x-api-key": secret ?? "", "anthropic-version": "2023-06-01" }, secret);
  }
  if (preset.protocol === "google") {
    const payload = await getJson(fetchFn, { url: `${baseUrl}${preset.modelsPath}`, headers: { ...headers, "x-goog-api-key": secret ?? "" } }, preset.id, secret);
    return googleModels(payload);
  }
  if (preset.needsKey) headers.authorization = `Bearer ${secret ?? ""}`;
  const payload = await getJson(fetchFn, { url: `${baseUrl}${preset.modelsPath}`, headers }, preset.id, secret);
  return openAiModels(payload, isOpenRouter(preset, config));
}
