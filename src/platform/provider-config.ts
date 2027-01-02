import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "./detect";
import type { InvokeFn } from "./secret-store";
import type { ModelCapabilities, ProviderConfig, ProviderId } from "@app/chat/types";

/**
 * Where each provider's connection details live, and which model each of the three slots uses.
 *
 * The Rust `provider_config` table holds only `{ provider, base_url, model, enabled }`. The two
 * richer fields — `capabilities` (filled by probing) and `extraHeaders` — are kept in a separate
 * key-value on BOTH platforms so no Rust migration is needed: `localStorage["provider-extra:<id>"]`
 * on the web, and the existing `set_setting`/`get_setting` commands on the desktop with the key
 * `provider_extra_<id>`. `get`/`list` merge the two halves back together.
 *
 * The three model slots (chat / generate / review) are the same story: `slot-model:<slot>` on the
 * web, `slot_model_<slot>` in `settings` on the desktop.
 */
export type ModelSlot = "chat" | "generate" | "review";

export interface SlotModel {
  providerId: ProviderId;
  modelId: string;
}

export type SlotModels = Record<ModelSlot, SlotModel | null>;

export interface ProviderConfigStore {
  get(id: ProviderId): Promise<ProviderConfig | null>;
  list(): Promise<ProviderConfig[]>;
  upsert(config: ProviderConfig): Promise<void>;
  slotModels(): Promise<SlotModels>;
  setSlotModel(slot: ModelSlot, providerId: ProviderId, modelId: string): Promise<void>;
  /** Called after any write; a Settings page's pickers re-read instead of waiting for a reload. */
  subscribe(listener: () => void): () => void;
}

/** Write notifications shared by every store instance; the Settings page's pickers listen. */
const listeners = new Set<() => void>();

function notifyChanged() {
  for (const listener of listeners) listener();
}

interface ProviderExtra {
  capabilities?: ModelCapabilities;
  extraHeaders?: Record<string, string>;
}

interface LegacyConfig {
  provider: string;
  model: string;
  baseUrl: string;
}

const extraKey = (id: string) => `provider-extra:${id}`;
const slotKey = (slot: ModelSlot) => `slot-model:${slot}`;
const CONFIG_PREFIX = "provider-config:";
const MIGRATION_MARKER = "migrated_provider_config_v1";
const SLOTS: readonly ModelSlot[] = ["chat", "generate", "review"];

/** True once any provider row exists in the new store. */
function hasAnyConfig(storage: Storage): boolean {
  for (let index = 0; index < storage.length; index += 1) {
    if (storage.key(index)?.startsWith(CONFIG_PREFIX)) return true;
  }
  return false;
}

function parseJson<T>(text: string | null | undefined): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && [
    "openai",
    "anthropic",
    "google",
    "openrouter",
    "deepseek",
    "groq",
    "together",
    "mistral",
    "xai",
    "zhipu",
    "ollama",
    "lmstudio",
    "compatible",
  ].includes(value);
}

function toSlotModel(value: unknown): SlotModel | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  return isProviderId(record.providerId) && typeof record.modelId === "string"
    ? { providerId: record.providerId, modelId: record.modelId }
    : null;
}

/** Reads the zustand-persisted blob the web app writes, without importing the store at module load. */
function readWebLegacy(): LegacyConfig | null {
  const persisted = parseJson<{ state?: Record<string, unknown> }>(localStorage.getItem("the-ai-guide"));
  const state = persisted?.state;
  if (!state) return null;
  const provider = state.provider;
  if (typeof provider !== "string" || provider === "none") return null;
  return {
    provider,
    model: typeof state.providerModel === "string" ? state.providerModel : "",
    baseUrl: typeof state.providerBaseUrl === "string" ? state.providerBaseUrl : "",
  };
}

/**
 * Moves the pre-stage-3 single-provider settings into the new store. Runs on the first `list()`.
 * "Once" is guaranteed by CLEARING the legacy fields: the marker alone would not stop a second
 * run, because the legacy fields would still be present.
 */
async function migrateLegacy(
  legacy: LegacyConfig | null,
  write: (config: ProviderConfig) => Promise<void>,
  setChatSlot: (providerId: ProviderId, modelId: string) => Promise<void>,
  markMigrated: () => void,
  clear: () => Promise<void>,
): Promise<void> {
  if (!legacy || !isProviderId(legacy.provider)) return;
  await write({ id: legacy.provider, baseUrl: legacy.baseUrl, model: legacy.model, enabled: true });
  await setChatSlot(legacy.provider, legacy.model);
  await clear();
  markMigrated();
}

