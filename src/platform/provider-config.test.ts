// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webProviderConfigStore, desktopProviderConfigStore, webSlotModels } from "./provider-config";
import { useAppStore } from "@app/store/app-store";
import type { ProviderConfig, ProviderId } from "@app/chat/types";

const config = (id: ProviderId, overrides: Partial<ProviderConfig> = {}): ProviderConfig =>
  ({ id, baseUrl: "https://api.example.com/v1", model: "m", enabled: true, ...overrides });

describe("webProviderConfigStore", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("round-trips a config under provider-config:<id> and merges provider-extra", async () => {
    const store = webProviderConfigStore();
    await store.upsert(config("openai", { capabilities: { tools: true, toolChoice: false, structuredOutput: "schema", checkedAt: "t" }, extraHeaders: { "X-Title": "Discover AI" } }));
    const back = await store.get("openai");
    expect(back).toEqual({
      id: "openai",
      baseUrl: "https://api.example.com/v1",
      model: "m",
      enabled: true,
      capabilities: { tools: true, toolChoice: false, structuredOutput: "schema", checkedAt: "t" },
      extraHeaders: { "X-Title": "Discover AI" },
    });
    expect(localStorage.getItem("provider-config:openai")).toContain('"model":"m"');
    expect(localStorage.getItem("provider-extra:openai")).toContain("X-Title");
  });

  it("keeps the three slots independent", async () => {
    const store = webProviderConfigStore();
    await store.setSlotModel("chat", "openai", "a");
    await store.setSlotModel("review", "anthropic", "b");
    expect(await store.slotModels()).toEqual({
      chat: { providerId: "openai", modelId: "a" },
      generate: null,
      review: { providerId: "anthropic", modelId: "b" },
    });
  });

  it("lists only enabled-free configs that exist, sorted by id", async () => {
    const store = webProviderConfigStore();
    await store.upsert(config("anthropic"));
    await store.upsert(config("openai"));
    expect((await store.list()).map((c) => c.id)).toEqual(["anthropic", "openai"]);
  });

  it("migrates legacy zustand provider fields into the chat slot once and clears them", async () => {
    // Seed the legacy persisted shape the way zustand writes it.
    localStorage.setItem(
      "the-ai-guide",
      JSON.stringify({ state: { provider: "openai", providerModel: "gpt-5.6-terra", providerBaseUrl: "" }, version: 4 }),
    );
    const store = webProviderConfigStore();
    const first = await store.list();
    expect(first.map((c) => [c.id, c.model])).toContainEqual(["openai", "gpt-5.6-terra"]);
    expect((await store.slotModels()).chat).toEqual({ providerId: "openai", modelId: "gpt-5.6-terra" });
    // The live store was cleared…
    expect(useAppStore.getState().provider).toBe("none");
    expect(useAppStore.getState().providerModel).toBe("");
    // …and the persisted legacy fields are gone too.
    const persisted = JSON.parse(localStorage.getItem("the-ai-guide") ?? "{}") as { state?: Record<string, unknown> };
    expect(persisted.state?.provider).toBe("none");
    // A second list() must not re-migrate (the legacy fields are empty, so there is nothing to migrate).
    await store.upsert(config("anthropic"));
    const second = await store.list();
    expect(second.map((c) => c.id)).toEqual(["anthropic", "openai"]);
  });

  it("does nothing for a legacy provider of 'none'", async () => {
    localStorage.setItem("the-ai-guide", JSON.stringify({ state: { provider: "none", providerModel: "", providerBaseUrl: "" }, version: 4 }));
    expect(await webProviderConfigStore().list()).toEqual([]);
  });

  it("never treats a just-stored connection as legacy and wipes it", async () => {
    // The Settings page sets the zustand `provider` and then writes the row; the pickers'
    // subscription re-reads `list()` right after. That read must not see the new value as a
    // pre-stage-3 leftover and clear the connection the learner just stored.
    const store = webProviderConfigStore();
    useAppStore.getState().setProvider("deepseek");
    useAppStore.getState().setProviderModel("deepseek-chat");
    await store.upsert(config("deepseek", { baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" }));

    const listed = await store.list();

    expect(listed.map((c) => c.id)).toEqual(["deepseek"]);
    expect(useAppStore.getState().provider).toBe("deepseek");
    expect(useAppStore.getState().providerModel).toBe("deepseek-chat");
  });
});

describe("desktopProviderConfigStore", () => {
  it("maps to the existing Rust commands with camelCase args and stores extras via set_setting", async () => {
    const calls: Array<[string, Record<string, unknown> | undefined]> = [];
    const settings = new Map<string, string>();
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      calls.push([cmd, args]);
      if (cmd === "set_setting") settings.set(String(args?.key), String(args?.value));
      if (cmd === "get_setting") return settings.get(String(args?.key)) ?? null;
      if (cmd === "get_provider_config") return { provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-5.6-terra", enabled: true };
      if (cmd === "list_provider_configs") return [];
      return undefined;
    });
    const store = desktopProviderConfigStore(invoke as never);
    await store.upsert(config("openai", { extraHeaders: { "X-Title": "Discover AI" } }));
    expect(calls).toContainEqual(["upsert_provider_config", { config: { provider: "openai", baseUrl: "https://api.example.com/v1", model: "m", enabled: true } }]);
    expect(settings.get("provider_extra_openai")).toContain("X-Title");
    const back = await store.get("openai");
    expect(back?.model).toBe("gpt-5.6-terra");
    expect(back?.extraHeaders).toEqual({ "X-Title": "Discover AI" });
  });

  it("migrates legacy settings rows into the chat slot and clears them via set_setting", async () => {
    const settings = new Map<string, string>([
      ["provider", JSON.stringify("openai")],
      ["provider_model", JSON.stringify("gpt-5.6-terra")],
      ["provider_base_url", JSON.stringify("")],
    ]);
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "get_setting") return settings.get(String(args?.key)) ?? null;
      if (cmd === "set_setting") settings.set(String(args?.key), String(args?.value));
      if (cmd === "list_provider_configs") return [];
      return undefined;
    });
    const store = desktopProviderConfigStore(invoke as never);
    await store.list();
    expect(settings.get("slot_model_chat")).toBe(JSON.stringify({ providerId: "openai", modelId: "gpt-5.6-terra" }));
    expect(settings.get("provider")).toBe(JSON.stringify("none"));
    expect(settings.get("provider_model")).toBe(JSON.stringify(""));
    expect(invoke).toHaveBeenCalledWith("upsert_provider_config", {
      config: { provider: "openai", baseUrl: "", model: "gpt-5.6-terra", enabled: true },
    });
  });
});
