# SDD ledger — plan: docs/superpowers/plans/2027-01-01-chat-and-providers.md

Spec: docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md §5.0/5.1/5.5/6.1/6.2, §8 stages 3-4
Worktree: F:\WorkSpace\Projects\AILearningGuide-stage3  branch feat/chat-and-providers  base main@adb2fcf
Model policy (user mandate): every subagent inherits the controller model and reasoning directly — no override on any spawn.

## Execution order (controller ruling, builder check #1)
1 -> 3 -> 2 -> 4 -> 5 -> 8 -> 9 -> 6 -> 7 -> 10 -> 11 -> 12 -> 13 -> 14. Task 3 (Rust) precedes Task 2 (repository) so Desktop updateMessage never hits a bare INSERT.

## Baseline (before Task 1) — adb2cf
npm install OK. Platform invariants + chat-adjacent tests: 26/26 GREEN on warm runs.
Observed once: invariants.test.ts failed on the FIRST cold run right after npm install (Vite first-transform race), then 3/3 green. Ruling: environment flake, not a violation — if it recurs in a task run, re-run once before treating it as a finding.

## Pre-flight conflict scan
| Pair / Task | Produces vs consumes | Finding |
|---|---|---|
| T3 -> T2 | Rust upsert + list_chat_sessions + branch columns | order fixed (#1) |
| T1 -> T3/T7/T11 | ChatThread.parentSessionId/branchPointMessageId; ChatMessage.threadId | ruled (#2,#5) |
| T6 <-> ModuleWorkspace listen | detach() drops late chunks by requestId; Rust has no cancel | ruled (#4); real cancel = stage 5 |
| T13 <-> search index | keep 'local' tab; merge cloud+cloud-model -> connection; asSettingsTab maps; index:search rerun | ruled (#3) |
| T5 <-> app-store legacy fields | migration must clear provider/providerModel/providerBaseUrl | ruled (#6) |
| T10 <-> invariants allow-list | delete persistExchange + invoke imports; remove ModuleWorkspace from allow-list; CloudProviderSettings stays | ruled (#7) |
| T3 <-> lib.rs | pragma_table_info guard; initialize_database twice is safe | ruled (#8) |
| T4 <-> @ai-sdk/openai | provider string suffix asserted at implementation time | ruled (#9) |
| T3 cargo test | no MSVC linker on this machine — write tests, record 'not run here' | environment |
Scan clean after rulings.

## Progress

Task 1: minor (deferred): errors.ts:27 KEY_LIKE 40+ char fallback also masks long model names/request ids (conservative, classification unaffected) — add a comment; errors.ts:58 400+model_not_found falls to unknown — add a 400&&/model/ branch before the context check.
Task 1: complete (commits adb2fcf..1beec2f, review clean)
Task 3: review round 0 — Needs fixes. CRITICAL: lib.rs:118-133 apply_chat_parts_migration splits 002 on ';' but the file's first-line COMMENT contains a ';', producing a fragment starting with 'sessions' that bypasses the '--' filter and executes as SQL -> 'near sessions: syntax error' -> initialize_database Err on EVERY startup (fresh and upgrade). Reproduced by reviewer against real SQLite. Fix: strip comment lines BEFORE splitting (robust) AND remove the ';' from the comment. Minor: add Some->None parts_json assertion to the double-append test.
Task 3: fix round 1/5 dispatched (resume impl_task3) — reviewer's trace is the test oracle since cargo test cannot run here.
Task 3: fix round 1/5 (2 addressed, 0 open — comment stripped before split, verified against real 002 text by reviewer trace + implementer's temp Rust program with a two-way regression pin; commits 4586144..748cf7b)
Task 3: minor (deferred): same-line trailing comments after an ALTER reach execute_batch as a pure-comment fragment (SQLite tolerates; current 002 has none). Rust tests still require an MSVC machine to execute — recorded as environment debt for CI.
Task 3: complete (commits 1beec2f..748cf7b, review clean after 1 fix round)
Task 2: minor (deferred): parseParts casts a valid JSON array without checking element shape (a ["hello"] blob would crash MessageParts at render) — add minimal shape check + test; desktop renameThread uses this.listThreads() (destructuring would lose binding) and does two round-trips (no get_chat_session on the Rust side).
Task 2: complete (commits 748cf7b..ec55cc2, review clean)
=== Part A (data layer) complete ===
Task 4: VERIFIED API FACTS (carry into Tasks 6/8/9): AI SDK v7 factories return LanguageModelV4 (not V2) from @ai-sdk/provider; the Google factory is createGoogle (createGoogleGenerativeAI is a compat alias); createOpenAICompatible REQUIRES a name argument (buildModel passes name: config.id). Plan text saying V2/createGoogleGenerativeAI is superseded by these.
Task 4: minor (deferred): buildModel JSDoc should mention the name requirement; presetById is a linear scan (Map later); isPointerOnlyLicence 200-char heuristic is guarded by declared.length===1 so misjudgement falls back to the declared canonical type.
Task 4: complete (commits ec55cc2..086a4f2, review clean)
Task 5: minor (deferred): Desktop list()/slotModels() do one round-trip per provider (~15 calls) — memoise or add a batch Rust command in Task 13; Web list() enumerates localStorage keys by prefix (fine while ProviderId has no ':').
Task 5: complete (commits 086a4f2..fca6709, review clean)
Task 8: minor (deferred): isOpenRouter is domain-sniffed (a self-hosted proxy loses enrichment — shape-sniff later); needsKey+null secret sends 'Bearer ' (Task 13 must pass a non-empty secret or this should throw early); pricing() drops entries with only one of prompt/completion.
Task 8: complete (commits fca6709..ee0a5d4, review clean)
=== PARALLELISATION (user directive) ===
Ruling: Tasks 6 and 12 run in parallel with Task 9 — their file sets are disjoint (6: src/platform/chat-transport.ts + src/chat/prompt.ts; 12: src/chat/ui/{MessageParts,ToolCallCard,SourceCard}.tsx; 9: src/chat/providers/capabilities.ts). Task 7 depends on 6; 10/11 on 7; 13 on 9. Reviews are per-task and dispatched as each lands. Each implementer commits to the same branch; conflicts are impossible because no two tasks touch the same file.
Task 9: DONE_WITH_CONCERNS — three SDK-corrected assumptions (no responseFormat option on openai-compatible, rung 3 via Output.json(); openai strict defaults true so rung 2 passes strictJsonSchema:false; SDK NoObjectGeneratedError replaces safeParse); failures split rejected vs unreachable (503 no longer reads as tools-supported). Review dispatched.
Task 12: DONE — 8/8, only its 5 files committed (Task 6's in-flight files untouched). Review dispatched.
Task 12: review round 0 — Needs fixes. IMPORTANT: SourceCard.tsx:22 renders model-provided URL as href without a protocol allow-list; on Web (no onOpen) a javascript: URL becomes a clickable target=_blank link. GuideMarkdown.tsx:5 already has SAFE_HREF=/^(https?:|mailto:)/i. Fix: mirror it (span instead of <a> when unsafe) + test. Minor: tool-result details default-open asymmetry uncommented; array-index keys; test asserts formatBytes output rather than a literal.
Task 12: fix round 1/5 dispatched (resume impl_task12).
Task 9: minor (deferred): probeTools collapses unreachable vs rejected to false (UI cannot distinguish 'model refused tools' from 'endpoint down'); rungs 1-2 pass providerOptions.openai unconditionally so on a non-openai compatible provider strict/schema are indistinguishable (both mean schema works — document in JSDoc).
Task 9: complete (commits ee0a5d4..6f8900b, review clean)
Task 12: fix round 1/5 (4 addressed, 0 open — SAFE_HREF mirrored byte-for-byte; unsafe URLs render <span> before any <a>; onOpen never receives an unsafe URL; stable partKey; literal size assertion; commits 4354fe4..0278e00)
Task 12: minor (deferred): MessageParts.test.tsx:6 dead import of formatBytes after the literal replaced its only use.
Task 12: complete (commits 6f8900b..0278e00, review clean after 1 fix round)
Task 6: minor (deferred): messages maps system-role ChatMessages to user (SDK rejects system role in messages; filter to null until stage 5 adds a no-context template); no-context request sends empty moduleTitle/currentStep into the Rust prompt; test's textStream gives each delta its own text-start/end id (one shared id would be closer to production); CloudChatRequest.model typed string|null but always non-null.
Task 6: complete (commits 0278e00..2384fa1, review clean)
=== PARALLEL WAVE 2: Tasks 7 and 13 dispatched together (7 depends on 6 done; 13 depends on 9 done; disjoint file sets). ===
Task 13: review round 0 — Needs fixes. IMPORTANT: CloudProviderSettings.persistPreference writes via invoke (no-op on Web) while ModelPicker reads providerConfigStore (localStorage on Web) — the two never meet in a browser, so all three slots are unusable on the primary product. Fix: persistPreference calls providerConfigStore().upsert({ id, baseUrl, model, enabled }) (platform-dispatched) and a test proves Web save -> picker lists the provider. Minor: Onboarding copy still says 'Cloud providers'; manual-entry block shown even after successful discovery; serial secret reads; key input visually groups with the model-id input.
Task 13: fix round 1/5 dispatched (resume impl_task13).
Task 13: fix round 1/5 (5 addressed, 0 open — persistPreference routes through providerConfigStore on both platforms; test pre-sets the migration marker so Task 5 cannot be the cause; Onboarding copy; details-collapsed manual entry; Promise.all secret reads; separate key container; commits c535698..83ee145)
Task 13: minor (deferred): CloudProviderSettings mount still reads get_provider_config via invoke instead of providerConfigStore().get() — Web editor does not pre-fill baseUrl/model from the stored config (pre-existing; switching would also retire one of the two remaining // stage 3 invoke calls).
Task 13: complete (commits 2384fa1..83ee145, review clean after 1 fix round)
Task 7: DONE (8/8) — installed .d.ts uses { type: "source", sourceType: "url", id, url, title? } not source-url; fixed a real race where two deltas before React's commit dropped the first (parts accumulate in run state). Review dispatched.
=== PARALLEL WAVE 3: Task 10 dispatched while Task 7 is under review (10 depends only on 7's landed commits; disjoint files). ===
Task 7: minor (deferred, carry to Task 11): onDelete removes from state only (no repository delete — reload resurrects); onReload re-sends after the last user message but leaves the old persisted assistant reply (reload shows both) — add repository.deleteMessage + prune-on-reload when wiring the action bar; defaultNewId duplicates chat-transport's fallback (extract src/chat/ids.ts); onEnd overrides final.id/threadId with the local placeholder (correct today).
Task 7: complete (commits c535698..77151ee, review clean)
Task 10: review round 0 — Needs fixes. IMPORTANT: ChatPanel is mounted as a direct child of .app (outside .workspace-body, which is position:relative) so position:absolute;top:0 is viewport-relative and the panel covers the 3.375rem custom title bar at EVERY width; panel.css also lacks the required @media (max-width:1050px) overlay rule and .chat-is-open has no CSS. Fix: top: var(--titlebar-height) on wide screens; fixed + scrim under 1050px (or mount inside .app-content). Minor: openThread -> loadMessages has no try/catch (unhandled rejection when IndexedDB is unavailable); .chat-is-open class is dead; ~200 lines of dead .guide-* CSS remain in styles.css (cannot edit this stage).
Task 10: fix round 1/5 dispatched (resume impl_task10) — must land before Task 11 fills the slots.
Task 10: fix round 1/5 (2 addressed, 0 open — top: var(--titlebar-height) at every breakpoint; @media (max-width:1050px) fixed + labelled scrim button hidden on wide screens; dead class removed; loadMessages guarded; commits 87de390..7b39d06)
Task 10: minor (deferred): scrim and header X share the accessible name "Close chat" — rename the scrim to "Dismiss chat overlay".
Task 10: complete (commits 83ee145..7b39d06, review clean after 1 fix round)
Task 11: DONE (6/6 new; 82/82 combined; cargo check --lib green, cargo test not runnable here) — also paid Task 7's deferred debt: deleteMessage on both backends + Rust delete_chat_message + test; onReload prunes the stale reply. buildRequest is async (slot/config/secret are store reads); startRun awaits it. Review dispatched.
=== PARALLEL: Task 14 dispatched while Task 11 is under review (14 depends only on repository + store; disjoint files). ===
Task 11: review round 0 — Needs fixes. IMPORTANT: use-chat-runtime.ts:99 startRun awaits deps.buildRequest without try/catch — when it rejects (Desktop keychain null-read every chat; Web with no slot configured) there is no transport so onError never fires, isRunning stays true, the assistant message stays 'streaming', and the composer is stuck on Stop with no error shown. Fix: wrap buildRequest; on rejection patch the placeholder to status:'error' with the error text, setIsRunning(false), state.handle=null, return; onError path should also surface message text. Test: buildRequest rejects -> status error + text, isRunning false, transport never called, no unhandled rejection. Minor: Speak uses assistant-ui's built-in speech adapter instead of localRuntime().speak (Desktop bypasses Rust speak_text); openExternal is a passthrough (javascript:/file: not refused inside the platform layer); configNeedsKey hardcodes ollama/lmstudio instead of presetById(id)?.needsKey.
Task 11: fix round 1/5 dispatched (resume impl_task11).
Task 13: fix round 2 (cross-task) — src/search/query.test.ts asserted the old 'cloud' settingsTab after the rename; one-line assertion updated, 4/4 green, check:search green (04987c7).
Task 14: minor (deferred): no Web short-circuit in migrateLegacyGuideSessions (Web still calls listThreads; a private-mode throw is swallowed by loadThreads' catch — safe but one extra read); updateThread's patch type is wider than the migration needs (could narrow to title/backend/moduleId).
Task 14: complete (commits 55b6499..049747a, review clean)
Task 11: fix round 1/5 (4 addressed, 0 open — buildRequest rejection settles the thread with visible error text; transport onError writes the reason; speech via localRuntime on both platforms; openExternal refuses non-http(s); needsKey from presets; commits 049747a..e7f00be)
Task 11: minor (deferred): platformSpeechAdapter has no test (hand-written subscription state machine); SAFE_EXTERNAL refuses mailto: while SourceCard's SAFE_HREF allows it (harmless for source cards; document the divergence).
Task 11: complete (commits 7b39d06..e7f00be, review clean after 1 fix round)
=== ALL 14 TASKS COMPLETE — final whole-branch review next ===
=== FINAL REVIEW (whole branch) ===
Invariants A / Rust-additive / Boundary: all intact (Rust SELECT<->struct mappings verified by reading; tests unrunnable here). IMPORTANT: use-chat-runtime.ts never forwards deps.context into transport.stream's request — ThreadView builds it and passes it, the transport reads request.context, but nothing sets it; every chat sends an empty-context prompt on BOTH platforms and spec §5.1 scoped mode is silently dead. Minor: two // stage 3 markers in CloudProviderSettings now describe paid debt; upsert also sets session_id (additive, document).
Final review: fix wave dispatched (single implementer) for the context forwarding.
Final review: fix wave 4f21e14 — re-review Clean (3/3 addressed; context forwarded with two-way test; markers reworded keeping the 'stage 3' substring the invariants test requires; upsert comment documents the six-column SET).
=== STAGE 3+4 COMPLETE — branch feat/chat-and-providers @ 4f21e14, 22 commits. Ready for merge. ===
