// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSearchSettings } from "./WebSearchSettings";
import { secretStore, settingsSync } from "@app/platform";
import { createWebSearchTool } from "@app/chat/tools/web-search";

vi.mock("@app/platform", async () => {
  const actual = await vi.importActual<typeof import("@app/platform")>("@app/platform");
  return { ...actual, secretStore: vi.fn(), settingsSync: vi.fn() };
});

vi.mock("@app/chat/tools/web-search", async () => {
  const actual = await vi.importActual<typeof import("@app/chat/tools/web-search")>("@app/chat/tools/web-search");
  return { ...actual, createWebSearchTool: vi.fn() };
});

function settingStore(initial: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(initial));
  const setSetting = vi.fn(async (key: string, value: unknown) => {
    values.set(key, value);
  });
  const getSetting = vi.fn(async (key: string) => values.get(key) ?? null);
  return { values, setSetting, getSetting };
}

describe("WebSearchSettings", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.mocked(secretStore).mockReset();
    vi.mocked(settingsSync).mockReset();
    vi.mocked(createWebSearchTool).mockReset();
  });

  it("saves the engine, the searxng url and the key through their stores", async () => {
    const settings = settingStore();
    const set = vi.fn(async () => undefined);
    vi.mocked(settingsSync).mockReturnValue(settings as never);
    vi.mocked(secretStore).mockReturnValue({
      set,
      get: vi.fn(async () => null),
      delete: vi.fn(async () => undefined),
      has: vi.fn(async () => false),
    });
    render(<WebSearchSettings />);
    fireEvent.change(screen.getByLabelText("Search engine"), { target: { value: "searxng" } });
    fireEvent.change(screen.getByLabelText("SearXNG URL"), { target: { value: "http://searx.local" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(settings.setSetting).toHaveBeenCalledWith("web_search_engine", "searxng"));
    expect(settings.setSetting).toHaveBeenCalledWith("searxng_url", "http://searx.local");
    expect(set).not.toHaveBeenCalled();
  });

  it("saves a keyed engine's key through SecretStore", async () => {
    const settings = settingStore();
    const set = vi.fn(async () => undefined);
    vi.mocked(settingsSync).mockReturnValue(settings as never);
    vi.mocked(secretStore).mockReturnValue({
      set,
      get: vi.fn(async () => null),
      delete: vi.fn(async () => undefined),
      has: vi.fn(async () => false),
    });
    render(<WebSearchSettings />);
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "tvly-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(set).toHaveBeenCalledWith("web_search_tavily", "tvly-1"));
  });

  it("tests with the form's current values WITHOUT persisting anything", async () => {
    const settings = settingStore();
    const set = vi.fn(async () => undefined);
    vi.mocked(settingsSync).mockReturnValue(settings as never);
    vi.mocked(secretStore).mockReturnValue({
      set,
      get: vi.fn(async () => null),
      delete: vi.fn(async () => undefined),
      has: vi.fn(async () => false),
    });
    const execute = vi.fn(async () => ({
      text: "1. Attention is all you need",
      sources: [{ url: "https://arxiv.org/abs/1706.03762", title: "Attention is all you need" }],
    }));
    vi.mocked(createWebSearchTool).mockReturnValue({ execute } as never);
    render(<WebSearchSettings />);
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "tvly-form" } });
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Connected/));
    // The tool was built with the FORM values, not with what the stores hold.
    const deps = vi.mocked(createWebSearchTool).mock.calls[0][0];
    expect(await deps.secretStore.get("web_search_tavily")).toBe("tvly-form");
    expect(execute).toHaveBeenCalledTimes(1);
    // And nothing was written.
    expect(settings.setSetting).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it("shows the failure text when the test search errors", async () => {
    const settings = settingStore();
    vi.mocked(settingsSync).mockReturnValue(settings as never);
    vi.mocked(secretStore).mockReturnValue({
      set: vi.fn(async () => undefined),
      get: vi.fn(async () => "tvly-stored"),
      delete: vi.fn(async () => undefined),
      has: vi.fn(async () => true),
    });
    vi.mocked(createWebSearchTool).mockReturnValue({
      execute: vi.fn(async () => ({ text: "The provider rejected this key.", isError: true })),
    } as never);
    render(<WebSearchSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Failed: The provider rejected this key/));
  });
});
