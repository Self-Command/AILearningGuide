import { Plug, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { isDesktop, mcpListTools, settingsSync } from "@app/platform";

export interface McpServer {
  url: string;
  trusted: boolean;
}

const STORAGE_KEY = "mcp_servers";

function parseServers(raw: unknown): McpServer[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const url = (item as { url?: unknown }).url;
      if (typeof url !== "string" || !url.trim()) return [];
      return [{ url: url.trim(), trusted: Boolean((item as { trusted?: unknown }).trusted) }];
    });
  } catch {
    return [];
  }
}

/**
 * The configured MCP servers, for the tool builder. Reads the store without a platform check so a
 * caller that already knows it is on the desktop gets the list; on the web the store is empty and
 * MCP tools are never registered, so the result is `[]` there anyway.
 */
export async function readMcpServers(): Promise<McpServer[]> {
  return parseServers(await settingsSync().getSetting(STORAGE_KEY));
}

async function writeServers(servers: McpServer[]): Promise<void> {
  await settingsSync().setSetting(STORAGE_KEY, JSON.stringify(servers));
}

/**
 * MCP servers under AI connection, desktop only. Each row can be tested (lists the remote tools)
 * and trusted (a trusted server's tools run without the per-call approval prompt).
 */
export function McpSettings({ desktop = isDesktop() }: { desktop?: boolean }) {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [busyUrl, setBusyUrl] = useState<string | null>(null);
  const sync = settingsSync();

  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    void sync.getSetting(STORAGE_KEY).then((raw) => {
      if (!disposed) setServers(parseServers(raw));
    });
    return () => {
      disposed = true;
    };
  }, [desktop, sync]);

  if (!desktop) return null;

  const commit = async (next: McpServer[]) => {
    setServers(next);
    await writeServers(next);
  };

  const add = async () => {
    const url = draft.trim();
    if (!url) return;
    if (servers.some((server) => server.url === url)) {
      setStatus("That server is already in the list.");
      return;
    }
    await commit([...servers, { url, trusted: false }]);
    setDraft("");
    setStatus("");
  };

  const remove = async (url: string) => commit(servers.filter((server) => server.url !== url));

  const toggleTrust = async (url: string) =>
    commit(servers.map((server) => (server.url === url ? { ...server, trusted: !server.trusted } : server)));

  const test = async (url: string) => {
    setBusyUrl(url);
    setStatus(`Testing ${url}…`);
    try {
      const tools = await mcpListTools(url);
      setStatus(`${url}: ${tools.length} tool${tools.length === 1 ? "" : "s"}`);
    } catch (error) {
      setStatus(`Failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusyUrl(null);
    }
  };

  return (
    <>
      <header className="settings-section-heading">
        <h2>MCP servers</h2>
        <p>Desktop only. Connect a Model Context Protocol server to expose its tools to the guide.</p>
      </header>
      <div className="provider-form mcp-settings">
        {servers.length === 0 && (
          <p>No MCP servers yet. Add one to expose its tools to the guide; every call asks for approval until you trust the server.</p>
        )}
      {servers.map((server) => (
        <div className="mcp-settings__row" key={server.url}>
          <code>{server.url}</code>
          <div className="provider-actions">
            <button
              type="button"
              className="settings-action settings-action--secondary"
              aria-label={`Test ${server.url}`}
              disabled={busyUrl !== null}
              onClick={() => void test(server.url)}
            >
              Test
            </button>
            <button
              type="button"
              className={`settings-action settings-action--secondary${server.trusted ? " is-active" : ""}`}
              aria-label={`Trust ${server.url}`}
              aria-pressed={server.trusted}
              disabled={busyUrl !== null}
              onClick={() => void toggleTrust(server.url)}
            >
              {server.trusted ? "Trusted" : "Trust"}
            </button>
            <button
              type="button"
              className="settings-action settings-action--secondary"
              aria-label={`Remove ${server.url}`}
              disabled={busyUrl !== null}
              onClick={() => void remove(server.url)}
            >
              <Trash2 />
            </button>
          </div>
        </div>
      ))}
      <label className="settings-field">
        <span>MCP server URL</span>
        <div>
          <Plug />
          <input
            type="url"
            value={draft}
            placeholder="https://example-mcp-server/sse or /mcp"
            onChange={(event) => setDraft(event.target.value)}
            disabled={busyUrl !== null}
          />
        </div>
      </label>
      <div className="provider-actions">
        <button
          type="button"
          className="settings-action"
          aria-label="Add server"
          disabled={busyUrl !== null || !draft.trim()}
          onClick={() => void add()}
        >
          <Plus /> Add server
        </button>
      </div>
        {status && <p className="guide-notice" role="status">{status}</p>}
      </div>
    </>
  );
}
