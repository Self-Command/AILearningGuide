import { describe, expect, it } from "vitest";
import { providerPresets, presetById } from "./presets";

describe("provider presets", () => {
  it("declares exactly the thirteen providers, each id unique", () => {
    expect(providerPresets).toHaveLength(13);
    expect(new Set(providerPresets.map((preset) => preset.id)).size).toBe(13);
    expect(providerPresets.map((preset) => preset.id).sort()).toEqual(
      [
        "anthropic",
        "compatible",
        "deepseek",
        "google",
        "groq",
        "lmstudio",
        "mistral",
        "ollama",
        "openai",
        "openrouter",
        "together",
        "xai",
        "zhipu",
      ].sort(),
    );
  });

  it("lists Zhipu's flagship first and points at its OpenAI-compatible endpoint", () => {
    const zhipu = presetById("zhipu");
    expect(zhipu?.baseUrl).toBe("https://open.bigmodel.cn/api/paas/v4");
    expect(zhipu?.protocol).toBe("openai-compatible");
    expect(zhipu?.staticModels[0]).toBe("glm-5.4");
  });

  it("lets local runtimes run without a key and the cloud vendors require one", () => {
    expect(presetById("ollama")?.needsKey).toBe(false);
    expect(presetById("lmstudio")?.needsKey).toBe(false);
    for (const preset of providerPresets) {
      if (preset.id === "ollama" || preset.id === "lmstudio") continue;
      expect(preset.needsKey, preset.id).toBe(true);
    }
  });

  it("points the local runtimes at their default ports", () => {
    expect(presetById("ollama")?.baseUrl).toBe("http://localhost:11434/v1");
    expect(presetById("lmstudio")?.baseUrl).toBe("http://localhost:1234/v1");
  });

  it("leaves the generic compatible endpoint blank for the user to fill", () => {
    const compatible = presetById("compatible");
    expect(compatible?.baseUrl).toBe("");
    expect(compatible?.protocol).toBe("openai-compatible");
  });

  it("keeps the curated model ids the settings page shipped before", () => {
    expect(presetById("openai")?.staticModels).toEqual([
      "gpt-6-astra",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-5.6-luna",
    ]);
    expect(presetById("anthropic")?.staticModels).toEqual([
      "claude-fable-5-1",
      "claude-opus-5",
      "claude-sonnet-5",
      "claude-haiku-4-5",
    ]);
    expect(presetById("google")?.staticModels).toEqual([
      "gemini-3.8-flash",
      "gemini-3.7-flash",
      "gemini-3.1-pro-preview",
      "gemini-2.5-pro",
    ]);
  });

  it("sends OpenRouter the attribution headers its terms ask for", () => {
    expect(presetById("openrouter")?.extraHeaders).toEqual({
      "HTTP-Referer": "https://github.com/Fazmin/AILearningGuide",
      "X-Title": "Discover AI",
    });
  });

  it("gives every preset a relative models path the discovery step can append", () => {
    for (const preset of providerPresets) {
      expect(preset.modelsPath, preset.id).toBe("/models");
    }
  });
});
