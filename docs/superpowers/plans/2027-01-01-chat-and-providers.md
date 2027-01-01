# Stage 3+4: Chat UI, Transport, and Multi-Provider — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the per-lab guide popover with a real chat product — a global right-side panel with threads, streaming, stop/retry/edit/branch, tool-call cards, and source citations — backed by a `ChatTransport` that talks to any of 12 preset providers (Web: AI SDK direct; Desktop: Rust proxy), with model auto-discovery, capability probing, and a typed error taxonomy. All existing desktop chat behaviour is preserved.

**Architecture:** `useExternalStoreRuntime` (assistant-ui 0.16.1) owns the thread UI; the host owns `ChatMessage[]` and persists them through a new `ChatRepository` adapter (Web: IndexedDB via `idb`; Desktop: SQLite via Rust commands). `onNew` calls `ChatTransport.stream()`, which on Web runs AI SDK v7 `streamText` in-browser and on Desktop proxies to the existing `cloud_chat`/`local_chat` Rust commands (unchanged shapes). Provider configuration, model discovery, and capability probing live in TS (`src/chat/providers/`) on both platforms; Desktop only forwards HTTP. Tool calls (`web_search` etc.) are NOT in this plan — stage 5.

**Tech Stack:** `@assistant-ui/react@0.16.1`, `@assistant-ui/core@0.3.48`, `ai@7.1.23`, `@ai-sdk/openai-compatible@3`, `@ai-sdk/openai@4`, `@ai-sdk/anthropic@4`, `@ai-sdk/google@4`, `zod@4`, `idb` (Web IndexedDB wrapper), existing Zustand + Rust.

**Spec:** `docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md` §5.0, §5.1, §5.5, §6.1, §6.2, §8 stages 3–4.

## Global Constraints

