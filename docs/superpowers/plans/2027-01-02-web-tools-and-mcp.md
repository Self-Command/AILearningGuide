# Stage 5A: Web Tools, Tool Calling, and MCP — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the chat model real tools — web search, page reading, course search, lab navigation, and live lab state — with a tool-approval gate, visible tool-call cards (already rendered by Task 12), and an MCP client on Desktop. Also close the two sandbox findings from Stage 0 (out-of-page stall supervision for Firefox; navigation detection that does not rely on the wrapper's load counter).

**Architecture:** The tool loop runs in TypeScript on BOTH platforms. `ChatRequest` gains an optional `tools` list; the Web transport passes it to `streamText` with `stopWhen: isStepCount(8)`; the Desktop transport cannot pass tools to Rust (the `cloud_chat` command has no tools field and must not change), so the Desktop transport implements the loop itself in TS: it calls Rust for each model turn with a text-protocol tool description, parses a `<tool_call>` block from the reply, executes the tool in TS, appends the `<tool_result>` to the history, and calls Rust again (≤ 8 steps). Tools are pure TS functions in `src/chat/tools/` registered in a single `toolRegistry`; approval is a per-tool flag consulted before execution. MCP (Desktop only) exposes remote tools through the same registry via a Rust `rmcp` proxy. Web search and page reading are TS `fetch` calls (Web direct; Desktop also direct — no secrets leave the WebView that are not already there, and Tavily/Brave keys live in `SecretStore`).

**Tech Stack:** AI SDK v7 (`tool`, `isStepCount`, `jsonSchema` from `zod`), existing `ChatTransport`/runtime/tool cards, `idb`/Rust for search, `rmcp` (Rust, Desktop MCP).

**Spec:** `docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md` §5.1, §5.4 (Firefox findings), §5.6, §6.3, §8 stage 5.

## Global Constraints

• **No Rust command signature changes.** `cloud_chat`/`local_chat` keep their request shapes; the Desktop tool loop is a TS concern. New Rust commands are ADDITIVE only (`mcp_list_tools`, `mcp_call_tool`, `search_course` is NOT needed — the existing `search_content` suffices).
• **Tool execution never blocks the UI thread for long**: each tool has an 8 s timeout; `web_search`/`read_url` abort on `detach()`.
• **Approval gate**: tools flagged `needsApproval` (only `open_module` and any MCP tool until trusted) must not execute until the user confirms via a `ToolApprovalRequest` rendered as a tool-call card button. Non-flagged tools (`web_search`, `read_url`, `search_course`, `get_current_lab_state`) execute immediately.
• **Keys never in the WebView on Desktop**: Tavily/Brave/Exa keys go through `SecretStore` (keychain on Desktop). On Web they live in `localStorage` with the existing notice.
• **Web search is opt-in per message**: the Composer has a "Web" toggle (default off); when off, `web_search`/`read_url` are not registered.
• **Verified library facts**: `streamText` options `tools`, `toolChoice`, `stopWhen`, `onStepFinish`, `abortSignal`; `tool({ inputSchema: zod schema, description, execute })`; `isStepCount(n)`; `UIMessage` tool parts are `tool-call`/`tool-result` (our `ChatPart` already matches). Desktop loop uses a TEXT protocol because Rust `cloud_chat` returns a plain string.
• Invariant A: no file under `src/modules/` changes. Platform boundary: new `invoke`/`@tauri-apps` imports only under `src/platform/`.
• TypeScript strict; `npm run typecheck` green at every commit; Vitest includes `src/**/*.test.ts(x)`.

## Review Focus

