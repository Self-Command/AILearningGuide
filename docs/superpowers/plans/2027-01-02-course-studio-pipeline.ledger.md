# SDD ledger — plan: docs/superpowers/plans/2027-01-02-course-studio-pipeline.md

Spec: docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md §5.2/5.3/5.4/6.4/11
Worktree: F:\WorkSpace\Projects\AILearningGuide-stage5b  branch feat/course-studio  base main@3c2b91b
Model policy (user mandate): every subagent inherits the controller model and reasoning directly — no override. Parallel implementers wherever file sets are disjoint.

## Baseline (before Task 1) — 3c2b91b
npm install OK. Stage 5A merged on main. Known baseline = 8 env-bound failures (src/modules/{embedding-training,evaluation,neural-networks,optimizers} + module-sdk/tiny-lm: timeouts / CPU-float). None touched by this plan (no Rust, no src/modules/).

## Pre-flight (builder-check rulings, folded into the plan)
#1 two-layer gating: section-level readability on the section text; course-level validateCourse ONCE after checkpoint. #2 prerequisite check is runOutline's own job (validator has no such rule). #3 Zod 4 goes straight into Output.object. #4 reuse cardIssues + explicit initBundler. #5 toPartialPackage vs toPackage; folder === slug. #6 remark-frontmatter to runtime deps. #7 exact prerequisite ids in the prompt. #8 style-guide excerpt <= 2.5k chars.

## Execution order
1,2,3 parallel (disjoint: types/schemas | structured | prompts) -> 4,5,6 (steps; 4 depends on 2+3, 5 on 2+3, 6 on 2+3) -> 7 -> 8 || 9 -> 10.

