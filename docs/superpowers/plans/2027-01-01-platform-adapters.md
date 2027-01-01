# Stage 2: Platform Adapters — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace every `window.__TAURI_INTERNALS__` check in app code with four small capability interfaces (`SecretStore`, `SettingsSync`, `LocalRuntime`, `WindowChrome`), each with a Web and a Desktop implementation, so the existing app behaves exactly as before on both platforms and later stages have a clean seam for `ChatTransport`.

**Architecture:** `src/platform/detect.ts` is the single place that reads `window.__TAURI_INTERNALS__`. `src/platform/index.ts` exposes four getters (`secretStore()`, `settingsSync()`, `localRuntime()`, `windowChrome()`) that return the Desktop or Web implementation lazily. Desktop implementations wrap the existing `invoke` calls unchanged (same command names, same argument shapes); Web implementations are `localStorage`, no-op, Web Speech API / bundled search, and no-op respectively. Existing call sites import the getter instead of testing the global.

**Tech Stack:** TypeScript, React 19, Zustand (existing), Vitest + jsdom, `@tauri-apps/api/core` (existing, Desktop only).

**Spec:** `docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md` §5.0 (revised 2027-01-01), §8 stage 2.

## Global Constraints

• **Behaviour-preserving refactor.** Every existing test must pass unchanged. The Rust command names and argument shapes (`set_provider_secret`, `has_provider_secret`, `delete_provider_secret`, `set_setting`, `upsert_module_progress`, `local_ai_status`, `local_chat`, `search_content`, `speak_text`, `stop_speaking`, the `install_local_ai` family) must be called exactly as today — `src-tauri/` is not modified.
• `window.__TAURI_INTERNALS__` may be read in **exactly one file**: `src/platform/detect.ts`. A test enforces this over `src/` excluding `detect.ts` and `vite-env.d.ts`.
• `ModuleWorkspace.tsx`'s `cloud_chat` dispatch, its `listen("local-chat-chunk")` subscription, and its two chat-persistence `invoke` calls stay as they are in this stage (chat-transport concerns deferred to stage 3). Only its `desktop` boolean and `local_chat` call move.
• Web is the default path: under jsdom (no `__TAURI_INTERNALS__`) no code path may call `invoke`. A test asserts `@tauri-apps/api/core` is imported only under `src/platform/`, with one documented exception (`ModuleWorkspace.tsx`, stage-3 debt, marked in-source).
• The Web `SecretStore` stores under `localStorage` keys prefixed `secret:`; the Settings page shows the Web threat-model notice from spec §5.0. The notice text is pinned in Task 6.
• Invariant A (built-in courses untouched) still holds: no file under `src/modules/` changes.
• Node ≥ 20.19; `npm`; Vitest includes `src/**/*.test.ts` and `src/**/*.test.tsx`.

## Review Focus

1. **A Desktop user with a key already in the keychain upgrades** — expected: `CloudProviderSettings` still finds it via `secretStore().has()` → Rust `has_provider_secret`, unchanged. Pinned in Task 1 (`calls the existing Rust commands…`) and Task 2.
2. **A Web user enters a key, reloads, and the key is still there** — expected: `localStorage["secret:openai"]` survives; `has()` returns true. Pinned in Task 1 (`persists across instances…`).
3. **A Web user opens the app where `localStorage` throws (Safari private mode, quota)** — expected: `set` rejects with a clear message; `has` returns false; no crash. Pinned in Task 1 (`reports storage failures…`).
4. **jsdom suite after the refactor** — expected: zero `__TAURI_INTERNALS__` reads outside `detect.ts`; zero `invoke` imports outside `src/platform/` except the marked stage-3 exception. Pinned in Task 7.
5. **Desktop `TitleBar` on macOS** — expected: `isNativeMacChrome()` still true so the traffic-light inset stays. Pinned in Task 5.

---

## File Structure