1. **A model emits a `web_search` tool call, the user has Web toggle OFF** — expected: the tool is not registered, so the model never sees it; if a stale tool call somehow arrives it is rejected with a visible "tool not available" result. Pinned in Task 3 (`does not register web tools when the toggle is off`).
2. **`web_search` takes > 8 s** — expected: the tool result is `{ isError: true, text: "Timed out" }`, the loop continues, the thread settles. Pinned in Task 2 (`times out and reports an error result`).
3. **Desktop: the model's reply contains no `<tool_call>` but the loop expected one** — expected: treated as a final answer, loop ends, no infinite re-prompt. Pinned in Task 5 (`ends the loop when the reply has no tool call`).
4. **An MCP tool with the same name as a built-in** — expected: the built-in wins and the MCP tool is registered under a `mcp_<server>_<tool>` name. Pinned in Task 7 (`namespaces mcp tools to avoid shadowing built-ins`).
5. **Firefox: courseware hangs while the host page is alive** — expected: a `SharedWorker`-based supervisor detects the heartbeat gap even if the main thread is busy, and asks the host to rebuild the frame. Pinned in Task 9 (`detects a stall from the worker side`).

---

## File Structure

• `src/chat/tools/types.ts` — `ToolDefinition`, `ToolContext`, `ToolResult`, `ApprovalGate`.
• `src/chat/tools/registry.ts` — `toolRegistry: Map<string, ToolDefinition>`, `registerTool`, `toolsFor(request, options)`.
• `src/chat/tools/web-search.ts` — Tavily default; Brave/Exa/SearXNG via settings; key from `SecretStore`.
• `src/chat/tools/read-url.ts` — Jina Reader (`r.jina.ai`) default; direct `fetch` + `dom-smoothie`-style extraction fallback is a follow-up.
• `src/chat/tools/course.ts` — `search_course` (existing `querySearchIndex`), `open_module`, `get_current_lab_state`.
• `src/chat/tools/mcp.ts` — Desktop: `mcp_list_tools`/`mcp_call_tool` via `src/platform/`; Web: returns no tools.
• `src/chat/tools/loop.ts` — the TS tool loop used by the Desktop transport and (for symmetry) a shared `runToolLoop` helper.
• `src/platform/chat-transport.ts` — Web: pass `tools`/`stopWhen`/`onStepFinish`; Desktop: use `runToolLoop`.
• `src/chat/runtime/use-chat-runtime.ts` — register tools from the Composer's Web toggle + scoped module; render approval requests.
• `src/chat/ui/ToolCallCard.tsx` — approval buttons when `approval` is pending.
• `src-tauri/src/mcp.rs` (new) — `rmcp` Streamable HTTP client; `mcp_list_tools`/`mcp_call_tool` commands; registered in `lib.rs`.
• `src/sandbox/supervisor.worker.ts` — SharedWorker heartbeat supervisor (Firefox fix); `CoursewareFrame` consumes it.
• `src/sandbox/wrapper.ts` — inner `beforeunload` → `navigated` (Firefox nav fix).
• Settings: `src/chat/ui/WebSearchSettings.tsx` — engine picker + key + SearXNG URL, under the `connection` tab.

---

### Task 1: Tool types and registry

**Files:** `src/chat/tools/types.ts`, `src/chat/tools/registry.ts`, `src/chat/tools/registry.test.ts`

**Interfaces:**
• `ToolResult = { text: string; isError?: boolean; sources?: Array<{ url: string; title?: string }> }`.
• `ToolContext = { threadId; moduleId: string | null; signal: AbortSignal; approval: ApprovalGate }`.
• `ApprovalGate = { request(toolName: string, args: unknown): Promise<boolean> }`.
• `ToolDefinition = { name: string; description: string; inputSchema: ZodType; needsApproval: boolean; execute(args: unknown, ctx: ToolContext): Promise<ToolResult>; timeoutMs: number }`.
• `registerTool(def)`, `toolsFor(opts: { web: boolean; scoped: boolean })` → the subset: `web_search`/`read_url` only when `web`; `get_current_lab_state`/`open_module` only when `scoped`; `search_course` always.

- [ ] Step 1: failing test (registry returns exactly the expected names for each `{web, scoped}` combination; duplicate registration throws; `toolsFor` never returns a tool whose flag is false). RED → implement → GREEN.
- [ ] Step 2: commit `feat(chat): tool types and registry`.

### Task 2: `web_search` and `read_url`

**Files:** `src/chat/tools/web-search.ts`, `src/chat/tools/read-url.ts`, `src/chat/ui/WebSearchSettings.tsx`, tests; settings tab wiring in `SettingsScreen.tsx`.

