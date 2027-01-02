import { useCallback, useEffect, useMemo, useState } from "react";
import { listModels } from "@app/chat/providers/discover";
import { presetById, providerPresets } from "@app/chat/providers/presets";
import { browserBaseUrl } from "@app/chat/providers/registry";
import type { ModelInfo, ProviderConfig, ProviderId } from "@app/chat/types";
import { isDesktop, providerConfigStore, secretStore } from "@app/platform";
import type { ModelSlot } from "@app/platform";
import "./picker.css";

const SLOT_LABELS: Record<ModelSlot, string> = {
  chat: "Chat",
  generate: "Course generation",
  review: "Review",
};

function formatContextWindow(tokens: number | undefined): string | null {
  if (!tokens) return null;
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens);
}

/**
 * Lists every enabled provider's models and writes the chosen one into a slot.
 *
 * Discovery needs the API key. On the web the key lives in localStorage and can be read back; on
 * the desktop the keychain is write-only from the app, so `secretStore().get()` returns null and the
 * picker asks for the key again — it is used for this one request and is never persisted. (A Rust
 * `list_models` proxy that keeps the key on the Rust side is a stage-5 follow-up.)
 */
export function ModelPicker({ slot = "chat", desktop = isDesktop() }: { slot?: ModelSlot; desktop?: boolean }) {
  const store = providerConfigStore();
  const [configs, setConfigs] = useState<ProviderConfig[]>([]);
  const [models, setModels] = useState<Partial<Record<ProviderId, ModelInfo[]>>>({});
  const [failed, setFailed] = useState<Partial<Record<ProviderId, string>>>({});
  const [loading, setLoading] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [current, setCurrent] = useState<{ providerId: ProviderId; modelId: string } | null>(null);
  const [manual, setManual] = useState<Partial<Record<ProviderId, string>>>({});
  const [reentering, setReentering] = useState<ProviderId | null>(null);
  const [freshKey, setFreshKey] = useState("");

  const discover = useCallback(
    async (config: ProviderConfig, secret: string | null) => {
      const preset = presetById(config.id);
      if (!preset) return;
      setLoading((state) => ({ ...state, [config.id]: true }));
      try {
        // Browser model discovery must use the same origin proxy as generation. Vendor APIs do
        // not send CORS headers, and silently falling back to manual entry would hide that a
        // provider's live model list was never reachable.
        const found = await listModels(preset, { ...config, baseUrl: browserBaseUrl(config) }, secret);
        setModels((state) => ({ ...state, [config.id]: found }));
        setFailed((state) => ({ ...state, [config.id]: undefined }));
      } catch (error) {
        setFailed((state) => ({ ...state, [config.id]: error instanceof Error ? error.message : String(error) }));
      } finally {
        setLoading((state) => ({ ...state, [config.id]: false }));
      }
    },
    [],
  );

  const reload = useCallback(() => {
    let disposed = false;
    void (async () => {
      const [listed, slots] = await Promise.all([store.list(), store.slotModels()]);
      if (disposed) return;
      const enabled = listed.filter((config) => config.enabled);
      setConfigs(enabled);
      setCurrent(slots[slot]);
      // Read every provider's secret in parallel; a provider whose key cannot be read (the desktop
      // keychain is write-only) is recorded as "no-key" so the picker can ask for it again.
      const secrets = await Promise.all(
        enabled.map((config) => (presetById(config.id)?.needsKey ? secretStore().get(config.id) : Promise.resolve(null))),
      );
      if (disposed) return;
      for (const [index, config] of enabled.entries()) {
        if (secrets[index] || !presetById(config.id)?.needsKey) {
          void discover(config, secrets[index]);
        } else {
          setFailed((state) => ({ ...state, [config.id]: "no-key" }));
        }
      }
    })();
    return () => {
      disposed = true;
    };
  }, [discover, slot, store]);

  useEffect(() => {
    // The pickers sit below the provider form on the same Settings tab; a stored key or a
    // changed slot must show up at once instead of after a page reload.
    let dispose = reload();
    const unsubscribe = store.subscribe(() => {
      dispose();
      dispose = reload();
    });
    return () => {
      dispose();
      unsubscribe();
    };
  }, [reload, store]);

  const choose = useCallback(
    async (providerId: ProviderId, modelId: string) => {
      await store.setSlotModel(slot, providerId, modelId);
      setCurrent({ providerId, modelId });
    },
    [slot, store],
  );

  const options = useMemo(
    () =>
      configs.flatMap((config) =>
        (models[config.id] ?? []).map((model) => ({ config, model })),
      ),
    [configs, models],
  );

  return (
    <div className="model-picker" data-slot={slot}>
      <label className="model-picker__label" htmlFor={`model-picker-${slot}`}>
        {SLOT_LABELS[slot]}
      </label>
      <select
        id={`model-picker-${slot}`}
        className="model-picker__select"
        value={current ? `${current.providerId}/${current.modelId}` : ""}
        onChange={(event) => {
          const [providerId, ...rest] = event.target.value.split("/");
          if (providerId && rest.length) void choose(providerId as ProviderId, rest.join("/"));
        }}
      >
        <option value="" disabled>
          Choose a model
        </option>
        {current && !options.some(({ config, model }) => config.id === current.providerId && model.id === current.modelId) && (
          // The slot is set but discovery did not list it (CORS-blocked, or the account hides
          // the id); show it as chosen rather than making the learner think nothing is set.
          <option value={`${current.providerId}/${current.modelId}`}>
            {presetById(current.providerId)?.name ?? current.providerId} · {current.modelId} (entered by hand)
          </option>
        )}
        {options.map(({ config, model }) => (
          <option
            key={`${config.id}/${model.id}`}
            value={`${config.id}/${model.id}`}
            aria-selected={current?.providerId === config.id && current?.modelId === model.id}
            title={model.contextWindow ? `${formatContextWindow(model.contextWindow)} context` : undefined}
          >
            {presetById(config.id)?.name ?? config.id} · {model.displayName}
            {model.contextWindow ? ` · ${formatContextWindow(model.contextWindow)}` : ""}
            {config.capabilities?.tools ? " · tools ✓" : ""}
          </option>
        ))}
      </select>

      {configs.map((config) => {
        const preset = presetById(config.id);
        if (loading[config.id]) return <p key={config.id} className="model-picker__status">Discovering {preset?.name ?? config.id} models…</p>;
        if (!failed[config.id]) return null;
        const reason = failed[config.id];
        return (
          <p key={config.id} className="model-picker__notice">
            {preset?.name ?? config.id}: {reason === "no-key" ? "store an API key to discover its models." : reason}
          </p>
        );
      })}

      {(() => {
        // One manual-entry block for the picker as a whole, not one per provider: it applies to the
        // provider the slot currently uses, falling back to the first enabled one.
        const config = configs.find((item) => current?.providerId === item.id) ?? configs[0];
        if (!config) return null;
        const preset = presetById(config.id);
        const needsKeyAgain = desktop && Boolean(preset?.needsKey) && failed[config.id] === "no-key";
        // With discovered models on offer, the manual path is secondary — fold it away.
        const Manual = options.length > 0 ? "details" : "div";
        return (
          <>
            {needsKeyAgain && (
              <div className="model-picker__reenter">
                <p className="model-picker__notice">Re-enter the key to discover models. It is used once and not stored.</p>
                <input
                  type="password"
                  aria-label={`API key for ${preset?.name ?? config.id}`}
                  placeholder="API key"
                  value={reentering === config.id ? freshKey : ""}
                  onChange={(event) => {
                    setReentering(config.id);
                    setFreshKey(event.target.value);
                  }}
                />
                <button type="button" onClick={() => void discover(config, freshKey)}>
                  Discover
                </button>
              </div>
            )}
            <Manual className="model-picker__fallback">
              {options.length > 0 ? <summary className="model-picker__notice">Enter a model ID by hand</summary> : <p className="model-picker__notice">Or enter a model ID by hand.</p>}
              <label className="model-picker__manual">
                Model ID
                <input
                  type="text"
                  value={manual[config.id] ?? ""}
                  onChange={(event) => setManual((state) => ({ ...state, [config.id]: event.target.value }))}
                />
              </label>
              <button type="button" onClick={() => manual[config.id] && void choose(config.id, manual[config.id]!)}>
                Use this model
              </button>
            </Manual>
          </>
        );
      })()}

      {configs.length === 0 && (
        <p className="model-picker__notice">
          No provider configured yet. Add one below — {providerPresets.length} presets are available.
        </p>
      )}
    </div>
  );
}
