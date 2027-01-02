// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelPicker } from "./ModelPicker";
import { listModels } from "@app/chat/providers/discover";
import { providerConfigStore, secretStore } from "@app/platform";
import type { ProviderConfig, ProviderId } from "@app/chat/types";

vi.mock("@app/chat/providers/discover", () => ({ listModels: vi.fn() }));
vi.mock("@app/platform", async () => {
  const actual = await vi.importActual<typeof import("@app/platform")>("@app/platform");
  return { ...actual, providerConfigStore: vi.fn(), secretStore: vi.fn() };
});

const config = (id: ProviderId, overrides: Partial<ProviderConfig> = {}): ProviderConfig => ({
  id,
  baseUrl: "",
  model: "",
  enabled: true,
  ...overrides,
});

describe("ModelPicker", () => {
  let store: {
    list: ReturnType<typeof vi.fn>;
    slotModels: ReturnType<typeof vi.fn>;
    setSlotModel: ReturnType<typeof vi.fn>;
    subscribe: ReturnType<typeof vi.fn>;
  };
  let listeners: Array<() => void>;

  beforeEach(() => {
    listeners = [];
    store = {
      list: vi.fn(async () => [config("openai"), config("ollama")]),
      slotModels: vi.fn(async () => ({ chat: { providerId: "openai", modelId: "gpt-5.6-terra" }, generate: null, review: null })),
      setSlotModel: vi.fn(async () => undefined),
      subscribe: vi.fn((listener: () => void) => {
        listeners.push(listener);
        return () => {
          listeners = listeners.filter((item) => item !== listener);
        };
      }),
    };
    vi.mocked(providerConfigStore).mockReturnValue(store as never);
    vi.mocked(secretStore).mockReturnValue({
      get: vi.fn(async (id: string) => (id === "openai" ? "sk-test" : null)),
      set: vi.fn(),
      delete: vi.fn(),
      has: vi.fn(async () => true),
    });
    vi.mocked(listModels).mockReset();
  });

  afterEach(() => cleanup());

  it("re-reads the providers when the store notifies a change, as it does after a key is stored", async () => {
    vi.mocked(listModels).mockImplementation(async () => []);
    render(<ModelPicker slot="chat" />);
    await waitFor(() => expect(store.list).toHaveBeenCalledTimes(1));
    // The Settings form stored a second provider; the picker on the same tab must show it
    // without a page reload.
    store.list.mockResolvedValue([config("openai"), config("deepseek")]);
    for (const listener of listeners) listener();
    await waitFor(() => expect(store.list).toHaveBeenCalledTimes(2));
    expect(listeners).toHaveLength(1);
  });

  it("lists the models each enabled provider discovers and marks the current slot choice", async () => {
    vi.mocked(listModels).mockImplementation(async (preset) =>
      preset.id === "openai"
        ? [{ id: "gpt-5.6-terra", displayName: "Terra", contextWindow: 200000 }, { id: "gpt-6-astra", displayName: "Astra" }]
        : [{ id: "llama3", displayName: "Llama 3" }],
    );
    render(<ModelPicker slot="chat" />);
    await waitFor(() => expect(screen.getByRole("option", { name: /Terra/ })).toBeTruthy());
    expect(screen.getByRole("option", { name: /Terra/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("option", { name: /Astra/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Llama 3/ })).toBeTruthy();
    expect(screen.getByText(/200k/i)).toBeTruthy();
  });

  it("falls back to a manual entry when discovery throws", async () => {
    store.list.mockResolvedValue([config("openai")]);
    vi.mocked(listModels).mockRejectedValue(new Error("401"));
    render(<ModelPicker slot="chat" />);
    const manual = await screen.findByLabelText(/model id/i);
    fireEvent.change(manual, { target: { value: "my-custom-model" } });
    fireEvent.click(screen.getByRole("button", { name: /use this model/i }));
    await waitFor(() => expect(store.setSlotModel).toHaveBeenCalledWith("chat", "openai", "my-custom-model"));
  });

  it("writes the slot when a discovered model is chosen", async () => {
    store.list.mockResolvedValue([config("openai")]);
    vi.mocked(listModels).mockResolvedValue([{ id: "gpt-6-astra", displayName: "Astra" }]);
    render(<ModelPicker slot="review" />);
    await waitFor(() => expect(screen.getByRole("option", { name: /Astra/ })).toBeTruthy());
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "openai/gpt-6-astra" } });
    await waitFor(() => expect(store.setSlotModel).toHaveBeenCalledWith("review", "openai", "gpt-6-astra"));
  });

  it("discovers browser models through the provider proxy", async () => {
    store.list.mockResolvedValue([config("openai")]);
    vi.mocked(listModels).mockResolvedValue([{ id: "gpt-6-astra", displayName: "Astra" }]);
    render(<ModelPicker slot="chat" />);
    await waitFor(() => expect(listModels).toHaveBeenCalled());
    expect(vi.mocked(listModels).mock.calls[0][1].baseUrl).toMatch(/\/provider-proxy\/openai$/);
  });

  it("asks for the key again on desktop when the keychain cannot be read back", async () => {
    vi.mocked(secretStore).mockReturnValue({
      get: vi.fn(async () => null),
      set: vi.fn(),
      delete: vi.fn(),
      has: vi.fn(async () => true),
    });
    vi.mocked(listModels).mockImplementation(async (preset) =>
      preset.id === "openai" ? [{ id: "discovered", displayName: "Discovered" }] : [],
    );
    render(<ModelPicker slot="chat" desktop />);
    await screen.findByText(/re-enter the key/i);
    const key = await screen.findByLabelText(/api key/i);
    fireEvent.change(key, { target: { value: "sk-fresh" } });
    fireEvent.click(screen.getByRole("button", { name: /^discover$/i }));
    await waitFor(() => expect(listModels).toHaveBeenCalledWith(expect.anything(), expect.anything(), "sk-fresh"));
    await waitFor(() => expect(screen.getByRole("option", { name: /OpenAI · Discovered/ })).toBeTruthy());
  });
});
