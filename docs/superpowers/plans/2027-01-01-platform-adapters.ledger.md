# SDD ledger — plan: docs/superpowers/plans/2027-01-01-platform-adapters.md

Spec: docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md §5.0 (rev 2027-01-01), §8 stage 2
Worktree: F:\WorkSpace\Projects\AILearningGuide-stage2  branch feat/platform-adapters  base main@1e8d4b6
Model policy (user mandate): every subagent inherits the controller model and reasoning directly — no override on any spawn.

## Baseline (before Task 1) — 1e8d4b6
npm install OK. Targeted suite for every file this stage touches: 26 files / 174 tests GREEN.
Known repo-wide baseline (unchanged from stage 1): 10 env-bound failures in src/modules/{scenes,embedding-training,evaluation,neural-networks,optimizers} and module-sdk/tiny-lm (timeouts / CPU-float). None touched by this plan.

## Pre-flight conflict scan (plan vs code, after builder check)
| Pair / Task | Produces vs consumes | Finding |
|---|---|---|
| T1 → T2 | `secretStore()` via `@app/platform` index created in T1 | consistent after ruling #6 |
| T2 ↔ CloudProviderSettings.tsx | Web early-return must be removed | ruled #1; connection-test branch untouched (stage 3) |
| T4 ↔ ModuleWorkspace.tsx | `localChat(request): Promise<string>`, no onChunk | ruled #2; listen effect stays |
| T4 ↔ quantization/quoted.test.ts | `MODEL_BYTES` literal must stay in LocalModelSettings.tsx | ruled #3 |
| T5 ↔ TitleBar.tsx | `WindowChrome.desktop` needed for window-controls condition | ruled #4 |
| T4 ↔ speech.ts | `webCancelled` moves with speakWithWebApi into webLocalRuntime | ruled #5 |
| T7 | `__dirname` → `import.meta.url` | ruled #8 |
| T7 allow-list | ModuleWorkspace keeps 3 stage-3 invoke calls with `// stage 3` marker | sanctioned exception, test-enforced |
| All | Invariant A (src/modules untouched) | T4 must not move MODEL_BYTES; no other module files touched |
Scan clean after rulings; no blocking conflicts.

## Progress

Task 1: minor (deferred): secret-store.ts:91 'invoke as InvokeFn' cast could use a one-line why-comment; secretStore() memoisation captures the platform at first call (desktop path tested via desktopSecretStore(fake) — fine).
Task 1: complete (commits 1e8d4b6..70fb44c, review clean)
Task 2: DONE_WITH_CONCERNS adjudicated. (1) removeProvider now really deletes the browser key on Web (was a no-op showing 'disconnected') — accepted as a correctness fix. (2) CloudProviderSettings keeps a desktop() helper reading the global for the stage-3 connection-test branch. Ruling: Task 6 (or Task 7's straggler pass) replaces that helper's body with isDesktop() from @app/platform — same semantics, no global read, no allow-list widening. Cost if wrong: Task 7 invariant fails and names the file; trivial to fix then.
Task 2: minor (deferred): CloudProviderSettings.test.tsx mock reimplements localStorage instead of reusing webSecretStore(); mock.results[0] ordering assumption. desktop() helper still reads the global — Task 6/7 replaces body with isDesktop().
Task 2: complete (commits 70fb44c..272d2e0, review clean)
Task 3: minor (deferred): four files will each top-level import invoke from @tauri-apps/api/core — consider src/platform/invoke.ts shared reference; settings-sync.ts comment could cite lib.rs line numbers.
Task 3: complete (commits 272d2e0..5a3a5ac, review clean)
Task 4: minor (deferred): content-index.json imported at top level in both local-runtime.ts and search/client.ts (Vite dedupes); LocalAiProgress.stage union collapsed to one line; LocalAiCommand type name could be LocalAiStatusCommand.
Task 4: complete (commits 5a3a5ac..2ecb894, review clean)
Task 5: minor (deferred): windowChrome() memoisation captures navigator.userAgent/platform (consistent with detect.ts); TitleBar searchShortcut still reads navigator for display copy only.
Task 5: complete (commits 2ecb894..a29afd3, review clean)
Task 6: DONE. Ruling for Task 7: the invoke allow-list must contain BOTH ModuleWorkspace.tsx and CloudProviderSettings.tsx, each required to carry a '// stage 3' marker — same class of debt (chat transport / provider config are stage 3), made visible rather than silently exempt. Plan text listed only ModuleWorkspace; this extends it without weakening the invariant.
Task 6: minor (deferred): LocalModelSettings desktop branch has a redundant !desktop in disabled={}; listen() carries a // stage 3 comment (not grepped by Task 7 — fine).
Task 6: complete (commits a29afd3..34f9ebf, review clean)
Task 7: minor (deferred): invariants.test.ts scans only .ts/.tsx (a .js file reading the global would slip past; only vendored React is .js today and is clean); dynamic import('@tauri-apps/api/core') not matched (no such usage in tree).
Task 7: Ruling: the third invariant (allow-listed files must still import invoke) is accepted — it turns the allow-list into a contract that expires when stage 3 pays the debt.
Task 7: complete (commits 34f9ebf..a20e83b, review clean)
=== STAGE 2 tasks complete — final whole-branch review next ===
=== FINAL REVIEW (whole branch) ===
Invariants A / Rust shapes / Boundary: all intact. 0 Critical, 0 Important, 3 Minor (refresh() called before the desktop guard in LocalModelSettings — harmless; getLocalAiStatus throws on Web — documented; speech helpers duplicated to avoid a cycle — stage-3 polish). Deferred-minor triage: 0 must-fix, 8 fix-later, 8 won't-fix.
=== STAGE 2 COMPLETE — branch feat/platform-adapters @ a20e83b, 7 commits, ready to merge ===
