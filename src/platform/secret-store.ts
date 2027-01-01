import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "./detect";

/**
 * Where API keys live.
 *
 * The web implementation keeps them in `localStorage` under `secret:<provider>`. That is the
 * same place every browser-based chat product keeps them, and it has the same exposure:
 * any script running in this browser (an extension, an XSS) can read them. The desktop
 * implementation writes them to the operating-system keychain through Rust, where the web
 * view cannot read them back — which is why `get` is a no-op there.
 */
export interface SecretStore {
  set(provider: string, secret: string): Promise<void>;
  get(provider: string): Promise<string | null>;
  delete(provider: string): Promise<void>;
  has(provider: string): Promise<boolean>;
}

/** Mirrors `invoke` from `@tauri-apps/api/core` loosely enough to inject a fake in tests. */
export type InvokeFn = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

const keyFor = (provider: string) => `secret:${provider}`;

function storageFailure(operation: string, error: unknown): Error {
  const reason = error instanceof Error ? error.message : String(error);
  return new Error(`Browser storage is unavailable: ${operation} failed (${reason})`);
}

export function webSecretStore(storage: Storage = localStorage): SecretStore {
  return {
    async set(provider, secret) {
      try {
        storage.setItem(keyFor(provider), secret);
      } catch (error) {
        throw storageFailure("writing the key", error);
      }
    },
    async get(provider) {
      try {
        return storage.getItem(keyFor(provider));
      } catch {
        return null;
      }
    },
    async delete(provider) {
      try {
        storage.removeItem(keyFor(provider));
      } catch (error) {
        throw storageFailure("removing the key", error);
      }
    },
    async has(provider) {
      try {
        return storage.getItem(keyFor(provider)) !== null;
      } catch {
        return false;
      }
    },
  };
}

/**
 * Desktop secrets live in the system keychain, which the app can write and delete but never
 * read back through this interface: `get` always resolves to `null`. Nothing in the UI needs
 * the plaintext of a stored key; it only asks `has` to decide whether to show "stored".
 */
export function desktopSecretStore(invokeFn: InvokeFn): SecretStore {
  return {
    async set(provider, secret) {
      await invokeFn<void>("set_provider_secret", { provider, secret });
    },
    async get() {
      return null;
    },
    async delete(provider) {
      await invokeFn<void>("delete_provider_secret", { provider });
    },
    async has(provider) {
      return Boolean(await invokeFn<boolean>("has_provider_secret", { provider }));
    },
  };
}

let instance: SecretStore | undefined;

/** The secret store for the current platform, created on first use. */
export function secretStore(): SecretStore {
  if (!instance) {
    instance = isDesktop() ? desktopSecretStore(invoke as InvokeFn) : webSecretStore();
  }
  return instance;
}