• `src/platform/detect.ts` — `isDesktop()`, the only reader of the Tauri global.
• `src/platform/secret-store.ts` — interface + Web/Desktop impls + `secretStore()` getter.
• `src/platform/settings-sync.ts` — interface + impls + getter.
• `src/platform/local-runtime.ts` — interface + impls + getter; owns the `LocalAiStatus`/`LocalChatChunk`/`LocalAiProgress`/`LocalChatRequest` types (re-exported by `lib/local-ai.ts` for compatibility).
• `src/platform/window-chrome.ts` — interface + impls + getter.
• `src/platform/index.ts` — re-exports.
• `src/platform/*.test.ts`, `src/platform/invariants.test.ts`.
• Modified: `src/store/app-store.ts`, `src/search/client.ts`, `src/lib/local-ai.ts`, `src/lib/speech.ts`, `src/components/CloudProviderSettings.tsx`, `src/components/LocalModelSettings.tsx`, `src/components/TitleBar.tsx`, `src/components/ModuleWorkspace.tsx`, `src/App.tsx`.

---

### Task 1: `SecretStore` with Web and Desktop implementations

**Files:**
• Create: `src/platform/detect.ts`
• Create: `src/platform/secret-store.ts`
• Create: `src/platform/index.ts` (starts with `isDesktop` + `secretStore`; later tasks add their getters)
• Test: `src/platform/secret-store.test.ts`

**Interfaces:**
• `isDesktop(): boolean` — `true` iff `window.__TAURI_INTERNALS__` is truthy; evaluated lazily and cached.
• `interface SecretStore { set(provider: string, secret: string): Promise<void>; get(provider: string): Promise<string | null>; delete(provider: string): Promise<void>; has(provider: string): Promise<boolean> }`.
• `webSecretStore(storage: Storage = localStorage): SecretStore` — keys `secret:<provider>`; `set` rejects with `Error("Browser storage is unavailable: <reason>")` when `setItem` throws; `get` returns `null` when absent or when reading throws.
• `desktopSecretStore(invokeFn): SecretStore` — maps to `set_provider_secret` / `has_provider_secret` / `delete_provider_secret` with `{ provider, secret }` / `{ provider }` / `{ provider }`. `get` returns `null` by design (keychain is write-only from the app); document it.
• `secretStore(): SecretStore` — `isDesktop() ? desktopSecretStore(invoke) : webSecretStore()`; the real `invoke` is imported inside this file only.

- [ ] **Step 1: Write the failing test**

```ts
// src/platform/secret-store.test.ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/platform/secret-store.test.ts`
Expected: FAIL — cannot resolve `./secret-store`.

- [ ] **Step 3: Implement `detect.ts` and `secret-store.ts`** exactly per Interfaces.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/platform/secret-store.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/platform/detect.ts src/platform/secret-store.ts src/platform/index.ts src/platform/secret-store.test.ts
git commit -m "feat(platform): SecretStore with web and desktop implementations"
```

### Task 2: Wire `CloudProviderSettings` to `SecretStore`

**Files:**
• Modify: `src/components/CloudProviderSettings.tsx`
• Test: `src/components/CloudProviderSettings.test.tsx` (new)

**Interfaces:**
• Consumes: `secretStore()` from Task 1. Produces no new exports; Desktop behaviour unchanged, Web now stores keys in `localStorage`.
• **Controller ruling (builder check #1):** `saveProvider` currently returns early on Web with the copy "Keys can only be stored in the signed desktop app" (`CloudProviderSettings.tsx` ~`:153-158`). That early return **must be removed** in this task — it is the whole point of the stage. Replace the copy with nothing (the Task 6 notice explains where keys live). The connection-test branch (`desktop ? invoke("test_provider_connection") : testProviderInBrowser`) is **not** touched (stage 3).

- [ ] **Step 1: Write the failing test**

```tsx
// src/components/CloudProviderSettings.test.tsx
// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CloudProviderSettings } from "./CloudProviderSettings";
import { secretStore } from "@app/platform";

vi.mock("@app/platform", async () => {
  const actual = await vi.importActual<typeof import("@app/platform")>("@app/platform");
  return { ...actual, secretStore: vi.fn() };
});

