import { describe, expect, it, vi } from "vitest";
import { webSecretStore, desktopSecretStore } from "./secret-store";

function fakeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, v); },
  } as Storage;
}

describe("webSecretStore", () => {
  it("persists across instances under the secret: prefix", async () => {
    const storage = fakeStorage();
    await webSecretStore(storage).set("openai", "sk-1");
    expect(storage.getItem("secret:openai")).toBe("sk-1");
    expect(await webSecretStore(storage).get("openai")).toBe("sk-1");
    expect(await webSecretStore(storage).has("openai")).toBe(true);
    expect(await webSecretStore(storage).has("anthropic")).toBe(false);
  });
  it("deletes only the requested provider", async () => {
    const storage = fakeStorage({ "secret:openai": "a", "secret:google": "b" });
    await webSecretStore(storage).delete("openai");
    expect(await webSecretStore(storage).has("openai")).toBe(false);
    expect(await webSecretStore(storage).has("google")).toBe(true);
  });
  it("reports storage failures instead of surfacing a raw DOMException", async () => {
    const broken = { ...fakeStorage(), setItem: () => { throw new DOMException("QuotaExceeded", "QuotaExceededError"); } } as Storage;
    await expect(webSecretStore(broken).set("openai", "x")).rejects.toThrow(/Browser storage is unavailable/);
  });
});

describe("desktopSecretStore", () => {
  it("calls the existing Rust commands with the existing argument shapes", async () => {
    const calls: Array<[string, Record<string, unknown> | undefined]> = [];
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => { calls.push([cmd, args]); return cmd === "has_provider_secret"; });
    const store = desktopSecretStore(invoke as never);
    await store.set("openai", "sk-1");
    expect(await store.has("openai")).toBe(true);
    await store.delete("openai");
    expect(calls).toEqual([
      ["set_provider_secret", { provider: "openai", secret: "sk-1" }],
      ["has_provider_secret", { provider: "openai" }],
      ["delete_provider_secret", { provider: "openai" }],
    ]);
  });
  it("cannot read a secret back (keychain is write-only from the app)", async () => {
    expect(await desktopSecretStore((async () => null) as never).get("openai")).toBeNull();
  });
});