## Progress
Task 3: DONE (11/11) — style excerpt < 2.5k; prerequisite list renders exact ids and falls back to group summaries above 8k. Carry to Task 4: the fallback summaries carry TITLES not ids, so runOutline must resolve a prerequisite given as a title via modulesBySlug/title lookup or reject it with a clear issue.
Task 1: minor (deferred): schemaFor returns a wide ZodType (overloads per step would narrow T); ReferenceSchema not compile-time bound to the SDK Reference (ZodType<Reference> annotation); jsonSchemaFor('checkpoint') test lacks the required-list assertion.
Task 1: complete (commits 3c2b91b..8ebe5d9, review clean)
Task 3: minor (deferred): missing trailing newline in prompts.ts; fallback summaries carry titles only (declared in the prompt; Task 4 resolves title->id); the 'prerequisites: existing lab ids' wording should switch to 'name a lab by title' when the fallback is active.
Task 3: complete (commits 8ebe5d9..435d109, review clean)
Task 2: review round 0 — Needs fixes. IMPORTANT: on the 'none' rung the repair prompt is built from the ORIGINAL prompt (structured.ts:167) while the JSON schema is only appended to basePrompt (:140); attempt() ignores basePrompt when a repairPrompt exists (:144), so from round 2 the model is asked to fix against a schema it can no longer see. Fix: build the repair prompt from basePromptFor(rung, prompt, jsonSchema); tighten the test to assert the repair prompt contains the schema marker. Minor: UnsupportedFunctionalityError propagates (callers should treat it as 'rung unsupported'); StructuredOutputError carries only the last round's issues.
Task 2: fix round 1/5 dispatched (resume impl_task2).
Task 2: fix round 1/5 (2 addressed, 0 open — base computed once, used by first attempt and every repair; 'JSON Schema' assertion is a real guard; history on StructuredOutputError; commits 97b06b1..29797b8)
Task 2: complete (commits 435d109..29797b8, review clean after 1 fix round)
NOTE: Task 5's turn ended abruptly — lesson.ts/lesson.test.ts/steps/content.ts are in the worktree uncommitted with no report; Task 4's files likewise still in flight. Resuming Task 5 after Task 6 is dispatched.
Task 6: DONE (10/10) — carry-forward: a generated lab importing @app/module-sdk cannot bundle (stage-0 plugin rejects it); controller scheduled Task 6b (vendor a module-sdk shim IIFE of the 13 pure primitives + resolve the import to it).
Task 5: DONE (12/12) after a resumed turn — section status keys are '<mode>/<heading>'; regenerate must pass { mode, sectionHeading }.
Task 6: minor (deferred, consolidate in Task 7): 'studio/outline' issue code is a literal in two files; StructuredOutputError mapped to cards/fields or checkpoint/answer (a dedicated studio/schema code would read better); unreachable throws guard the loop return type.
Task 6: complete (commits 29797b8..f6b62a9, review clean)
Task 4: DONE (17/17) — title-form prerequisites resolved to ids inside runOutline. RULING for Task 7: StudioState.issues widens to Array<Issue | StudioIssue> (the validator's IssueCode is closed; studio/* codes live in StudioIssueCode which Task 4 appended to types.ts).
Task 4: minor (deferred): slug collision check relies on modules carrying slug (document in OutlineDeps JSDoc); Crossref title mismatch does not fall through to S2/OpenAlex (by ruling); research falls back to an empty outline if state.outline is missing (Task 7's advance must make it unreachable).
Task 4: complete (commits d6cbf27..7638a22, review clean)
Task 5: minor (deferred, consolidate in Task 7): StructuredOutputError mapped to lesson/headings (use studio/schema); StepResult defined locally with repairRounds (unify with types.ts); section issue path lacks the heading anchor; assembleLesson ignores mode.
Task 5: complete (commits 7638a22..d6cbf27 — note: d6cbf27 precedes 7638a22 in history; review read the files directly, review clean)
Task 6b: minor (deferred): two stale comments still say the shim is 'one IIFE' (it is an ES module the bundler inlines); esbuild is reached only as a transitive dep of React (vendor:sdk fails if that ever changes).
Task 6b: complete (commits 7638a22..e060b0a, review clean) — the @app/module-sdk sandbox gap is closed.
Task 7: review round 0 — Needs fixes. IMPORTANT: runContent mutates the passed state.sections (content.ts:146) while the pipeline passes a shallow copy (pipeline.ts:50) and regenerate passes state directly (:177) — the store's state is mutated outside set(), breaking Zustand's reference-equality so Task 9's section preview will not update. Fix: pass a deep-copied sections object in both paths and put the copy's sections back on success; add a test that oldState.sections stays empty and newState.sections !== oldState.sections. Minor: advance exempts content from the outline check (redundant with runContent's own guard); jsonSchemaFor re-serialises per call; confirmB's refusal does not attach issues to the Error; rung defaults to schema when never probed (safe direction, poor message); content.ts keeps a local StepResult alias.
Task 7: fix round 1/5 dispatched (resume impl_task7).
Task 7: fix round 1/5 (5 addressed incl. 1 deliberate deferral — copySections in runStep covers default AND injected runners; regenerate copies before the section runner; siblings survive the copy; confirmB Error carries issues; jsonSchema hoisted; content exemption removed; rung default 'schema' kept with a comment (safe failure direction); commits f9f6403..459f2f5)
Task 7: complete (commits e060b0a..459f2f5, review clean after 1 fix round)
Task 8: review round 0 — Needs fixes. IMPORTANT: course_start and course_regenerate report success when the store swallowed an error — the store's start/regenerate catch and set({ error }) then RESOLVE, and neither tool reads store.error, so a failed outline returns 'Started … 0 issues' and the model's next confirm A fails. Fix: add error to the store slice type, read it after each call, return fail(error); two tests with a fake store that sets error. Minor: no-op guardApproval on course_start; course_status with null state returns isError (a legitimate 'nothing started' state for the model); confirmB count regex couples to the pipeline's wording (prefer error.issues?.length).
Task 8: fix round 1/5 dispatched (resume impl_task8).
Task 8: fix round 1/5 (4 addressed, 0 open — store slice carries error; read after start/regenerate before the snapshot; store resets error at each action start; commits 2a3bbd1..3e10ace)
Task 8: complete (commits 459f2f5..3e10ace, review clean after 1 fix round)
Task 9: minor (deferred): removeReference keyed by index (Reference has no id; keys shift on middle removal); chat tab renamed 'Threads' (acceptable UX); OutlineEditor's form-reset effect dependency unverified; studio.css 285 lines not fully read.
Task 9: complete (commits 3e10ace..64a183d, review clean)
Task 10: review round 0 — Needs fixes. IMPORTANT: the e2e lab fixture defines a local LabSurface and never imports @app/module-sdk, so the stage's most important seam (a generated lab bundling through the Task 6b shim) is not exercised end to end. Fix: import LabSurface from the shim; assert the bundled code contains the shim marker. Minor: vitest.setup.ts global Uint8Array swap is safe but makes the per-file swaps in pipeline/lab tests redundant; loading text shown twice.
Task 10: fix round 1/5 dispatched (resume impl_task10) together with the StudioPanel wire-up.
Task 10: fix round 1/5 (3 addressed, 0 open — e2e lab fixture imports LabSurface from the shim and asserts the real primitive's markers in the bundled output; StudioPanel mounts both previews; duplicate loading text removed; commits 55c8866..30da02b)
Task 10: minor (deferred): LabPreview runs bundleJsx on an empty source and shows 'Lab ready' before the lab step has run (idle guard needed).
Task 10: complete (commits 64a183d..30da02b, review clean after 1 fix round)
=== ALL 11 TASKS COMPLETE — final whole-branch review next ===
=== FINAL REVIEW === Invariants A / no-Rust / boundary / no-eval / store-immutability: all intact. Two-layer gate confirmed (validateCourse once at confirmB). IMPORTANT: SectionPreview passes '<mode>/<heading>' to the store's regenerate, but the store forwards any string to the pipeline which treats it as a STEP NAME -> runner undefined -> '… is not a function' error; the chat tool parses correctly (regenerateTargetFrom) so only the UI is broken, and StudioPanel.test.tsx:138 asserts the wrong contract. Fix: the store's regenerate accepts '<mode>/<heading>' via a shared parser (extract the tool's regenerateTargetFrom). Minor: parked sections surface as one step-level issue; LabPreview on empty source.
Final review: fix wave dispatched (single implementer).
Final review: fix wave ea55691 — re-review Clean (shared parseRegenerateTarget; store parses before the pipeline; unresolvable targets fail fast; UI/tool/tests converge).
=== STAGE 5B COMPLETE — branch feat/course-studio @ ea55691, 18 commits. Ready for merge. ===
Regression fix (f6126b6) + root-cause fix (f8df408): esbuild-wasm is now lazy-loaded and its realm swap wraps only initBundler()/build(); the global vitest.setup.ts is gone; ONNX canaries green (82/82); ChatPanel/App.onboarding green; full suite = 13 failures, ALL in the known baseline set (scenes timeouts 2-5 fluctuate + 8 CPU-float/timeout). No file this branch touches fails.