describe("CloudProviderSettings on the web", () => {
  beforeEach(() => localStorage.clear());

  it("saves an API key through the secret store", async () => {
    vi.mocked(secretStore).mockReturnValue({
      set: vi.fn(async (p, s) => localStorage.setItem(`secret:${p}`, s)),
      get: vi.fn(async () => null),
      delete: vi.fn(async (p) => localStorage.removeItem(`secret:${p}`)),
      has: vi.fn(async (p) => localStorage.getItem(`secret:${p}`) !== null),
    });
    render(<CloudProviderSettings />);
    await userEvent.type(screen.getByLabelText(/api key/i), "sk-test-123");
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(localStorage.getItem("secret:openai")).toBe("sk-test-123"));
  });
});
```

Note: the labels (`/api key/i`, `/save/i`) must match the component's existing copy — read the component first and align the regexes to its real strings; do not change the component's copy.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/CloudProviderSettings.test.tsx`
Expected: FAIL — the component calls `invoke` directly, which throws in jsdom.

- [ ] **Step 3: Replace the three secret `invoke` calls with `secretStore()` and remove the Web early-return**

`invoke<boolean>("has_provider_secret", { provider })` → `secretStore().has(provider)`; `invoke("set_provider_secret", …)` → `secretStore().set(provider, secret)`; `invoke("delete_provider_secret", …)` → `secretStore().delete(provider)`. Delete the `if (!desktop()) { setMessage("Keys can only be stored…"); return; }` block so Web reaches `secretStore().set(...)`. Keep `upsert_provider_config` / `get_provider_config` / `test_provider_connection` on `invoke` (stage 3); the `desktop()` helper may stay if the connection-test branch still uses it.

- [ ] **Step 4: Run the new test and the existing settings test**

Run: `npx vitest run src/components/CloudProviderSettings.test.tsx src/components/SettingsScreen.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/CloudProviderSettings.tsx src/components/CloudProviderSettings.test.tsx
git commit -m "refactor(settings): read and write provider keys through SecretStore"
```

### Task 3: `SettingsSync` and the app store

**Files:**
• Create: `src/platform/settings-sync.ts`
• Modify: `src/store/app-store.ts`
• Modify: `src/platform/index.ts` (add `settingsSync` + types)
• Test: `src/platform/settings-sync.test.ts`

**Interfaces:**
• `interface SettingsSync { setSetting(key: string, value: unknown): Promise<void>; upsertProgress(record: ProgressRecord): Promise<void> }` with `ProgressRecord = { moduleId: string; currentStep: number; checkpointScore: number; completed: boolean; updatedAt: string }` — the shape `syncProgress` builds today.
• `webSettingsSync()` — both resolve immediately. `desktopSettingsSync(invokeFn)` — `set_setting` with `{ key, value: JSON.stringify(value) }`; `upsert_module_progress` with `{ progress: record }`; errors swallowed (`.catch(() => undefined)`), exactly as today. `settingsSync()` getter.

- [ ] **Step 1: Write the failing test**