**Interfaces:**
• `web_search` input `{ query: string; maxResults?: number }` → Tavily `POST https://api.tavily.com/search` (Bearer key from `secretStore().get("tavily")`), fallback engines read from `providerConfigStore()`-style settings keys `web_search_engine` (`tavily | brave | exa | searxng`), `web_search_key_<engine>`, `searxng_url`. Results → `text` (numbered list with title/url/snippet) + `sources[]`.
• `read_url` input `{ url: string }` → `GET https://r.jina.ai/<url>` (no key needed; optional `JINA_API_KEY` header), returns markdown truncated to 12k chars with a note when truncated.
• Both honour `ctx.signal` and an 8 s timeout → `isError: true`.
• Settings UI under `connection`: engine select, key input (via `SecretStore`), SearXNG URL when selected, "Test" button that runs a 1-result search.

- [ ] Step 1: failing tests with a fake `fetch` (Tavily 200 → sources; 401 → `isError` with "auth"; timeout → `isError: "Timed out"`; `read_url` truncates at 12k; `read_url` refuses non-http(s) URLs). RED → implement → GREEN.
- [ ] Step 2: commit `feat(chat): web_search and read_url tools with settings`.

### Task 3: Course tools (`search_course`, `open_module`, `get_current_lab_state`)

**Files:** `src/chat/tools/course.ts`, test.

**Interfaces:** `search_course { query, limit? }` → `localRuntime().searchContent` → text list of hits (title · section · snippet) + `sources` pointing at `#/slug` deep links; `open_module { moduleId | slug, step?, section? }` (`needsApproval: true`) → `useAppStore.getState().openModule` + `setCurrentStep`/`setSearchFocus`; `get_current_lab_state {}` → the active module's current step + `moduleStates[id]` as JSON text.

- [ ] Step 1: tests (search returns hits with sources; open_module is flagged `needsApproval` and calls the store only after approval; lab state reads the store). RED → GREEN.
- [ ] Step 2: commit `feat(chat): course search, open_module and lab state tools`.

### Task 4: Web transport tool loop

**Files:** `src/platform/chat-transport.ts` (+ test)

**Interfaces:** `ChatRequest` gains `tools?: ToolDefinition[]`; `ChatStreamCallbacks` gains `onToolCall(part)`/`onToolResult(part)` (or reuse `onPart` with tool parts — reuse `onPart`). Web: `streamText({ …, tools: toAiSdkTools(request.tools, ctx), stopWhen: isStepCount(8), onStepFinish })` where `toAiSdkTools` maps each `ToolDefinition` to `tool({ description, inputSchema, execute: (args) => withTimeout(def.execute(args, ctx), def.timeoutMs) })` and emits `onPart({ type: "tool-call" | "tool-result", … })`. `detach()` aborts and the `ctx.signal` aborts every in-flight tool.

- [ ] Step 1: tests with a fake model that emits a tool call then a final text (fake `execute` records args; `onPart` sees tool-call then tool-result then text); a tool that throws → `tool-result` with `isError`; `detach()` mid-tool → `ctx.signal.aborted` true.
- [ ] Step 2: commit `feat(platform): tool loop in the web transport`.

### Task 5: Desktop transport tool loop (text protocol)

**Files:** `src/chat/tools/loop.ts`, `src/platform/chat-transport.ts` (Desktop branch), tests.

**Interfaces:** `runToolLoop({ callModel(history): Promise<string>, tools, ctx, maxSteps = 8 })` — each step: `reply = await callModel(history)`; parse `<tool_call>{"name":…,"arguments":…}</tool_call>` (first balanced JSON object); if none → return `{ final: reply, steps }`; else execute (approval first), append `<tool_result>{"name":…,"ok":…,"text":…}</tool_result>` as a user-role turn, continue. The Desktop transport's `callModel` builds the existing `CloudChatRequest` with `history` = the loop's turns (text-only, ≤ 8) and `message` = the latest; `systemPrompt` = the context prompt + a tool-description preamble when tools are registered. Late `local-chat-chunk` events still stream the model's text.