export function webProviderConfigStore(storage: Storage = localStorage): ProviderConfigStore {
  const readExtra = (id: string): ProviderExtra => parseJson<ProviderExtra>(storage.getItem(extraKey(id))) ?? {};
  const writeExtra = (id: string, extra: ProviderExtra) => storage.setItem(extraKey(id), JSON.stringify(extra));
  const readConfig = (id: string): ProviderConfig | null => {
    const raw = parseJson<Record<string, unknown>>(storage.getItem(`${CONFIG_PREFIX}${id}`));
    return raw && isProviderId(raw.id) ? (raw as unknown as ProviderConfig) : null;
  };
  const writeConfig = (config: ProviderConfig) =>
    storage.setItem(`${CONFIG_PREFIX}${config.id}`, JSON.stringify({ id: config.id, baseUrl: config.baseUrl, model: config.model, enabled: config.enabled }));
  const merge = (config: ProviderConfig | null, id: string): ProviderConfig | null => {
    if (!config) return null;
    const extra = readExtra(id);
    return { ...config, ...(extra.capabilities ? { capabilities: extra.capabilities } : {}), ...(extra.extraHeaders ? { extraHeaders: extra.extraHeaders } : {}) };
  };
  const migrated = () => storage.getItem(MIGRATION_MARKER) === "1";

  const store: ProviderConfigStore = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async get(id) {
      return merge(readConfig(id), id);
    },
    async list() {
      // Only a pre-stage-3 install migrates: one with the legacy single-provider fields and no
      // `provider-config:*` rows yet. Once the Settings page has written a row, the zustand
      // `provider` field is the NEW value (set right before the write), not a legacy leftover —
      // migrating it again would wipe the connection the learner just stored.
      if (!migrated() && !hasAnyConfig(storage)) {
        // Imported lazily so this platform module never depends on the store at module load.
        const { useAppStore } = await import("@app/store/app-store");
        await migrateLegacy(
          readWebLegacy(),
          (config) => store.upsert(config),
          (providerId, modelId) => store.setSlotModel("chat", providerId, modelId),
          () => storage.setItem(MIGRATION_MARKER, "1"),
          async () => {
            useAppStore.getState().setProvider("none");
            useAppStore.getState().setProviderModel("");
            useAppStore.getState().setProviderBaseUrl("");
          },
        );
      }
      if (!migrated()) storage.setItem(MIGRATION_MARKER, "1");
      const ids: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(CONFIG_PREFIX)) ids.push(key.slice(CONFIG_PREFIX.length));
      }
      return ids.sort().flatMap((id) => {
        const merged = merge(readConfig(id), id);
        return merged ? [merged] : [];
      });
    },
    async upsert(config) {
      writeConfig(config);
      writeExtra(config.id, { capabilities: config.capabilities, extraHeaders: config.extraHeaders });
      notifyChanged();
    },
    async slotModels() {
      const out = {} as SlotModels;
      for (const slot of SLOTS) out[slot] = toSlotModel(parseJson(storage.getItem(slotKey(slot))));
      return out;
    },
    async setSlotModel(slot, providerId, modelId) {
      storage.setItem(slotKey(slot), JSON.stringify({ providerId, modelId }));
      notifyChanged();
    },
  };
  return store;
}

/** A convenience for callers that only need the slots on the web; the store exposes the same methods. */
export function webSlotModels(): Pick<ProviderConfigStore, "slotModels" | "setSlotModel"> {
  return webProviderConfigStore();
}

/** Rust `ProviderConfigRecord` deserialises to this camelCase shape; `base_url` may be null. */
interface RustProviderConfig {
  provider: string;
  baseUrl: string | null;
  model: string | null;
  enabled: boolean;
}

const DESKTOP_EXTRA_PREFIX = "provider_extra_";
const DESKTOP_SLOT_PREFIX = "slot_model_";
const DESKTOP_MIGRATION_MARKER = "migrated_provider_config_v1";