```ts
// src/platform/settings-sync.test.ts
import { describe, expect, it, vi } from "vitest";
import { webSettingsSync, desktopSettingsSync } from "./settings-sync";

describe("settingsSync", () => {
  it("web implementation is a no-op that never throws", async () => {
    await expect(webSettingsSync().setSetting("theme", "dark")).resolves.toBeUndefined();
    await expect(webSettingsSync().upsertProgress({ moduleId: "m", currentStep: 0, checkpointScore: 0, completed: false, updatedAt: "now" })).resolves.toBeUndefined();
  });
  it("desktop implementation serialises the value and forwards the record unchanged", async () => {
    const invoke = vi.fn(async () => undefined);
    const sync = desktopSettingsSync(invoke as never);
    await sync.setSetting("mode", "plain");
    await sync.upsertProgress({ moduleId: "attention", currentStep: 2, checkpointScore: 0.5, completed: false, updatedAt: "2027-01-01T00:00:00Z" });
    expect(invoke).toHaveBeenNthCalledWith(1, "set_setting", { key: "mode", value: "\"plain\"" });
    expect(invoke).toHaveBeenNthCalledWith(2, "upsert_module_progress", { progress: { moduleId: "attention", currentStep: 2, checkpointScore: 0.5, completed: false, updatedAt: "2027-01-01T00:00:00Z" } });
  });
  it("desktop implementation swallows transport errors like the current code", async () => {
    const invoke = vi.fn(async () => { throw new Error("db locked"); });
    await expect(desktopSettingsSync(invoke as never).setSetting("theme", "dark")).resolves.toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails, implement, verify green**

Run: `npx vitest run src/platform/settings-sync.test.ts` → FAIL → implement → PASS (3).

- [ ] **Step 3: Replace `syncSetting` / `syncProgress` bodies in `app-store.ts`**

Keep both function names and signatures; delegate to `settingsSync()`. Replace the `theme` initialiser's global read with `isDesktop()`. Remove the `invoke` import.

- [ ] **Step 4: Run the store tests**

Run: `npx vitest run src/store/app-store.test.ts src/store/onboarding.test.ts src/App.onboarding.test.ts`
Expected: PASS (unchanged).

- [ ] **Step 5: Commit**

```bash
git add src/platform/settings-sync.ts src/platform/settings-sync.test.ts src/platform/index.ts src/store/app-store.ts
git commit -m "refactor(store): sync settings and progress through SettingsSync"
```

### Task 4: `LocalRuntime` — local AI, speech, search

**Files:**
• Create: `src/platform/local-runtime.ts`
• Modify: `src/lib/local-ai.ts` (thin re-export + `formatBytes`)
• Modify: `src/lib/speech.ts`
• Modify: `src/search/client.ts`
• Modify: `src/components/LocalModelSettings.tsx`
• Modify: `src/platform/index.ts` (add `localRuntime` + types)
• Test: `src/platform/local-runtime.test.ts`

**Interfaces:**
• `interface LocalRuntime`:
  • `readonly desktop: boolean`
  • `localAiStatus(): Promise<LocalAiStatus | null>` — Web → `null`.
  • `localAiCommand(command: "install_local_ai" | "cancel_local_ai_install" | "start_local_ai" | "stop_local_ai" | "remove_local_ai" | "local_ai_status"): Promise<LocalAiStatus | void>` — Desktop pass-through; Web throws `Error("Local model is only available in the desktop app.")`.
  • `localChat(request: LocalChatRequest): Promise<string>` — Desktop only. **Controller ruling (builder check #2):** NO `onChunk` parameter. Today `invoke("local_chat")` resolves to the final full string while the component's `listen("local-chat-chunk")` effect appends increments by `requestId`; adding a callback would double-consume the stream. Streaming stays with the component's `listen` (stage 3 may revisit).
  • `speak(text: string): Promise<void>` / `stopSpeaking(): Promise<void>` — Web: Web Speech API (move the existing `speakWithWebApi` here); Desktop: `invoke("speak_text")` with the Web path as fallback, exactly as today. **Controller ruling (builder check #5):** the module-level `webCancelled` flag moves **with** `speakWithWebApi` into `webLocalRuntime` (each runtime instance owns its flag); `speech.ts`'s `stopSpeaking` only delegates.
  • `searchContent(query: string, limit: number): Promise<SearchHit[]>` — Web: bundled `searchDocuments`; Desktop: `invoke("search_content")` with the bundled fallback, exactly as today.
• `local-ai.ts` keeps exporting `LocalAiState`, `LocalAiStatus`, `LocalAiProgress`, `LocalChatChunk`, `LocalChatRequest`, `formatBytes`, `localAiAvailable` (now `() => localRuntime().desktop`) so `App.tsx` and tests keep compiling.
• `speech.ts` keeps exporting `canUseSpeech`, `normalizeSpeechText`, `textFromLearnRoot`, `splitForSpeech`, `speakLesson`, `stopSpeaking`; the pure text helpers stay untouched (their tests must not change).
• **Controller ruling (builder check #3):** `const MODEL_BYTES = 1_280_835_840;` (and `MODEL_HASH`) **stay in `LocalModelSettings.tsx`** — `src/modules/quantization/quoted.test.ts:~305` asserts that literal appears in this file's source, and Invariant A forbids editing that test. Do not move model metadata into `local-runtime.ts`.

- [ ] **Step 1: Write the failing test**

```ts
// src/platform/local-runtime.test.ts
import { describe, expect, it, vi } from "vitest";
import { webLocalRuntime, desktopLocalRuntime } from "./local-runtime";

