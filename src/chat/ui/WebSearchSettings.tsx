import { Globe, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { secretStore, settingsSync } from "@app/platform";
import { createWebSearchTool } from "@app/chat/tools/web-search";
import type { SearchEngine } from "@app/chat/tools/web-search";

const ENGINES: ReadonlyArray<{ id: SearchEngine; name: string; needsKey: boolean; note: string }> = [
  { id: "tavily", name: "Tavily", needsKey: true, note: "1,000 free searches a month." },
  { id: "brave", name: "Brave Search", needsKey: true, note: "Monthly free credit." },
  { id: "exa", name: "Exa", needsKey: true, note: "Semantic search." },
  { id: "searxng", name: "SearXNG", needsKey: false, note: "Your own instance; no key." },
];

/**
 * Web-search configuration under AI connection. The engine and the SearXNG URL are ordinary
 * settings; the API key goes through SecretStore (keychain on desktop, local storage on the web).
 */
export function WebSearchSettings() {
  const [engine, setEngine] = useState<SearchEngine>("tavily");
  const [key, setKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [searxngUrl, setSearxngUrl] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const sync = settingsSync();
  const secrets = secretStore();
  const current = ENGINES.find((item) => item.id === engine) ?? ENGINES[0];

  useEffect(() => {
    let disposed = false;
    void (async () => {
      const stored = await sync.getSetting("web_search_engine");
      const url = await sync.getSetting("searxng_url");
      if (disposed) return;
      if (typeof stored === "string" && ENGINES.some((item) => item.id === stored)) setEngine(stored as SearchEngine);
      if (typeof url === "string") setSearxngUrl(url);
    })();
    return () => {
      disposed = true;
    };
  }, [sync]);

  useEffect(() => {
    let disposed = false;
    setHasKey(false);
    if (!current.needsKey) return;
    void secrets.has(`web_search_${engine}`).then((present) => {
      if (!disposed) setHasKey(present);
    });
    return () => {
      disposed = true;
    };
  }, [engine, current.needsKey, secrets]);

  const save = async () => {
    setBusy(true);
    setStatus("");
    try {
      await sync.setSetting("web_search_engine", engine);
      if (engine === "searxng") await sync.setSetting("searxng_url", searxngUrl.trim());
      if (current.needsKey && key.trim()) {
        await secrets.set(`web_search_${engine}`, key.trim());
        setKey("");
        setHasKey(true);
      }
      setStatus("Saved.");
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setStatus("Testing…");
    try {
      // Test with what is ON THE FORM, not what the stores hold, and write nothing: a probe that
      // also saved would make "Test" indistinguishable from "Save". The stored key is the fallback
      // when the field is blank, so a user can re-test an already-saved configuration.
      const formSecrets = {
        get: async (provider: string) =>
          provider === `web_search_${engine}` && key.trim() ? key.trim() : secrets.get(provider),
        set: async () => undefined,
        delete: async () => undefined,
        has: (provider: string) => secrets.has(provider),
      };
      const formSettings = {
        getSetting: async (name: string) =>
          name === "web_search_engine" ? engine : name === "searxng_url" ? searxngUrl.trim() : sync.getSetting(name),
        setSetting: async () => undefined,
        upsertProgress: async () => undefined,
      };
      const tool = createWebSearchTool({ secretStore: formSecrets, settings: formSettings });
      const result = await tool.execute({ query: "attention is all you need", maxResults: 1 }, {
        threadId: "settings",
        moduleId: null,
        signal: new AbortController().signal,
        approval: { request: async () => true },
      });
      setStatus(result.isError ? `Failed: ${result.text}` : `Connected · ${result.sources?.[0]?.title ?? "1 result"}`);
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="provider-form web-search-settings">
      <label className="settings-field">
        <span>Search engine</span>
        <div>
          <Globe />
          <select
            value={engine}
            onChange={(event) => setEngine(event.target.value as SearchEngine)}
            disabled={busy}
          >
            {ENGINES.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </div>
      </label>
      <p>{current.note}{current.needsKey ? " The key is kept with your other AI keys." : ""}</p>

      {current.needsKey && (
        <label className="settings-field">
          <span>API key{hasKey ? " (stored)" : ""}</span>
          <div>
            <Search />
            <input
              type="password"
              value={key}
              placeholder={hasKey ? "Leave blank to keep the stored key" : "Paste the key"}
              onChange={(event) => setKey(event.target.value)}
              disabled={busy}
              autoComplete="off"
            />
          </div>
        </label>
      )}

      {engine === "searxng" && (
        <label className="settings-field">
          <span>SearXNG URL</span>
          <div>
            <Globe />
            <input
              type="url"
              value={searxngUrl}
              placeholder="http://localhost:8888"
              onChange={(event) => setSearxngUrl(event.target.value)}
              disabled={busy}
            />
          </div>
        </label>
      )}

      <div className="provider-actions">
        <button type="button" className="settings-action settings-action--secondary" disabled={busy} onClick={() => void test()}>
          Test
        </button>
        <button type="button" className="settings-action" disabled={busy} onClick={() => void save()}>
          Save
        </button>
      </div>
      {status && <p className="guide-notice" role="status">{status}</p>}
    </div>
  );
}