export function desktopProviderConfigStore(invokeFn: InvokeFn): ProviderConfigStore {
  const getSetting = async (key: string): Promise<unknown> => {
    const raw = await invokeFn<string | null>("get_setting", { key });
    return parseJson<unknown>(raw) ?? raw;
  };
  const setSetting = (key: string, value: unknown) =>
    invokeFn("set_setting", { key, value: JSON.stringify(value) }).then(() => undefined);
  const readExtra = async (id: string): Promise<ProviderExtra> =>
    (await getSetting(`${DESKTOP_EXTRA_PREFIX}${id}`)) as ProviderExtra | null ?? {};
  const writeExtra = (id: string, extra: ProviderExtra) => setSetting(`${DESKTOP_EXTRA_PREFIX}${id}`, extra);
  const merge = async (row: RustProviderConfig | null): Promise<ProviderConfig | null> => {
    if (!row || !isProviderId(row.provider)) return null;
    const extra = await readExtra(row.provider);
    return {
      id: row.provider,
      baseUrl: row.baseUrl ?? "",
      model: row.model ?? "",
      enabled: row.enabled,
      ...(extra.capabilities ? { capabilities: extra.capabilities } : {}),
      ...(extra.extraHeaders ? { extraHeaders: extra.extraHeaders } : {}),
    };
  };
  const readLegacy = async (): Promise<LegacyConfig | null> => {
    const provider = await getSetting("provider");
    if (typeof provider !== "string" || provider === "none") return null;
    const model = await getSetting("provider_model");
    const baseUrl = await getSetting("provider_base_url");
    return { provider, model: typeof model === "string" ? model : "", baseUrl: typeof baseUrl === "string" ? baseUrl : "" };
  };
  const migrated = async () => (await getSetting(DESKTOP_MIGRATION_MARKER)) === true;
  const markMigrated = () => setSetting(DESKTOP_MIGRATION_MARKER, true);

  const store: ProviderConfigStore = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async get(id) {
      return merge(await invokeFn<RustProviderConfig | null>("get_provider_config", { provider: id }));
    },
    async list() {
      const existingRows = await invokeFn<RustProviderConfig[]>("list_provider_configs", {});
      // Same guard as the web store: a pre-stage-3 install has no provider rows yet.
      if (!(await migrated()) && existingRows.length === 0) {
        // Same lazy import as the web path. On the desktop the persisted copy is cleared through
        // the INJECTED invoke (not the store's SettingsSync, which binds the real one at module load),
        // so a test with a fake invoke observes the clear.
        const { useAppStore } = await import("@app/store/app-store");
        await migrateLegacy(
          await readLegacy(),
          (config) => store.upsert(config),
          (providerId, modelId) => store.setSlotModel("chat", providerId, modelId),
          markMigrated,
          async () => {
            await setSetting("provider", "none");
            await setSetting("provider_model", "");
            await setSetting("provider_base_url", "");
            useAppStore.getState().setProvider("none");
            useAppStore.getState().setProviderModel("");
            useAppStore.getState().setProviderBaseUrl("");
          },
        );
      }
      if (!(await migrated())) await markMigrated();
      const rows = await invokeFn<RustProviderConfig[]>("list_provider_configs", {});
      const merged = await Promise.all(rows.map(merge));
      return merged.filter((config): config is ProviderConfig => config !== null).sort((a, b) => a.id.localeCompare(b.id));
    },
    async upsert(config) {
      await invokeFn("upsert_provider_config", {
        config: { provider: config.id, baseUrl: config.baseUrl, model: config.model, enabled: config.enabled },
      });
      await writeExtra(config.id, { capabilities: config.capabilities, extraHeaders: config.extraHeaders });
      notifyChanged();
    },
    async slotModels() {
      const out = {} as SlotModels;
      for (const slot of SLOTS) out[slot] = toSlotModel(await getSetting(`${DESKTOP_SLOT_PREFIX}${slot}`));
      return out;
    },
    async setSlotModel(slot, providerId, modelId) {
      await setSetting(`${DESKTOP_SLOT_PREFIX}${slot}`, { providerId, modelId });
      notifyChanged();
    },
  };
  return store;
}

let cached: ProviderConfigStore | undefined;

/** The platform's provider-config store, chosen once per session. */
export function providerConfigStore(): ProviderConfigStore {
  if (!cached) cached = isDesktop() ? desktopProviderConfigStore(invoke) : webProviderConfigStore();
  return cached;
}