describe("webLocalRuntime", () => {
  it("has no local model and says so", async () => {
    const rt = webLocalRuntime();
    expect(rt.desktop).toBe(false);
    expect(await rt.localAiStatus()).toBeNull();
    await expect(rt.localAiCommand("install_local_ai")).rejects.toThrow(/desktop app/);
  });
  it("searches the bundled index", async () => {
    const hits = await webLocalRuntime().searchContent("attention softmax", 8);
    expect(hits.length).toBeGreaterThan(0);
  });
});

describe("desktopLocalRuntime", () => {
  it("forwards local model commands and search to Rust", async () => {
    const invoke = vi.fn(async (cmd: string) => (cmd === "search_content" ? [{ id: "x" }] : { state: "ready" }));
    const rt = desktopLocalRuntime(invoke as never);
    expect(rt.desktop).toBe(true);
    expect(await rt.localAiStatus()).toEqual({ state: "ready" });
    await rt.localAiCommand("stop_local_ai");
    expect(await rt.searchContent("q", 4)).toEqual([{ id: "x" }]);
    expect(invoke).toHaveBeenCalledWith("local_ai_status");
    expect(invoke).toHaveBeenCalledWith("stop_local_ai");
    expect(invoke).toHaveBeenCalledWith("search_content", { query: "q", limit: 4 });
  });
  it("falls back to the bundled index when the packaged search fails", async () => {
    const invoke = vi.fn(async () => { throw new Error("no index"); });
    const hits = await desktopLocalRuntime(invoke as never).searchContent("attention", 8);
    expect(hits.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails, implement, verify green**

Run: `npx vitest run src/platform/local-runtime.test.ts` → FAIL → implement → PASS (4).

- [ ] **Step 3: Repoint `local-ai.ts`, `speech.ts`, `search/client.ts`, `LocalModelSettings.tsx`**

Each loses its global read and its direct `invoke` of the moved commands. `LocalModelSettings` uses `localRuntime().localAiCommand(...)` and `localRuntime().desktop`; its progress-event listener (`listen`) stays — events are not `invoke`.

- [ ] **Step 4: Run the affected tests**

Run: `npx vitest run src/lib/local-ai.test.ts src/lib/speech.test.ts src/components/SettingsScreen.test.ts`
Expected: PASS (unchanged).

- [ ] **Step 5: Commit**

```bash
git add src/platform/local-runtime.ts src/platform/local-runtime.test.ts src/platform/index.ts src/lib/local-ai.ts src/lib/speech.ts src/search/client.ts src/components/LocalModelSettings.tsx
git commit -m "refactor(platform): route local AI, speech and search through LocalRuntime"
```
After committing, run `npx vitest run src/modules/quantization/quoted.test.ts` and confirm it still passes (it reads `LocalModelSettings.tsx` as text).

### Task 5: `WindowChrome` and the title bar

**Files:**
• Create: `src/platform/window-chrome.ts`
• Modify: `src/components/TitleBar.tsx`
• Modify: `src/platform/index.ts` (add `windowChrome` + types)
• Test: `src/platform/window-chrome.test.ts`

**Interfaces:**
• `interface WindowChrome { readonly desktop: boolean; startDragging(): Promise<void>; toggleMaximize(): Promise<void>; minimize(): Promise<void>; close(): Promise<void>; isNativeMacChrome(): boolean }`. **Controller ruling (builder check #4):** `desktop` is needed because `TitleBar` renders window controls when `desktop && !isMac`, which `isNativeMacChrome()` alone cannot express.
• `webWindowChrome()` — inert; `desktop` → `false`; `isNativeMacChrome` → `false`.
• `desktopWindowChrome(getWindow, userAgent, platform)` — `isNativeMacChrome` = `/Mac|iPhone|iPad/.test(platform || userAgent)`. The real `getCurrentWindow` is imported inside `window-chrome.ts` only.
• `windowChrome()` getter.

- [ ] **Step 1: Write the failing test**

```ts
// src/platform/window-chrome.test.ts
import { describe, expect, it, vi } from "vitest";
import { webWindowChrome, desktopWindowChrome } from "./window-chrome";

const inert = () => ({ startDragging: async () => {}, toggleMaximize: async () => {}, minimize: async () => {}, close: async () => {} });

describe("windowChrome", () => {
  it("web implementation is inert", async () => {
    await expect(webWindowChrome().startDragging()).resolves.toBeUndefined();
    expect(webWindowChrome().desktop).toBe(false);
    expect(webWindowChrome().isNativeMacChrome()).toBe(false);
  });
  it("desktop chrome reports native mac chrome on a Mac user agent", () => {
    expect(desktopWindowChrome(inert, "Mozilla/5.0 (Macintosh)", "MacIntel").desktop).toBe(true);
    expect(desktopWindowChrome(inert, "Mozilla/5.0 (Macintosh)", "MacIntel").isNativeMacChrome()).toBe(true);
    expect(desktopWindowChrome(inert, "Mozilla/5.0 (Windows NT 10.0)", "Win32").isNativeMacChrome()).toBe(false);
  });
  it("desktop chrome forwards window actions", async () => {
    const win = { startDragging: vi.fn(async () => {}), toggleMaximize: vi.fn(async () => {}), minimize: vi.fn(async () => {}), close: vi.fn(async () => {}) };
    const chrome = desktopWindowChrome(() => win, "", "Win32");
    await chrome.startDragging();
    await chrome.toggleMaximize();
    expect(win.startDragging).toHaveBeenCalledOnce();
    expect(win.toggleMaximize).toHaveBeenCalledOnce();
  });
});
```

- [ ] **Step 2: Run test to verify it fails, implement, verify green**

Run: `npx vitest run src/platform/window-chrome.test.ts` → FAIL → implement → PASS (3).

- [ ] **Step 3: Repoint `TitleBar.tsx`**

Replace `withWindow` and both `isTauri`/`isMac` reads with `windowChrome()`; `data-mac-overlay` becomes `windowChrome().isNativeMacChrome() || undefined`; the window-controls condition becomes `chrome.desktop && !chrome.isNativeMacChrome()`. Every other line stays.

- [ ] **Step 4: Typecheck and the onboarding test**

Run: `npm run typecheck && npx vitest run src/App.onboarding.test.ts`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add src/platform/window-chrome.ts src/platform/window-chrome.test.ts src/platform/index.ts src/components/TitleBar.tsx
git commit -m "refactor(titlebar): window actions through WindowChrome"
```

### Task 6: `ModuleWorkspace` and `App` cleanup + Web threat-model notice

**Files:**
• Modify: `src/components/ModuleWorkspace.tsx`
• Modify: `src/App.tsx`
• Modify: `src/components/CloudProviderSettings.tsx` (notice only)
• Modify: `src/components/LocalModelSettings.tsx` (notice only)
• Test: `src/components/CloudProviderSettings.test.tsx` (add a case)

**Interfaces:**
• Produces the Web notice copy, pinned verbatim: `"Keys are stored in this browser's local storage. Any script running in this browser can read them. The desktop app keeps keys in your system keychain."` shown when `!isDesktop()`. The local-model panel on Web shows `"The local model is only available in the desktop app."` and no install button.

- [ ] **Step 1: Write the failing test**

```tsx
it("tells web users where their key is stored", async () => {
  render(<CloudProviderSettings />);
  expect(screen.getByText(/Any script running in this browser can read them/)).toBeTruthy();
});
```

- [ ] **Step 2: Run to verify it fails, add the notice, verify green**

Run: `npx vitest run src/components/CloudProviderSettings.test.tsx` → FAIL → add notice → PASS.

- [ ] **Step 3: Repoint `ModuleWorkspace` and `App`**

`ModuleWorkspace.tsx`: `const desktop = Boolean(window.__TAURI_INTERNALS__)` → `localRuntime().desktop`; `invoke<string>("local_chat", { request })` becomes `localRuntime().localChat(request)` — same `Promise<string>` that `finishReply` consumes, **no callback** (streaming continues through the unchanged `listen("local-chat-chunk")` effect). The `cloud_chat` `invoke`, the `upsert_chat_session`/`append_chat_message` `invoke` calls, and the `listen` effect stay, each guarded by `localRuntime().desktop` where they already are, and the file carries a `// stage 3: chat repository / transport` comment next to each remaining `invoke`. `App.tsx`: `localAiAvailable()` already delegates after Task 4; confirm no global read remains.

- [ ] **Step 4: Full typecheck + workspace tests**

Run: `npm run typecheck && npx vitest run src/components/LearnPanel.test.ts src/components/Checkpoint.test.ts`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add src/components/ModuleWorkspace.tsx src/App.tsx src/components/CloudProviderSettings.tsx src/components/LocalModelSettings.tsx src/components/CloudProviderSettings.test.tsx
git commit -m "refactor(workspace): platform gates through adapters; web key-storage notice"
```

### Task 7: Invariant tests — one global reader, one `invoke` import site

**Files:**
• Modify: `src/platform/index.ts` (confirm all four getters + types are exported; created in Task 1, extended in 3–5)
• Test: `src/platform/invariants.test.ts`

**Interfaces:**
• Produces: the two grep invariants. `index.ts` must already export `isDesktop`, `secretStore`, `settingsSync`, `localRuntime`, `windowChrome` and the interfaces.

- [ ] **Step 1: Write the invariant tests**

```ts
// src/platform/invariants.test.ts — ESM: no __dirname, resolve from import.meta.url (as the stage-1 adapter test does).
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const globalAllowed = new Set([path.join(src, "platform", "detect.ts"), path.join(src, "vite-env.d.ts")]);
// Stage-3 debt: ModuleWorkspace still imports invoke for cloud_chat and chat persistence.
const invokeAllowed = new Set([path.join(src, "components", "ModuleWorkspace.tsx")]);

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return tsFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("platform boundary", () => {
  it("only detect.ts reads the Tauri global", () => {
    const offenders = tsFiles(src).filter((f) => !globalAllowed.has(f) && readFileSync(f, "utf8").includes("__TAURI_INTERNALS__"));
    expect(offenders).toEqual([]);
  });
  it("invoke is imported only under src/platform (ModuleWorkspace is marked stage-3 debt)", () => {
    const files = tsFiles(src);
    const offenders = files.filter((f) => {
      if (f.startsWith(path.join(src, "platform"))) return false;
      if (invokeAllowed.has(f)) return !/stage 3/.test(readFileSync(f, "utf8"));
      return /from\s+["']@tauri-apps\/api\/core["']/.test(readFileSync(f, "utf8"));
    });
    expect(offenders).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it — fix stragglers until green**

Run: `npx vitest run src/platform/invariants.test.ts`
Expected: initially FAIL listing any file this stage missed; convert each (never widen the test beyond the two documented exceptions). The `ModuleWorkspace` exception requires the in-source `// stage 3` marker — add it in Task 6 if missing.

- [ ] **Step 3: Create `index.ts` and run the whole suite**

Run: `npm run typecheck && npx vitest run`
Expected: typecheck green; Vitest shows only the 10 known baseline failures (timeouts / CPU-float parity), none new.

- [ ] **Step 4: Commit**

```bash
git add src/platform/invariants.test.ts
git commit -m "test(platform): enforce the adapter boundary with grep invariants"
```

---

## Self-Review Notes

• Builder check (2027-01-01) raised 8 items; all ruled and folded in: Web early-return removed in Task 2 (#1); `localChat` has no `onChunk` (#2); `MODEL_BYTES` stays in `LocalModelSettings.tsx` (#3); `WindowChrome.desktop` added (#4); `webCancelled` moves with the Web speech path (#5); `index.ts` created in Task 1 (#6); fake `LocalAiStatus` needs `as never` — noted, no change (#7); `__dirname` → `import.meta.url` (#8).
• Spec coverage: §5.0's four stage-2 interfaces map to Tasks 1, 3, 4, 5; the Web threat-model notice is Task 6; the boundary rule is Task 7. `ChatTransport`, `WebTools`, `CourseRepository` are deferred per the revised §5.0.
• Behaviour preservation is enforced three ways: existing tests run unchanged after every task; Desktop impls are tested against the exact Rust command names and argument shapes; Task 7's grep invariants make the boundary permanent.
• The one sanctioned exception (`ModuleWorkspace.tsx` keeping three stage-3 `invoke` calls) is both allow-listed in the test and required to carry an in-source `// stage 3` marker, so the debt is visible rather than silent.
• Task 2's test pins copy via regex the implementer must align to the component's real strings — stated in the task.
