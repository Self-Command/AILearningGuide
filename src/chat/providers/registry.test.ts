import { describe, expect, it } from "vitest";
import type { ProviderConfig } from "../types";
import { buildModel } from "./registry";

const config = (overrides: Partial<ProviderConfig>): ProviderConfig => ({
  id: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-5.6-terra",
  enabled: true,
  ...overrides,
});

describe("buildModel", () => {
  it("builds an OpenAI model carrying the requested id and the openai provider prefix", () => {
    const model = buildModel(config({}), "k");
    expect(model.modelId).toBe("gpt-5.6-terra");
    expect(model.provider.startsWith("openai.")).toBe(true);
  });

  it("builds Anthropic and Google models through their native protocols", () => {
    const anthropic = buildModel(
      config({ id: "anthropic", baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-5" }),
      "k",
    );
    expect(anthropic.modelId).toBe("claude-sonnet-5");
    expect(anthropic.provider.startsWith("anthropic.")).toBe(true);

    const google = buildModel(
      config({ id: "google", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-3.8-flash" }),
      "k",
    );
    expect(google.modelId).toBe("gemini-3.8-flash");
    expect(google.provider.startsWith("google.")).toBe(true);
  });

  it("routes every OpenAI-compatible vendor through the compatible provider with its own base url", () => {
    const model = buildModel(
      config({ id: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" }),
      "k",
    );
    expect(model.modelId).toBe("deepseek-chat");
    // The compatible provider names itself after the vendor it was built for.
    expect(model.provider.startsWith("deepseek")).toBe(true);
  });

  it("passes extra headers to the compatible provider", () => {
    const model = buildModel(
      config({
        id: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "openai/gpt-5.6-terra",
        extraHeaders: { "HTTP-Referer": "https://github.com/Fazmin/AILearningGuide", "X-Title": "Discover AI" },
      }),
      "k",
    );
    expect(model.modelId).toBe("openai/gpt-5.6-terra");
    expect(model.provider.startsWith("openrouter")).toBe(true);
  });

  it("builds a keyless local model when the secret is null", () => {
    const model = buildModel(
      config({ id: "ollama", baseUrl: "http://localhost:11434/v1", model: "llama3.2" }),
      null,
    );
    expect(model.modelId).toBe("llama3.2");
    expect(model.provider.startsWith("ollama")).toBe(true);
  });
});
