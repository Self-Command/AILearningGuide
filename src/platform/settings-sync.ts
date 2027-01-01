import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "./detect";
import type { InvokeFn } from "./secret-store";

/**
 * One-way mirror of the learner's settings and progress into the desktop database.
 *
 * The zustand store remains the source of truth in both environments; on the desktop app the
 * same values are also written to SQLite so they survive a cleared web view and can be read by
 * the Rust side. The web implementation has nothing to mirror into, so it resolves immediately.
 *
 * Failures are swallowed on purpose: the local store is still correct, and the database is a
 * copy. A locked database must not surface as a settings error in the UI.
 */
export interface ProgressRecord {
  moduleId: string;
  currentStep: number;
  checkpointScore: number;
  completed: boolean;
  updatedAt: string;
}

export interface SettingsSync {
  setSetting(key: string, value: unknown): Promise<void>;
  /** Reads a mirrored setting back; `null` when absent. Web has nothing to mirror, so it always returns `null`. */
  getSetting(key: string): Promise<unknown>;
  upsertProgress(record: ProgressRecord): Promise<void>;
}

export function webSettingsSync(): SettingsSync {
  return {
    setSetting: async () => undefined,
    getSetting: async () => null,
    upsertProgress: async () => undefined,
  };
}

/** Mirrors the Rust commands the app store already calls; argument shapes are a contract with `src-tauri/src/lib.rs`. */
export function desktopSettingsSync(invokeFn: InvokeFn): SettingsSync {
  return {
    setSetting: (key, value) =>
      invokeFn("set_setting", { key, value: JSON.stringify(value) })
        .then(() => undefined)
        .catch(() => undefined),
    getSetting: (key) =>
      invokeFn<string | null>("get_setting", { key })
        .then((raw) => (raw === null || raw === undefined ? null : safeParse(raw)))
        .catch(() => null),
    upsertProgress: (progress) =>
      invokeFn("upsert_module_progress", { progress })
        .then(() => undefined)
        .catch(() => undefined),
  };
}

/** `set_setting` stores JSON.stringify'd values; a value that is not valid JSON is returned as the raw string. */
function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

let cached: SettingsSync | undefined;

/** The platform's sync adapter, chosen once per session. */
export function settingsSync(): SettingsSync {
  if (!cached) cached = isDesktop() ? desktopSettingsSync(invoke) : webSettingsSync();
  return cached;
}
