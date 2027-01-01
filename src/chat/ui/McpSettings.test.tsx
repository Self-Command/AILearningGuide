// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { McpSettings, readMcpServers } from "./McpSettings";
import { mcpListTools, settingsSync } from "@app/platform";

vi.mock("@app/platform", async () => {
  const actual = await vi.importActual<typeof import("@app/platform")>("@app/platform");
  return { ...actual, settingsSync: vi.fn(), mcpListTools: vi.fn() };
});

function settingStore(initial: Record<string, unknown> = {}) {
  const values = new Map<string, unknown>(Object.entries(initial));
  const setSetting = vi.fn(async (key: string, value: unknown) => {
    values.set(key, value);
  });
  const getSetting = vi.fn(async (key: string) => values.get(key) ?? null);
  return { values, setSetting, getSetting };
}

const serversSetting = (servers: Array<{ url: string; trusted: boolean }>) =>
  JSON.stringify(servers);

describe("McpSettings", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.mocked(settingsSync).mockReset();
    vi.mocked(mcpListTools).mockReset();
  });

  /** The server list loads from the store in an effect, so every desktop test waits for the rows. */
  async function renderWithServers(settings: ReturnType<typeof settingStore>) {
    vi.mocked(settingsSync).mockReturnValue(settings as never);
    render(<McpSettings desktop />);
    await screen.findAllByRole("button", { name: /Remove / });
  }

  it("renders nothing on the web", () => {
    const { container } = render(<McpSettings desktop={false} />);
    expect(container.childElementCount).toBe(0);
    expect(screen.queryByText(/MCP servers/i)).toBeNull();
  });

  it("renders its own heading on the desktop", async () => {
    vi.mocked(settingsSync).mockReturnValue(settingStore({ mcp_servers: serversSetting([]) }) as never);
    render(<McpSettings desktop />);
    expect(await screen.findByRole("heading", { name: "MCP servers" })).toBeTruthy();
  });

  it("lists the stored servers and adds a new one", async () => {
    const settings = settingStore({
      mcp_servers: serversSetting([{ url: "https://mcp.example", trusted: false }]),
    });
    await renderWithServers(settings);
    expect(screen.getByText("https://mcp.example")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("MCP server URL"), { target: { value: "https://two.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Add server" }));
    await waitFor(() => {
      const saved = JSON.parse(String(settings.values.get("mcp_servers"))) as Array<{ url: string }>;
      expect(saved.map((server) => server.url)).toEqual(["https://mcp.example", "https://two.example"]);
    });
  });

  it("refuses to add the same server twice", async () => {
    const settings = settingStore({
      mcp_servers: serversSetting([{ url: "https://mcp.example", trusted: false }]),
    });
    await renderWithServers(settings);
    fireEvent.change(screen.getByLabelText("MCP server URL"), { target: { value: "https://mcp.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Add server" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/already in the list/));
    expect(settings.setSetting).not.toHaveBeenCalled();
  });

  it("removes a server and persists the list", async () => {
    const settings = settingStore({
      mcp_servers: serversSetting([
        { url: "https://one.example", trusted: false },
        { url: "https://two.example", trusted: false },
      ]),
    });
    await renderWithServers(settings);
    fireEvent.click(screen.getByRole("button", { name: "Remove https://one.example" }));
    await waitFor(() => {
      const saved = JSON.parse(String(settings.values.get("mcp_servers"))) as Array<{ url: string }>;
      expect(saved.map((server) => server.url)).toEqual(["https://two.example"]);
    });
  });

  it("tests a server and shows the tool count", async () => {
    const settings = settingStore({
      mcp_servers: serversSetting([{ url: "https://mcp.example", trusted: false }]),
    });
    vi.mocked(mcpListTools).mockResolvedValue([
      { name: "ping", description: null, inputSchema: { type: "object" } },
    ]);
    await renderWithServers(settings);
    fireEvent.click(screen.getByRole("button", { name: "Test https://mcp.example" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/1 tool/));
    expect(mcpListTools).toHaveBeenCalledWith("https://mcp.example");
  });

  it("shows the error when the test fails", async () => {
    const settings = settingStore({
      mcp_servers: serversSetting([{ url: "https://mcp.example", trusted: false }]),
    });
    vi.mocked(mcpListTools).mockRejectedValue(new Error("connection refused"));
    await renderWithServers(settings);
    fireEvent.click(screen.getByRole("button", { name: "Test https://mcp.example" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(/Failed: connection refused/),
    );
  });

  it("toggles trust, persists it, and readMcpServers returns the stored list", async () => {
    const settings = settingStore({
      mcp_servers: serversSetting([{ url: "https://mcp.example", trusted: false }]),
    });
    await renderWithServers(settings);
    fireEvent.click(screen.getByRole("button", { name: "Trust https://mcp.example" }));
    await waitFor(() => {
      const saved = JSON.parse(String(settings.values.get("mcp_servers"))) as Array<{ trusted: boolean }>;
      expect(saved[0].trusted).toBe(true);
    });
    expect(screen.getByRole("button", { name: "Trust https://mcp.example" }).getAttribute("aria-pressed")).toBe("true");
    expect(await readMcpServers()).toEqual([{ url: "https://mcp.example", trusted: true }]);
  });

  it("readMcpServers ignores a malformed list", async () => {
    const settings = settingStore({ mcp_servers: "{not json" });
    vi.mocked(settingsSync).mockReturnValue(settings as never);
    expect(await readMcpServers()).toEqual([]);
  });
});