• **Desktop chat behaviour preserved.** The Rust commands `cloud_chat`, `local_chat`, `upsert_chat_session`, `append_chat_message`, `list_chat_messages`, `delete_chat_session`, `set_provider_secret`, `has_provider_secret`, `delete_provider_secret`, `upsert_provider_config`, `get_provider_config`, `list_provider_configs`, `test_provider_connection` keep their names and argument shapes. `src-tauri/` is modified ONLY by Task 3 (a migration adding nullable columns) — never a command signature.
• **The `local-chat-chunk` event keeps its payload** `{ requestId, content, done }`; the Desktop transport subscribes to it exactly as `ModuleWorkspace` does today.
• **Web is primary**: every feature must work in a plain browser with no Tauri. Desktop-only features (local model, keychain) degrade gracefully.
• **API key never enters the WebView on Desktop**; on Web it lives in `localStorage` (Task 1 of stage 2's `SecretStore`) with the threat-model notice already shipped.
• **Verified library facts** (do not design against anything else): `useExternalStoreRuntime<T>(adapter: ExternalStoreAdapter<T>)` with `onNew` the only required callback; `ThreadMessageLike { role, content, id?, createdAt?, status?, attachments?, metadata? }`; `streamText` options include `messages, tools, toolChoice, stopWhen, abortSignal, onEnd, onFinish, onError, runtimeContext` (NOT `experimental_context`); `tool({ inputSchema, description, execute })`; `Output.object({ schema })`; `createProviderRegistry`; `isStepCount`. `useChatRuntime` exists only in `@assistant-ui/react-ai-sdk` and assumes an HTTP transport — NOT used here.
• Invariant A: no file under `src/modules/` changes. Stage 2's platform boundary tests (`src/platform/invariants.test.ts`) keep passing — new platform-specific code goes under `src/platform/`, new `invoke` imports only there.
• TypeScript strict; `npm run typecheck` green at every commit; Vitest includes `src/**/*.test.ts(x)`.

## Review Focus

1. **A Desktop user with 3 existing `guide-<moduleId>` sessions opens the new panel** — expected: they appear in the thread list with their titles, messages readable. Pinned in Task 3 (`migrates legacy guide sessions into threads`).
2. **A Web user sends a message, then closes the tab mid-stream and reopens** — expected: the partially streamed assistant message is persisted as-is and shown; no duplicate user message. Pinned in Task 6 (`persists a partial assistant reply`).
3. **A user configures an OpenAI-compatible endpoint that returns 401** — expected: a typed `AuthError` with the provider's message, redacted, shown as a readable toast — not a raw stack. Pinned in Task 9 (`classifies 401 as auth and redacts the key`).
4. **A user picks a provider whose `/models` endpoint is missing** — expected: the model picker falls back to a manual ID field; connection test still works. Pinned in Task 8 (`falls back to manual entry when listing fails`).
5. **Streaming stop** — expected: `onCancel` aborts the in-flight `streamText` (`abortSignal`), the partial text stays, and the thread is marked idle. Pinned in Task 6 (`stop keeps the partial reply and marks idle`).

---

## File Structure

**Part A — Data model and repository (Tasks 1, 3, 2 — in that order; see ruling below)**
• `src/chat/types.ts` — `ChatMessage`, `ChatPart` (text | reasoning | tool-call | tool-result | source | file), `ChatThread`, `ChatRole`, `ProviderId`, `ProviderConfig`, `ModelInfo`, `ChatError`.
• `src/chat/errors.ts` — `ChatError` class + `classifyHttpError(status, body, provider)` → `auth | rate-limit | quota | model-not-found | context-length | network | server | unknown`.
• `src/platform/chat-repository.ts` — `ChatRepository` interface; `webChatRepository(db)` (IndexedDB via `idb`); `desktopChatRepository(invoke)` (existing Rust commands); `chatRepository()` getter.
• `src/platform/index.ts` — add `chatRepository` + types.
• `src-tauri/migrations/002_chat_parts.sql` — nullable `parts_json`, `model`, `provider` on `chat_messages`/`chat_sessions`; `src-tauri/src/lib.rs` reads them with `Option<String>` and the existing commands accept optional fields.

**Part B — Providers and model discovery (Tasks 4–5, 8–9)**
• `src/chat/providers/presets.ts` — 12 presets: `{ id, name, protocol: "openai" | "anthropic" | "google" | "openai-compatible", baseUrl, modelsPath, needsKey, headers?, staticModels[] }`.
• `src/chat/providers/discover.ts` — `listModels(config, fetch)`: GET `modelsPath`, normalise to `ModelInfo[]`; Anthropic pagination; Google `models/` prefix; OpenRouter pricing fields.
• `src/chat/providers/capabilities.ts` — `probeCapabilities(config, model, fetch)`: minimal `tools` request and `json_schema` request → `{ tools: boolean; toolChoice: boolean; structuredOutput: "strict" | "schema" | "json-object" | "none" }`; cached in provider config.
• `src/chat/providers/registry.ts` — `buildModel(config)`: maps a preset to an AI SDK provider instance (`createOpenAICompatible`, `createOpenAI`, `createAnthropic`, `createGoogleGenerativeAI`) with `baseURL`/`headers`/`apiKey` from `SecretStore`.

**Part C — Transport (Tasks 6–7)**
• `src/platform/chat-transport.ts` — `ChatTransport` interface `{ stream(request, callbacks): Promise<ChatStreamHandle> }`; `webChatTransport()` (AI SDK `streamText` in-browser); `desktopChatTransport(invoke, listen)` (proxies `cloud_chat`/`local_chat` + `local-chat-chunk`); `chatTransport()` getter.
• `src/chat/runtime/use-chat-runtime.ts` — `useChatRuntime(thread, repository, transport)` wiring `useExternalStoreRuntime` with `onNew/onCancel/onReload/onEdit`, streaming parts into local state and persisting on `onEnd`.

**Part D — UI (Tasks 10–13)**
• `src/chat/ui/ChatPanel.tsx` — the global right-side panel shell (replaces `GuidePanel` in `ModuleWorkspace`).
• `src/chat/ui/ThreadList.tsx`, `ThreadView.tsx`, `Composer.tsx`, `MessageParts.tsx`, `ToolCallCard.tsx`, `SourceCard.tsx`, `ModelPicker.tsx` — assistant-ui primitives with the app's CSS variables.
• `src/chat/ui/styles.css` — scoped under `.chat-*`, reuses `styles.css` tokens.
• `src/store/chat-store.ts` — Zustand slice: `threads`, `activeThreadId`, `scopedModuleId`, `providerConfigs`, `slotModels` (chat/generate/review), actions.
• Modified: `src/App.tsx` (mount `ChatPanel` globally), `src/components/ModuleWorkspace.tsx` (remove `GuidePanel`; keep "Ask the guide" button → opens global panel scoped to the lab), `src/components/SettingsScreen.tsx` (new "AI connection" tab), `src/components/Sidebar.tsx` (chat toggle).

---

## Part A — Data model and repository

> **Controller ruling (builder check #1): Task 3 (Rust migration) runs BEFORE Task 2 (repository).** Today `append_chat_message` is a bare `INSERT`; a repository whose `updateMessage` re-appends with the same id would throw `UNIQUE constraint failed` on real Desktop between the two commits while its fake-`invoke` test stays green. Task 3 has no dependency on Task 2. Execute in the order 1 → 3 → 2; the task numbers below are kept for cross-reference.

### Task 1: Chat types and error taxonomy

**Files:**
• Create: `src/chat/types.ts`, `src/chat/errors.ts`
• Test: `src/chat/errors.test.ts`

**Interfaces:**
• `ChatPart = { type: "text"; text: string } | { type: "reasoning"; text: string } | { type: "tool-call"; toolCallId: string; toolName: string; args: unknown } | { type: "tool-result"; toolCallId: string; result: unknown; isError?: boolean } | { type: "source"; url: string; title?: string } | { type: "file"; name: string; mime: string; size: number }`.
• `ChatMessage = { id: string; threadId: string; role: "user" | "assistant" | "system"; parts: ChatPart[]; createdAt: string; model?: string; provider?: string; parentId?: string | null; status?: "streaming" | "complete" | "error" }`. **Controller ruling (builder check #5):** `threadId` is part of the record — the Web store indexes messages by it and the Desktop row carries `session_id`; `appendMessage(threadId, message)` writes it.
• `ChatThread = { id: string; title: string; moduleId: string | null; createdAt: string; updatedAt: string; backend: string; parentSessionId?: string | null; branchPointMessageId?: string | null }` (`backend` kept for legacy compatibility: `built-in | local | openai | anthropic | google | compatible | <provider>-error`). **Controller ruling (builder check #2):** the two branch fields implement spec §11 (edit → copy into a new thread recording its parent and fork point); `BranchPickerPrimitive` needs them to group siblings.
• `class ChatError extends Error { readonly kind: ChatErrorKind; readonly status?: number; readonly provider?: string }` with `ChatErrorKind = "auth" | "rate-limit" | "quota" | "model-not-found" | "context-length" | "network" | "server" | "unknown"`.
• `classifyHttpError(status: number, body: string, provider: string): ChatError` — 401/403 → auth; 429 → rate-limit (body contains `quota`/`billing`/`insufficient` → quota); 404 with body matching `/model/i` → model-not-found; 400/413 with body matching `/context|token|length/i` → context-length; 5xx → server; else unknown. Body text is included in `message` but passed through `redactSecret` (import from `@app/lib/cloud-providers`).
• `classifyTransportError(error: unknown): ChatError` — `TypeError: fetch failed` / `NetworkError` → network; `AbortError` → rethrow as-is (caller handles cancel).

- [ ] **Step 1: Write the failing test**

```ts
// src/chat/errors.test.ts
import { describe, expect, it } from "vitest";
import { ChatError, classifyHttpError, classifyTransportError } from "./errors";

describe("classifyHttpError", () => {
  it("classifies 401 as auth and redacts the key in the body", () => {
    const error = classifyHttpError(401, 'Incorrect API key provided: sk-live-123', "openai");
    expect(error.kind).toBe("auth");
    expect(error.message).not.toContain("sk-live-123");
    expect(error.status).toBe(401);
  });
  it("distinguishes quota from plain rate limiting on 429", () => {
    expect(classifyHttpError(429, "You exceeded your current quota", "google").kind).toBe("quota");
    expect(classifyHttpError(429, "Rate limit reached", "openai").kind).toBe("rate-limit");
  });
  it("recognises model-not-found and context-length", () => {
    expect(classifyHttpError(404, "The model gpt-x does not exist", "openai").kind).toBe("model-not-found");
    expect(classifyHttpError(400, "context_length_exceeded", "anthropic").kind).toBe("context-length");
  });
  it("maps 5xx to server and everything else to unknown", () => {
    expect(classifyHttpError(503, "", "openai").kind).toBe("server");
    expect(classifyHttpError(418, "", "openai").kind).toBe("unknown");
  });
});

describe("classifyTransportError", () => {
  it("maps fetch failures to network", () => {
    expect(classifyTransportError(new TypeError("fetch failed")).kind).toBe("network");
  });
  it("rethrows AbortError so the caller can treat it as a cancel", () => {
    const abort = new DOMException("Aborted", "AbortError");
    expect(() => classifyTransportError(abort)).toThrow(abort);
  });
  it("wraps unknown errors", () => {
    expect(classifyTransportError("boom").kind).toBe("unknown");
  });
});
```

- [ ] **Step 2: Run to verify it fails, implement, verify green**

Run: `npx vitest run src/chat/errors.test.ts` → FAIL → implement → PASS (8).

- [ ] **Step 3: Commit**

```bash
git add src/chat/types.ts src/chat/errors.ts src/chat/errors.test.ts
git commit -m "feat(chat): message/thread types and typed error taxonomy"
```

### Task 2: `ChatRepository` — Web (IndexedDB) and Desktop (SQLite)

**Files:**
• Create: `src/platform/chat-repository.ts`
• Modify: `src/platform/index.ts`
• Test: `src/platform/chat-repository.test.ts`
• Dependencies: `npm install idb`

**Interfaces:**
• `interface ChatRepository { listThreads(): Promise<ChatThread[]>; createThread(input: { title; moduleId: string | null; backend }): Promise<ChatThread>; renameThread(id, title): Promise<void>; deleteThread(id): Promise<void>; touchThread(id): Promise<void>; listMessages(threadId): Promise<ChatMessage[]>; appendMessage(threadId, message: ChatMessage): Promise<void>; updateMessage(message: ChatMessage): Promise<void> }`.
• `webChatRepository(dbName = "discover-ai")` — `idb` DB with stores `threads` (key `id`, index `updatedAt`) and `messages` (key `id`, index `byThread` on `threadId`). `updateMessage` is a `put`; `deleteThread` removes the thread and its messages in one transaction.
• `desktopChatRepository(invoke)` — maps to the EXISTING Rust commands: `list_chat_messages(sessionId)`, `upsert_chat_session({ session })`, `append_chat_message({ message })`, `delete_chat_session(id)`. There is no `list_chat_sessions` Rust command today — **Task 3 adds it**; until then `listThreads()` throws `ChatError("unknown", "not supported")`. `updateMessage` is emulated as append-with-same-id (the Rust `append_chat_message` uses `INSERT`, which would collide) — **so Task 3 also changes `append_chat_message` to `INSERT … ON CONFLICT(id) DO UPDATE`**, keeping the command name and args.
• `chatRepository()` getter.

- [ ] **Step 1: Write the failing test**

```ts
// src/platform/chat-repository.test.ts
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { fakeIndexedDB } from "fake-indexeddb"; // npm i -D fake-indexeddb
import { webChatRepository, desktopChatRepository } from "./chat-repository";
import type { ChatMessage } from "@app/chat/types";

const msg = (id: string, text: string, role: "user" | "assistant" = "user"): ChatMessage => ({ id, role, parts: [{ type: "text", text }], createdAt: new Date().toISOString() });

describe("webChatRepository", () => {
  afterEach(async () => { const req = fakeIndexedDB.open("discover-ai"); req.onupgradeneeded = () => req.result.close(); });
  it("round-trips a thread and its messages", async () => {
    const repo = webChatRepository("discover-ai-test");
    const thread = await repo.createThread({ title: "T", moduleId: "attention", backend: "openai" });
    await repo.appendMessage(thread.id, msg("u1", "hi"));
    await repo.appendMessage(thread.id, msg("a1", "hello", "assistant"));
    expect((await repo.listMessages(thread.id)).map((m) => m.id)).toEqual(["u1", "a1"]);
    await repo.updateMessage({ ...msg("a1", "hello!", "assistant") });
    expect((await repo.listMessages(thread.id))[1].parts[0]).toEqual({ type: "text", text: "hello!" });
  });
  it("deletes a thread with its messages", async () => {
    const repo = webChatRepository("discover-ai-test");
    const t = await repo.createThread({ title: "T", moduleId: null, backend: "local" });
    await repo.appendMessage(t.id, msg("u1", "x"));
    await repo.deleteThread(t.id);
    expect(await repo.listThreads()).toEqual([]);
    expect(await repo.listMessages(t.id)).toEqual([]);
  });
  it("lists threads newest-first", async () => {
    const repo = webChatRepository("discover-ai-test");
    const a = await repo.createThread({ title: "a", moduleId: null, backend: "local" });
    await new Promise((r) => setTimeout(r, 5));
    const b = await repo.createThread({ title: "b", moduleId: null, backend: "local" });
    expect((await repo.listThreads()).map((t) => t.id)).toEqual([b.id, a.id]);
  });
});

describe("desktopChatRepository", () => {
  it("maps to the existing Rust commands with camelCase args", async () => {
    const calls: unknown[] = [];
    const invoke = async (cmd: string, args?: unknown) => { calls.push([cmd, args]); return cmd === "list_chat_messages" ? [] : undefined; };
    const repo = desktopChatRepository(invoke as never);
    await repo.createThread({ title: "T", moduleId: "attention", backend: "openai" });
    await repo.appendMessage("s1", msg("u1", "hi"));
    await repo.deleteThread("s1");
    expect(calls).toEqual([
      ["upsert_chat_session", { session: { id: expect.any(String), moduleId: "attention", backend: "openai", title: "T" } }],
      ["append_chat_message", { message: { id: "u1", sessionId: "s1", role: "user", content: "hi", partsJson: expect.any(String) } }],
      ["delete_chat_session", { id: "s1" }],
    ]);
  });
});
```

- [ ] **Step 2: Install deps, run RED, implement, GREEN**

Run: `npm install idb && npm install -D fake-indexeddb` then `npx vitest run src/platform/chat-repository.test.ts` → FAIL → implement → PASS (4).

- [ ] **Step 3: Commit**

```bash
git add src/platform/chat-repository.ts src/platform/chat-repository.test.ts src/platform/index.ts package.json package-lock.json
git commit -m "feat(platform): ChatRepository with IndexedDB and SQLite backends"
```

### Task 3: Rust migration — parts, model, provider, and the missing list command

**Files:**
• Create: `src-tauri/migrations/002_chat_parts.sql`
• Modify: `src-tauri/src/lib.rs` (migration runner + column reads + `list_chat_sessions` + `append_chat_message` upsert)
• Test: `cargo test` in `src-tauri` (the existing `migration_creates_every_domain_table` + a new test)

**Interfaces:**
• `002_chat_parts.sql`: `ALTER TABLE chat_messages ADD COLUMN parts_json TEXT; ADD COLUMN model TEXT; ADD COLUMN provider TEXT;` and `ALTER TABLE chat_sessions ADD COLUMN model TEXT; ADD COLUMN provider TEXT; ADD COLUMN parent_session_id TEXT; ADD COLUMN branch_point_message_id TEXT;` — each `ALTER` guarded by a `pragma_table_info` check in the runner (SQLite has no `IF NOT EXISTS` for columns).
• `lib.rs`: `initialize_database` runs `001` then `002` idempotently (the runner reads `pragma_table_info('chat_messages')` / `('chat_sessions')` and applies only missing columns; a test calls `initialize_database` twice on the same in-memory connection). `ChatMessageRecord` gains `parts_json: Option<String>, model: Option<String>, provider: Option<String>` (serde default). `ChatSessionRecord` gains `model: Option<String>, provider: Option<String>, parent_session_id: Option<String>, branch_point_message_id: Option<String>`. `append_chat_message` becomes `INSERT … ON CONFLICT(id) DO UPDATE SET role, content, parts_json, model, provider` (the surrounding transaction that bumps `chat_sessions.updated_at` is unchanged). New command `list_chat_sessions(module_id: Option<String>) -> Vec<ChatSessionRecord>` ordered by `updated_at DESC`. `list_chat_messages` selects the new columns.
• A test asserts: migration adds the columns; `append_chat_message` twice with the same id updates instead of failing; `list_chat_sessions` returns newest-first and filters by `module_id` when given.

- [ ] **Step 1: Write the failing Rust tests** (in `lib.rs`'s `mod tests`)
- [ ] **Step 2: `cargo test` → FAIL → implement → GREEN**
- [ ] **Step 3: Commit**

```bash
git add src-tauri/migrations/002_chat_parts.sql src-tauri/src/lib.rs
git commit -m "feat(tauri): chat parts/model/provider columns and list_chat_sessions"
```

**Note:** this machine lacks the MSVC linker; if `cargo test` cannot link, record it, keep the Rust change minimal and reviewed by reading, and mark the test as "not run here" in the report. Do not skip writing it.

---

## Part B — Providers and model discovery

### Task 4: Provider presets (12) and the model registry

**Files:**
• Create: `src/chat/providers/presets.ts`, `src/chat/providers/registry.ts`
• Test: `src/chat/providers/presets.test.ts`, `src/chat/providers/registry.test.ts`
• Dependencies: `npm install ai @ai-sdk/openai @ai-sdk/openai-compatible @ai-sdk/anthropic @ai-sdk/google zod`

**Interfaces:**
• `ProviderPreset = { id: ProviderId; name: string; protocol: "openai" | "anthropic" | "google" | "openai-compatible"; baseUrl: string; modelsPath: string; needsKey: boolean; extraHeaders?: Record<string,string>; staticModels: string[]; notes?: string }`.
• `providerPresets: ProviderPreset[]` — exactly 12: `openai`, `anthropic`, `google`, `openrouter`, `deepseek`, `groq`, `together`, `mistral`, `xai`, `ollama` (`http://localhost:11434/v1`, `needsKey: false`), `lmstudio` (`http://localhost:1234/v1`, `needsKey: false`), `compatible` (empty baseUrl, user fills). Keep the existing curated model IDs from `src/lib/cloud-providers.ts` as `staticModels` for openai/anthropic/google so nothing regresses.
• `buildModel(config: ProviderConfig, secret: string | null)` → an AI SDK `LanguageModelV2` via `createOpenAI({ apiKey, baseURL })`, `createAnthropic`, `createGoogleGenerativeAI`, or `createOpenAICompatible({ baseURL, apiKey, headers })`; `model` id from `config.model`.
• `ProviderConfig = { id: ProviderId; baseUrl: string; model: string; enabled: boolean; capabilities?: ModelCapabilities; extraHeaders?: Record<string,string> }` stored in the existing `provider_config` table (Desktop) / `localStorage` key `provider-config:<id>` (Web) — a new `providerConfigStore()` helper in `src/platform/` (Task 5).

- [ ] **Step 1: Write failing tests** — presets: 12 entries, unique ids, `ollama`/`lmstudio` have `needsKey: false`; registry: `buildModel` for `openai` with key `k` and base `https://api.openai.com/v1` produces a model whose `modelId` matches and whose `provider` string starts with `openai.` (assert the exact suffix against the installed `@ai-sdk/openai` at implementation time — the builder check could not verify `openai.chat` offline); `compatible` with custom base uses it.
- [ ] **Step 2: Install, RED, implement, GREEN**
- [ ] **Step 3: Commit** `feat(chat): provider presets and AI SDK model registry`

### Task 5: Provider config store (Web + Desktop) and three slots

**Files:**
• Create: `src/platform/provider-config.ts`
• Modify: `src/platform/index.ts`
• Test: `src/platform/provider-config.test.ts`

**Interfaces:**
• `interface ProviderConfigStore { get(id): Promise<ProviderConfig | null>; list(): Promise<ProviderConfig[]>; upsert(config): Promise<void> }`.
• Web: `localStorage` key `provider-config:<id>`; Desktop: existing `get_provider_config` / `list_provider_configs` / `upsert_provider_config` (the Rust `ProviderConfigRecord` has `provider, base_url, model, enabled` — `capabilities`/`extraHeaders` are serialised into a new optional `extra_json` column? **No Rust change in this task**: store `capabilities`/`extraHeaders` in the Web store on BOTH platforms for now (key `provider-extra:<id>`) and note the follow-up. Ruling recorded in the ledger.)
• `slotModels()` / `setSlotModel(slot, providerId, modelId)` for `slot: "chat" | "generate" | "review"` — Web: `localStorage`; Desktop: `set_setting`/`get_setting` via `SettingsSync` with keys `slot_model_<slot>`.
• **Migration of existing config**: on first `list()`, if the legacy `settings` keys `provider`/`provider_model`/`provider_base_url` exist (Desktop) or zustand persisted them (Web), write them into the `chat` slot and the provider config for that id, then **clear the legacy fields** (`setProvider("none")`, `setProviderModel("")`, `setProviderBaseUrl("")` on the store; `set_setting` with empty values on Desktop) and write the marker `migrated_provider_config_v1` to the provider-config store (not zustand, so it survives a store reset). Clearing is what makes the migration run once; the marker alone would not, because the legacy fields would still be present. Existing `SettingsScreen` tests must keep passing.

- [ ] **Step 1: Tests** — round-trip; three slots independent; migration of legacy `openai`/`gpt-5.6-terra` into the chat slot happens once AND clears the legacy fields (a second `list()` does not migrate again).
- [ ] **Step 2: RED → implement → GREEN**
- [ ] **Step 3: Commit** `feat(platform): provider config store with chat/generate/review slots`

### Task 8: Model discovery (`listModels`)

**Files:**
• Create: `src/chat/providers/discover.ts`
• Test: `src/chat/providers/discover.test.ts`

**Interfaces:**
• `listModels(preset: ProviderPreset, config: ProviderConfig, secret: string | null, fetchFn = fetch): Promise<ModelInfo[]>` where `ModelInfo = { id; displayName; contextWindow?: number; maxOutput?: number; inputModalities?: string[]; supportsTools?: boolean; supportsStructuredOutput?: boolean; supportsReasoning?: boolean; pricing?: { prompt: number; completion: number }; lifecycle?: string }`.
• Normalisation per protocol: OpenAI-compatible `data[].id` (filter embedding/whisper/tts/image/moderation via the existing `keepChatModel`); Anthropic `data[]` + `has_more`/`last_id` pagination + `anthropic-version` header; Google `models[]` with `name` prefix `models/` stripped, `inputTokenLimit`/`outputTokenLimit`; OpenRouter adds `context_length`, `pricing`, `supported_parameters`. Unknown fields are dropped, never invented.
• Throws `ChatError` via `classifyHttpError` on non-2xx; on network failure throws `kind: "network"`. **Fallback is the caller's job** (Task 13's picker shows manual entry when this throws).

- [ ] **Step 1: Tests** with a fake `fetch` returning fixtures for each protocol shape; pagination loop for Anthropic (`has_more: true` then `false`); 401 → auth error.
- [ ] **Step 2: RED → implement → GREEN**
- [ ] **Step 3: Commit** `feat(chat): model discovery across four provider protocols`

### Task 9: Capability probing

**Files:**
• Create: `src/chat/providers/capabilities.ts`
• Test: `src/chat/providers/capabilities.test.ts`

**Interfaces:**
• `probeCapabilities(model: LanguageModelV2, config: ProviderConfig): Promise<ModelCapabilities>` where `ModelCapabilities = { tools: boolean; toolChoice: boolean; structuredOutput: "strict" | "schema" | "json-object" | "none"; checkedAt: string }`. Uses AI SDK `generateText` with a 1-token prompt: (a) `tools: { ping: tool({ inputSchema: z.object({}), execute: () => "pong" }) }` → tools true if it does not throw a 400-class error; (b) `output: Output.object({ schema: z.object({ ok: z.boolean() }) })` → try `providerOptions: { openai: { strictJsonSchema: true } }` first, then without, then `response_format: json_object` via a compatible provider option, else `"none"`. Each probe is wrapped in `withTimeout(8000)`.
• Result cached through `ProviderConfigStore.upsert` (`capabilities` field).

- [ ] **Step 1: Tests** with a fake model whose `doGenerate` throws on `tools` (→ tools false) and accepts a schema (→ `"schema"`); timeout path → all false/`"none"`.
- [ ] **Step 2: RED → implement → GREEN**
- [ ] **Step 3: Commit** `feat(chat): capability probing for tools and structured output`

---

## Part C — Transport and runtime

### Task 6: `ChatTransport` — Web (AI SDK) and Desktop (Rust proxy)

**Files:**
• Create: `src/platform/chat-transport.ts`
• Modify: `src/platform/index.ts`
• Test: `src/platform/chat-transport.test.ts`

**Interfaces:**
• `interface ChatStreamHandle { detach(): void; done: Promise<void> }`. **Controller ruling (builder check #4):** the method is named `detach`, not `cancel`, because on Desktop the Rust `cloud_chat` is a single `async fn` with no abort path — `detach()` stops the frontend from rendering further chunks (late `local-chat-chunk` events with that `requestId` are dropped) while the backend request runs to completion and is billed. The JSDoc on the Web implementation says it aborts for real (`abortSignal`); on Desktop it says "rendering only". Real Desktop cancellation (a `cancel_chat` command + `tokio::select!`) is a stage-5 follow-up, recorded in the ledger.
• `interface ChatTransport { stream(request: ChatRequest, callbacks: { onPart(part: ChatPart): void; onEnd(final: ChatMessage): void; onError(error: ChatError): void }): ChatStreamHandle }`.
• `ChatRequest = { threadId; messages: ChatMessage[]; moduleId: string | null; context?: { moduleTitle; mode; objectives; currentStep; stateJson }; model: LanguageModelV2; providerId; modelId; abortSignal?: AbortSignal }` — note: the transport receives an already-built `LanguageModelV2` so it never touches secrets.
• **Web**: `streamText({ model, messages: toModelMessages(request.messages), system: request.context ? contextSystemPrompt(request.context) : undefined, abortSignal, onChunk, onError, onEnd })` with `fullStream` iteration pushing `text-delta` → `{type:"text"}`, `reasoning-delta` → `{type:"reasoning"}`. `onEnd` builds the final `ChatMessage` with `status: "complete"`.
• **Desktop**: builds the EXACT `CloudChatRequest` from the request (`requestId = crypto.randomUUID()` with the stage-1 fallback, `history` = last 8 messages as `{role, content}` text-only, `maxReplyTokens`, `systemPrompt` from the store) and `invoke("cloud_chat", { request })`; subscribes `listen<LocalChatChunk>("local-chat-chunk", …)` filtered by `requestId` to emit text parts; `cancel()` invokes nothing (Rust has no cancel command today — document as stage-5 follow-up) but marks the handle settled so late chunks are dropped.
• `contextSystemPrompt` lives in `src/chat/prompt.ts` and must produce the same template as Rust's `topic_guide_system_prompt` (placeholders `{module_title} {explanation_style} {objectives} {current_step} {state_json}`) so Web and Desktop behave identically. A test pins both against the same fixture.

- [ ] **Step 1: Tests** — Web transport with a fake `LanguageModelV2` (via `MockLanguageModelV2` from `ai/test` if exported, else a hand-written stub) emits text parts then `onEnd` with a complete message; `detach()` mid-stream → `abortSignal` aborted, no `onEnd`, `onError` not called; Desktop transport maps the request to the exact `CloudChatRequest` shape (assert with a fake `invoke` and a fake `listen`); a `local-chat-chunk` with a foreign `requestId` is ignored; after `detach()` a late chunk with the right `requestId` is ignored and the handle settles.
- [ ] **Step 2: RED → implement → GREEN**
- [ ] **Step 3: Commit** `feat(platform): ChatTransport with in-browser streamText and Rust proxy`

### Task 7: `useChatRuntime` — assistant-ui external store

**Files:**
• Create: `src/chat/runtime/use-chat-runtime.ts`, `src/chat/runtime/convert-message.ts`
• Test: `src/chat/runtime/convert-message.test.ts`, `src/chat/runtime/use-chat-runtime.test.tsx`

**Interfaces:**
• `toThreadMessageLike(message: ChatMessage, idx: number): ThreadMessageLike` — maps parts: text → `{ type: "text", text }`; reasoning → `{ type: "reasoning", text }`; tool-call/result → the `tool-call` part shape; source → `{ type: "source-url", url, title }`. `status: "streaming"` → `{ type: "running" }`, `"error"` → `{ type: "incomplete", reason: "error" }`, else `{ type: "complete", reason: "stop" }`.
• `useChatRuntime({ thread, messages, setMessages, transport, repository, context })` returns the `AssistantRuntime` from `useExternalStoreRuntime<ChatMessage>({ messages, setMessages, isRunning, convertMessage: toThreadMessageLike, onNew, onCancel, onReload, onEdit, onDelete })`. `onNew` appends the user message, creates a streaming assistant message, calls `transport.stream(...)`, persists the final via `repository.updateMessage`, and sets `isRunning=false`. `onCancel` calls `handle.detach()` and keeps the partial text with `status: "complete"` (on Desktop this stops rendering, not the backend — see Task 6). `onEdit(message)` creates a NEW thread via `repository.createThread({ title: thread.title, moduleId: thread.moduleId, backend: thread.backend, parentSessionId: thread.id, branchPointMessageId: message.id })`, copies the messages up to and including the edited one (with the edited text replaced) into it, activates it, and re-sends; the old thread is left intact. `repository.createThread`'s input therefore accepts the two branch fields.

- [ ] **Step 1: Tests** — `toThreadMessageLike` for every part type and status; `useChatRuntime` with a fake transport: send → user + streaming assistant appear → `onEnd` → persisted with `status: complete`; cancel → `detach()` called, partial kept, `isRunning` false; edit → new thread created with `parentSessionId === oldThread.id` and `branchPointMessageId === editedMessage.id`, history truncated to the edited message, old thread untouched.
- [ ] **Step 2: RED → implement → GREEN**
- [ ] **Step 3: Commit** `feat(chat): assistant-ui external-store runtime over ChatTransport`

---

## Part D — UI

### Task 10: Chat store and panel shell

**Files:**
• Create: `src/store/chat-store.ts`, `src/chat/ui/ChatPanel.tsx`, `src/chat/ui/styles.css`
• Modify: `src/App.tsx`, `src/components/Sidebar.tsx`, `src/store/app-store.ts` (remove `chatOpen`? — keep it, as the global toggle)
• Test: `src/store/chat-store.test.ts`, `src/chat/ui/ChatPanel.test.tsx`

**Interfaces:**
• `useChatStore` (Zustand, not persisted — persistence goes through `ChatRepository`): `{ threads, activeThreadId, scopedModuleId, isOpen, setScoped(moduleId|null), openThread(id), newThread(), deleteThread(id), renameThread(id, title), loadThreads(), loadMessages(id) }`.
• `ChatPanel` renders a right-side `<aside>` (CSS: fixed width 25rem, overlays under 1050px like the Learn panel) containing `ThreadList` (collapsible) + `ThreadView`. When `scopedModuleId` is set the header shows "About <lab>" and `context` is passed to the runtime.
• `App.tsx` mounts `<ChatPanel />` once; `ModuleWorkspace`'s "Ask the guide" button calls `useChatStore.getState().setScoped(module.id)` + `setChatOpen(true)`. The old `GuidePanel` function, its `persistExchange` helper (the one holding the three `invoke` calls), and `builtInReply` are **deleted** in this task — as an explicit step — together with the `invoke` and `listen` imports they used; `ModuleWorkspace.tsx` is then removed from `src/platform/invariants.test.ts`'s allow-list (the stage-3 debt is paid). `CloudProviderSettings.tsx` STAYS allow-listed (Task 13 keeps its three provider-config `invoke` calls).

- [ ] **Step 1: Tests** — store: `newThread` creates + persists + activates; `loadThreads` hydrates from a fake repository; panel: renders empty state, renders thread list from store, scoped header text.
- [ ] **Step 2: RED → implement → GREEN**; then `npx vitest run src/platform/invariants.test.ts` after removing `ModuleWorkspace` from the allow-list (must still pass — this is the proof the debt is paid).
- [ ] **Step 3: Commit** `feat(chat): global chat panel shell and store; retire GuidePanel`

### Task 11: Thread list, thread view, composer

**Files:**
• Create: `src/chat/ui/ThreadList.tsx`, `src/chat/ui/ThreadView.tsx`, `src/chat/ui/Composer.tsx`
• Test: `src/chat/ui/ThreadList.test.tsx`, `src/chat/ui/Composer.test.tsx`

**Interfaces:**
• `ThreadList` — assistant-ui `ThreadListPrimitive` items bound to `useChatStore.threads`; rename (double-click → input), delete (button with confirm), "New thread", filter by `scopedModuleId` when scoped. Threads whose `parentSessionId` is set are listed under their parent as branches (collapsed by default) so the list does not fill with forked copies; `BranchPickerPrimitive` inside `ThreadView` switches between siblings that share a `branchPointMessageId`.
• `ThreadView` — `ThreadPrimitive.Root` → `Viewport` → `Messages` → `MessagePrimitive.Parts` rendered by `MessageParts` (Task 12); `Empty` shows scoped suggestions ("What should I notice?", "Give me something to try", "Where does this break?" — the existing three) or generic ones.
• `Composer` — `ComposerPrimitive.Root/Input/Send`; Enter sends, Shift+Enter newline; disabled while `isRunning`; a "Stop" button replaces Send while running; model picker slot (Task 13 wires it).

- [ ] **Step 1: Tests** — composer: Enter sends via runtime, Shift+Enter inserts newline, Stop visible while running; thread list: rename persists, delete removes, scoped filter hides other labs' threads.
- [ ] **Step 2: RED → implement → GREEN**
- [ ] **Step 3: Commit** `feat(chat): thread list, thread view and composer`

### Task 12: Message parts — text, reasoning, tool cards, sources

**Files:**
• Create: `src/chat/ui/MessageParts.tsx`, `src/chat/ui/ToolCallCard.tsx`, `src/chat/ui/SourceCard.tsx`
• Test: `src/chat/ui/MessageParts.test.tsx`

**Interfaces:**
• `MessageParts` switches on part type: text → `GuideMarkdown` (reuse from `src/components/GuideMarkdown.tsx`); reasoning → collapsible `<details>` labelled "Reasoning"; tool-call/tool-result → `ToolCallCard` (name, args pretty-printed, result, error state, expand/collapse); source → `SourceCard` (favicon-less; domain + title, opens via `opener` on Desktop / `target=_blank` on Web).
• `ActionBarPrimitive.Copy/Reload/Speak` on assistant messages (Speak uses `localRuntime().speak`).

- [ ] **Step 1: Tests** — renders each part type; tool card expands to show args; reasoning collapsed by default; copy button calls clipboard.
- [ ] **Step 2: RED → implement → GREEN**
- [ ] **Step 3: Commit** `feat(chat): message part renderers with tool and source cards`

### Task 13: Model picker, provider settings tab, and legacy migration UI

**Files:**
• Create: `src/chat/ui/ModelPicker.tsx`
• Modify: `src/components/SettingsScreen.tsx` (new tab `connection` replacing `cloud`+`cloud-model`+`local` tabs' content with a unified "AI connection" page that embeds the existing `LocalModelSettings` for Desktop and a new `ProviderList`), `src/components/CloudProviderSettings.tsx` (becomes `ProviderList`'s per-provider editor — keep its file and tests; it already reads/writes via `SecretStore`).
• Test: `src/chat/ui/ModelPicker.test.tsx`, `src/components/SettingsScreen.test.ts` (update tab list)

**Interfaces:**
• `ModelPicker` — lists enabled providers from `ProviderConfigStore`, each with models from `listModels` (on open, with a spinner) or manual entry when discovery throws; selecting writes the `chat` slot. Shows context window and a "tools ✓/✗" badge from cached capabilities.
• **Controller ruling (builder check #3): keep the `local` tab; merge only `cloud` + `cloud-model` into `connection`.** The local model is Desktop-only and would show Web users a permanently unavailable block inside a "connection" page. Concretely: `SettingsTab` becomes `… | "connection" | "local" | …` (drop `cloud` and `cloud-model`); `asSettingsTab` maps `"cloud" | "cloud-model" → "connection"` (a real mapping, not a filter — today it only filters, and a stale index hit would land on the default tab); `SETTINGS_TABS` in `scripts/lib/search-documents.mjs` is updated to `connection` (one document changes; `local` stays), and Task 13 runs `npm run index:search` so `check:search` stays green. Settings tab `connection`: provider list with add/remove, per-provider editor (`CloudProviderSettings`), "Test connection" (existing), "Discover models" (calls `listModels`), slot pickers for chat/generate/review.

- [ ] **Step 1: Tests** — picker shows discovered models and falls back to manual entry on error; selecting a model writes the chat slot; settings tab renders providers and the three slots.
- [ ] **Step 2: RED → implement → GREEN**; run `src/components/SettingsScreen.test.ts` and `CloudProviderSettings.test.tsx` unchanged where possible; then `npm run index:search && npm run check:search` (both must pass — the index must be regenerated for the renamed tab).
- [ ] **Step 3: Commit** `feat(chat): model picker and unified AI connection settings`

### Task 14: Legacy `guide-*` session migration + end-to-end

**Files:**
• Create: `src/chat/migrate-legacy.ts`
• Test: `src/chat/migrate-legacy.test.ts`

**Interfaces:**
• `migrateLegacyGuideSessions(repository: ChatRepository, modules: { id: string; title: string }[]): Promise<number>` — lists sessions whose id starts with `guide-` (Desktop: via `list_chat_sessions`; Web: none exist, returns 0), converts each into a thread `{ id: same, title: "<lab title> guide", moduleId, backend }` and messages `{ id, role, parts: [{type:"text", text: content}] }` (reading `content` when `parts_json` is null). Idempotent: a thread whose id already has `parts_json` set is skipped. Called once from `chat-store.loadThreads()` on first launch; the count is surfaced as a toast ("Imported N earlier conversations").

- [ ] **Step 1: Tests** — Desktop fixture: two legacy sessions, one already migrated → migrates exactly one; Web → 0; message content becomes a text part.
- [ ] **Step 2: RED → implement → GREEN**
- [ ] **Step 3: Full suite** — `npm run typecheck && npx vitest run` (only the known baseline failures) — and commit `feat(chat): import legacy guide sessions into threads`

---

## Self-Review Notes

• Builder check (stage 3, 2027-01-01) raised 9 items; all ruled and folded in: Task 3 runs before Task 2 (#1); `ChatThread` gains `parentSessionId`/`branchPointMessageId` (#2); `local` tab kept, only `cloud`+`cloud-model` merge into `connection`, with `asSettingsTab` really mapping and `index:search` rerun (#3); Desktop `cancel()` renamed `detach()` with "rendering-only" semantics documented and real cancel recorded as stage-5 (#4); `ChatMessage.threadId` added (#5); legacy config migration clears the old fields (#6); `persistExchange` deletion is an explicit step (#7); double-migration safety rests on the `pragma_table_info` runner + a twice-call test (#8); the `openai.chat` provider-string assertion is marked verify-at-implementation (#9).

• Builder check (stage 2) rulings carried: `localChat` has no callback (Desktop transport subscribes to the event itself); `isDesktop()` is the only global read; `ChatRepository`/`ChatTransport`/`ProviderConfigStore` follow the stage-2 adapter pattern (factory + injected `invoke`, getter under `src/platform/`).
• API research corrected three assumptions that would have broken the plan: `useExternalStoreRuntime` (not `useChat`) is the runtime; `onFinish` still exists in `streamText` v7; `runtimeContext` (not `experimental_context`). All three are pinned in Global Constraints.
• Rust changes are confined to Task 3 and are additive (nullable columns, one new list command, one upsert) — no command signature changes.
• Task 10 pays the `ModuleWorkspace` stage-3 debt and proves it by removing the file from the invariants allow-list; `CloudProviderSettings` remains allow-listed only for `upsert_provider_config`/`test_provider_connection`, which Task 13 keeps on `invoke` (they are provider-config, not chat — the allow-list entry stays with its marker).
• Task 3's `cargo test` may be unrunnable on this machine (no MSVC linker); the task says to write the tests and record "not run here" rather than skip them.
