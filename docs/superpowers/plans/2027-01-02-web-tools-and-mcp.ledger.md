# SDD ledger — plan: docs/superpowers/plans/2027-01-02-web-tools-and-mcp.md

Spec: docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md §5.1/5.4/5.6/6.3, §8 stage 5
Worktree: F:\WorkSpace\Projects\AILearningGuide-stage5a  branch feat/web-tools-and-mcp  base main@e555b33
Model policy (user mandate): every subagent inherits the controller model and reasoning directly — no override on any spawn. User also directed: use parallel implementers wherever file sets are disjoint.

## Baseline (before Task 1) — e555b33
npm install OK. Stage 3+4 landed on main; known baseline = 8-10 env-bound failures (src/modules/{scenes,embedding-training,evaluation,neural-networks,optimizers} + module-sdk/tiny-lm: timeouts / CPU-float). None touched by this plan.
Rust: no MSVC linker on this machine — cargo check --lib is the ceiling; tests written, marked not-run.

## Pre-flight (builder check rulings, already folded into the plan)
T5 systemPrompt = TEMPLATE then preamble (Rust replaces wholesale; 4k tail truncation must never clip context). T5 tool results merge into the single last user turn (Anthropic rejects consecutive user msgs). T9 no new nav hook (Firefox CSP block is correct). T4 type-only ToolDefinition import into the transport is sanctioned. T9 supervisor logic-only + manual spike row. T7 rmcp 3.17.1 + features client, transport-streamable-http-client-reqwest. T6 ChatPart tool-call gains optional approval.

## Progress
Task 1: minor (deferred): registerTool does not validate timeoutMs>0 / non-empty name (all current factories pass valid values); GatedToolName type is not bound to the two Sets (satisfies would tie them).
Task 1: complete (commits e555b33..4c65178, review clean)
Task 2: minor (deferred): empty searxng_url silently falls back to http://localhost:8888 instead of isError (ruling said isError; fallback is dev-convenient but the error is less clear); 8s timer starts before secret/settings reads (keychain prompt would read as 'Timed out'); read_url appends the raw URL after r.jina.ai (correct for Jina; # fragments never sent); WebSearchSettings Test button persists before testing and has no component test (Task 8 should add one).
Task 2: complete (commits 4c65178..6c443d2, review clean)
Task 3: minor (deferred): empty snippet renders trailing whitespace; 'Opened <title>' copy does not mention it lands on the user's last step (openModule does not reset currentStep).
Task 3: complete (commits 6c443d2..893d5df, review clean)
Task 4: SDK facts pinned in tests: tool-call part 'input' must be a raw JSON string (SDK trims it); V4 finishReason is { unified, raw } (a string silently disables tool execution); tool-call emitted inside execute with the authoritative toolCallId; fullStream has no tool-call branch so no double emit.
Task 4: minor (deferred): toolCtx typed as Omit<ToolContext,'approval'> but built as an untyped literal (a new ToolContext field would not fail compilation); timeout text relies on DOMException.message === 'Timed out' (map by name instead).
Task 4: complete (commits 893d5df..bceb274, review clean)
Task 5: minor (deferred): loop returns { final: '' } on abort-without-detach (a future caller could trigger an empty onEnd — return null/AbortError instead); no-tools cloudRequest duplicates the 13-field mapping of cloudRequestFor (route through one); prompt.ts imported twice in chat-transport; schemaKeys reads z.object shape only (MCP JSON Schema would show 'none' — Task 7 note).
Task 5: complete (commits bceb274..f772146, review clean)
Task 6: review round 0 — Needs fixes. IMPORTANT: Desktop needsApproval tools are silently denied with no prompt. The runtime gate looks up the 'tool-call' part by toolCallId, but runToolLoop never emits a tool-call part before consulting the gate (Desktop streams only the final text), so lastToolCallId is empty and gate.request falls to the deny branch. Fix: runToolLoop gains onToolCall?(name, args, id) fired before execution; Desktop transport emits callbacks.onPart({type:'tool-call', toolCallId:id, toolName, args}) from it so the runtime populates the gate before it is consulted. Test: Desktop needsApproval tool -> tool-call part emitted, gate sees pending, tool does not execute until the gate resolves. Minor: stray env-gated console.log; runtime now owns tool construction (move buildTools to ThreadView later); emit an isError 'Denied' tool-result too; Approve/Deny buttons lack aria-labels naming the tool.
Task 6: fix round 1/5 dispatched (resume impl_task6).
Task 6: fix round 1/5 (4 addressed, 0 open — onToolCall fires before approval.request with a loop-generated id shared by gate lookup and tool-result; Desktop test's gate blocks on the tool-call part proving execution waits; denied emits isError result; aria-labels; commits 351d04e..fc0df9a)
Task 6: minor (deferred): runtime owns tool construction (buildTools) — move to ThreadView via deps.tools once Tasks 7/8 land.
Task 6: complete (commits f772146..fc0df9a, review clean after 1 fix round)
Task 7: VERIFIED rmcp facts: connect via ServiceExt::serve (no connect method); StreamableHttpClientTransport under rmcp::transport::; CallToolRequestParams is #[non_exhaustive] -> Default then assign; list_all_tools_with_max_pages(20) caps a bad cursor loop; is_error -> Err so TS can render isError.
Task 7: minor (deferred): record cast precedes the type/required guards (harmless); callTool JSON.stringify would double-encode a string args (all callers pass objects); per-command connection (pool if Task 8's Test shows latency).
Task 7: complete (commits fc0df9a..96dc8d3, review clean)
Task 8: minor (deferred): formSecrets.has passes through while get falls back (asymmetric stand-in, no effect); desktop prop evaluated at destructure (non-reactive, platform does not change mid-session).
Task 8: fix round 1/5 (heading moved into McpSettings so Web hides it with the section; commits 96dc8d3..54e023a)
Task 8: complete (commits 96dc8d3..54e023a, review clean after 1 fix round)
Task 9: minor (deferred): worker ports are added but never removed (onmessageerror / disconnect cleanup) — session-bounded memory growth; in-page watchdog and supervisor use independent stallMs constants (pass stallMs to the worker if the supervisor becomes the sole detector); onconnect uses a globalThis cast to dodge SharedWorkerGlobalScope typing.
Task 9: complete (commits 54e023a..2319ac0, review clean)
=== ALL 9 TASKS COMPLETE — final whole-branch review next ===
=== FINAL REVIEW === Invariants intact. 0 Critical, 0 Important, 3 Minor (all pre-existing deferred). Triage: 1 already fixed (T8), 9 fix-later, 3 won't-fix; T7 per-command MCP connection is the one user-visible item — measure before pooling. === STAGE 5A COMPLETE — branch feat/web-tools-and-mcp @ 2319ac0, 11 commits, ready to merge. ===