**Controller rulings (builder check #1, #2):**
• **`systemPrompt` composition — the preamble goes AFTER the template, never alone.** Rust's `topic_guide_system_prompt` uses a provided `system_prompt` as a WHOLE replacement for `DEFAULT_SYSTEM_PROMPT` (it still renders the `{…}` placeholders into it). The Desktop transport must therefore send `DEFAULT_SYSTEM_PROMPT + "\n\n" + toolPreamble`, built in TS from `src/chat/prompt.ts`'s `TEMPLATE` (already byte-identical to Rust), so Rust renders the placeholders and the preamble survives. `MAX_SYSTEM_PROMPT_CHARS = 4_000` truncates the tail, so the preamble MUST come after the template — truncation then clips only the end of the tool descriptions, never the lab context. With no tools registered, send `null` exactly as today.
• **`<tool_result>` turns must NOT create two consecutive `user` messages.** `cloud_providers.rs::openai_messages` maps `history` verbatim without merging, and Anthropic's Messages API requires strict user/assistant alternation (400 otherwise). The loop appends a tool result by MERGING it into the latest user turn: `message = originalUserText + "\n\n<tool_result>…</tool_result>"` with `history` unchanged for that step — i.e. the LAST entry passed to `callModel` is always a single user turn holding the original question plus every tool result so far. Pin with a test asserting no two adjacent `user` entries ever reach `callModel`.

- [ ] Step 1: tests (model returns a tool call → tool executed → second call → final text; no tool call → ends after one step; malformed JSON → treated as final text; tool throws → `<tool_result ok=false>` and loop continues; approval denied → `ok=false "denied"`).
- [ ] Step 2: commit `feat(chat): text-protocol tool loop for the desktop transport`.

### Task 6: Runtime wiring — Web toggle, approval UI, tool cards

**Files:** `src/chat/runtime/use-chat-runtime.ts`, `src/chat/ui/Composer.tsx` (Web toggle), `src/chat/ui/ToolCallCard.tsx` (approval buttons), `src/chat/ui/ToolCallCard.test.tsx`, tests.

**Interfaces:** `useChatRuntime` gains `web: boolean` (from the Composer toggle, stored per thread in `ChatThread.backend`? no — a runtime prop) and builds `request.tools = toolsFor({ web, scoped: !!context })`. `ApprovalGate.request` resolves via a pending-approval map keyed by `toolCallId`; `ToolCallCard` renders Approve/Deny when `part.approval === "pending"` and the card calls the gate. Tool results render as before (Task 12).

**Prerequisite (builder check #7):** extend `ChatPart`'s `tool-call` variant in `src/chat/types.ts` with `approval?: "pending" | "approved" | "denied"` (optional — existing persisted parts stay valid). `ToolCallCard` reads it; Task 12's rendering is unchanged for parts without the field.

- [ ] Step 1: tests (toggle off → `request.tools` has no web tools; pending approval → card shows two buttons; approve → tool executes; deny → `isError` result).
- [ ] Step 2: commit `feat(chat): composer web toggle and tool approval UI`.

### Task 7: MCP client (Desktop)

**Files:** `src-tauri/src/mcp.rs`, `src-tauri/src/lib.rs` (register), `src/chat/tools/mcp.ts`, `src/platform/mcp.ts`, test.

**Interfaces:** Rust `rmcp` Streamable HTTP client: `mcp_list_tools(serverUrl) -> Vec<{ name; description; inputSchema }>` and `mcp_call_tool(serverUrl, name, argsJson) -> String`; both ADDITIVE commands, 15 s timeout. TS: `mcpTools(serverUrl)` → `ToolDefinition[]` named `mcp_<host>_<tool>`, `needsApproval: true` until the user marks the server trusted (setting `mcp_trusted_<host>`). Servers are configured in Settings (`connection` tab, "MCP servers" list) and stored via `SettingsSync`.

**Verified rmcp facts (builder check #6):** `rmcp = "3.17.1"`; Cargo features `client` and `transport-streamable-http-client-reqwest` are REQUIRED (not defaults). Construction: `StreamableHttpClientTransport::from_uri(url)`; connect through the `ServiceExt` trait — confirm the exact method (`serve` vs `connect`) against the crate source at implementation time and record it. `cargo check --lib` is the ceiling on this machine (no MSVC linker); write the Rust test and mark it not-run.

- [ ] Step 1: Rust tests written (cannot run here — record); TS tests (namespacing; trusted flag flips `needsApproval`; Web returns no tools).
- [ ] Step 2: commit `feat(mcp): desktop MCP client with namespaced tools`.

### Task 8: Settings — web search + MCP servers

**Files:** `src/chat/ui/WebSearchSettings.tsx` (from Task 2, extended), `src/chat/ui/McpSettings.tsx`, `SettingsScreen.tsx`.

**Interfaces:** Both under `connection`; MCP section hidden on Web (`isDesktop()` false). Keys via `SecretStore`; engine/server lists via `SettingsSync`.

- [ ] Step 1: tests (engine select persists; key saved via `SecretStore`; MCP section absent on Web). Commit `feat(settings): web search engine and MCP server configuration`.

### Task 9: Sandbox fix — out-of-page stall supervisor (Firefox); navigation ruling

**Files:** `src/sandbox/supervisor.worker.ts`, `src/sandbox/CoursewareFrame.tsx`, tests; `docs/SANDBOX_SPIKE.md` updated. (`wrapper.ts` is NOT modified — see the navigation ruling.)

**Interfaces:**
• `supervisor.worker.ts` (SharedWorker): hosts connect with `{ frameId }`, post `beat` every second from the wrapper (relayed by the host); if no beat for `stallMs`, post `stall { frameId }` to all ports — the host rebuilds that frame. Because the worker runs off the main thread, it survives a busy page (Firefox case). Fallback to the existing in-page watchdog when `SharedWorker` is unavailable.
• **Navigation: NO new hook (builder check #3).** Stage 0's `wrapper.ts` already intercepts link clicks and `location.href` assignments and posts `navigated`; Firefox's CSP `frame-src 'none'` blocks cross-document navigation BEFORE `beforeunload` could fire, so a `beforeunload` listener would never run and would only pretend to fix it. Ruling: Firefox's silent block IS correct (the navigation does not happen). This task only documents it — update `docs/SANDBOX_SPIKE.md`'s Firefox row to "navigation blocked silently by CSP; no event by design" and remove the "needs a hook" wording from spec §5.4's follow-up note.
• **Verification is two-layer (builder check #5):** the automated test (fake port in Node) pins the supervisor's LOGIC only — beats prevent `stall`, silence triggers it, `stall` reaches every port. jsdom has no `SharedWorker`, so the real Firefox behaviour ("worker survives a frozen main thread") is a manual spike row in `SANDBOX_SPIKE.md`, like the Rust tests on this machine.

- [ ] Step 1: tests (supervisor logic with a fake port: beats prevent `stall`; silence triggers it; `stall` posted to every connected port). Add the manual spike row. Commit `fix(sandbox): shared-worker stall supervisor; document Firefox navigation as CSP-blocked`.

---

## Self-Review Notes

• Spec coverage: §5.1 tool loop (Tasks 4–6), §5.6 web search/read (Task 2), §6.3 tool list (Tasks 2–3, 7), approval gate (Task 6), MCP Desktop (Task 7), Firefox findings (Task 9). `course.*` generation tools are 5B.
• The Desktop text-protocol loop is the plan's most important architectural decision: Rust `cloud_chat` has no tools support and must not change, so the loop lives in TS and talks to Rust with plain text turns. Pinned by Task 5's tests.
• Model/provider choice is entirely the user's: tools work with whichever model the chat slot points at; capability probing (Task 9 of stage 3+4) already records whether the model supports tools, and the Desktop text protocol works even when it does not.

## Self-Review Notes (builder check 2027-01-02)

• Rulings folded in: Desktop systemPrompt = template THEN preamble (Rust replaces the template wholesale; 4k tail truncation must never clip lab context) (#1); tool results merge into the single last user turn — Anthropic rejects consecutive user messages (#2); no new navigation hook — Firefox's CSP block is correct and beforeunload never fires (#3); type-only ToolDefinition import into the transport is sanctioned by the invariants test (#4); supervisor verified logic-only + manual spike row (#5); rmcp 3.17.1 with explicit features (#6); ChatPart tool-call gains optional approval (#7).
