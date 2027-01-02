import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { ProviderConfig } from "../types";
import { presetById } from "./presets";
import { isDesktop } from "@app/platform/detect";

/**
 * The URL the browser should call for a vendor. Vendor APIs send no CORS headers, so the
 * browser talks to the dev/preview server's `/provider-proxy/<id>` route, which forwards to
 * the vendor with the same path. The desktop app has no such limit and calls the vendor directly.
 */
export function browserBaseUrl(config: ProviderConfig): string {
  if (isDesktop()) return config.baseUrl;
  const preset = presetById(config.id);
  if (!preset?.baseUrl || preset.baseUrl.startsWith("http://localhost")) return config.baseUrl;
  // The AI SDK parses the base url with `new URL()`, which rejects a relative path.
  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost";
  return new URL(`/provider-proxy/${config.id}`, origin).toString().replace(/\/$/, "");
}

/**
 * Turns a user's provider configuration plus its secret into an AI SDK model. The secret is
 * passed in by the caller (which read it from SecretStore) so this module never touches storage.
 * Every vendor that speaks the OpenAI wire protocol goes through the compatible provider, named
 * after the vendor so `model.provider` identifies it in errors and logs.
 */
// The vendor factories in AI SDK v7 return "v4"-specification models; `LanguageModelV4` is the
// exact type they produce (an older `LanguageModelV2` annotation fails typecheck), and `streamText`
// accepts it.
export function buildModel(config: ProviderConfig, secret: string | null): LanguageModelV4 {
  const preset = presetById(config.id);
  const apiKey = secret ?? "";
  const baseURL = browserBaseUrl(config);

  switch (preset?.protocol ?? "openai-compatible") {
    case "openai":
      return createOpenAI({ apiKey, baseURL })(config.model);
    case "anthropic":
      return createAnthropic({ apiKey, baseURL })(config.model);
    case "google":
      return createGoogle({ apiKey, baseURL })(config.model);
    case "openai-compatible":
      return createOpenAICompatible({
        name: config.id,
        baseURL,
        apiKey,
        headers: config.extraHeaders,
      })(config.model);
  }
}
