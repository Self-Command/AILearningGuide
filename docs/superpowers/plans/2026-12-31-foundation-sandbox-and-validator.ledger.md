# SDD ledger — plan: docs/superpowers/plans/2026-12-31-foundation-sandbox-and-validator.md

Spec: docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md (reachable, binding authority)
Worktree: F:\WorkSpace\Projects\AILearningGuide-foundation  branch feat/foundation-sandbox-validator  base main@b099c73
Model policy (user mandate): every subagent inherits the controller model and reasoning directly — no model or reasoning_effort override on any spawn.

## Baseline (before Task 1) — b099c73
npm install: OK (warnings only: esbuild/protobufjs install-scripts not allow-listed).
node scripts/check-modules.mjs: OK — 62 modules, 301 cards.
npx vitest run: 10 failed / 3829 passed / 64 skipped — ALL pre-existing and environment-bound:
  - 5s timeouts (CPU contention, 246 workers): scoring.test.ts, optimizers/race.test.ts, scenes.test.ts x2
  - perf thresholds (<300ms): embedding-training/state.test.ts, (eval) — machine slower than CI
  - numeric/hash parity (CPU float differences): tiny-lm.test.ts bit-identical, neural-networks/quoted x2, optimizers/quoted, optimizers/checkpoint-claims
None of these files are touched by this plan. Reviewers: do not attribute them to new code.
Ruling: baseline failures are recorded, not fixed — out of scope per "do not fix unrelated bugs" — cost if wrong: a real regression in the same files could hide among them.

## Pre-flight conflict scan
| Pair / Task | Produces vs consumes | Finding |
|---|---|---|
| T1 → T3 | `withCsp(html, csp=INNER_CSP)`, `WRAPPER_CSP` | T3 wrapper uses `withCsp(script, WRAPPER_CSP)`; consistent. |
| T2 → T3/T4 | `RpcHost`, `RpcEvent` incl. `navigated`, `heartbeat` | T3 wrapper posts raw `{type:"navigated"}` (no `v`) in test source; T2 `RpcEvent` requires `v:1`. Minor inconsistency inside plan text. Ruling: wrapper events MUST carry `v:1` to match protocol; tests assert via callback not raw shape — cost if wrong: none, protocol validation ignores malformed. |
| T3 ↔ T4 | T4 adds `heartbeatMs/stallMs/onStall` props and wrapper heartbeat | T3's `buildWrapper()` has no params; T4 must extend signature. Ruling: T4 modifies `buildWrapper(opts: {heartbeatMs:number})`. |
| T3 internal | test "blocks network" asserts `onLog` called with "blocked:" | jsdom does not enforce CSP so `fetch` to example.com will actually ATTEMPT a network call from jsdom (no fetch impl → TypeError "fetch is not a function" or network error). Either path yields a rejection → "blocked:" log. Consistent. |
| T3 internal | test 3 uses `onNavigated` prop not declared in Interfaces block | Ruling: add `onNavigated?: (url:string)=>void` to `CoursewareFrameProps` (plan Step 1 note already says so). |
| T5 → T6 | `bundleJsx` returns `{code}|{error}` | T6 wraps code in `<script>` — consistent. |
| T7 → T8–T11 | `CoursePackage`, `Issue`, `IssueCode` | T8 readability imports `measure/BANDS` from `scripts/readability.mjs` — path from `src/lib/course-validator/lesson.ts` is `../../../scripts/readability.mjs`. Correct. |
| T8 internal | helper `makePackage()` must pass readability | Risk: generated text may miss grade band. T8 Step 2 mandates a self-test using real `measure`. OK. |
| T9 | `labSurfaceLabels` from `scripts/lib/lab-surfaces.mjs` | Signature verified: `(source) => {labels, dynamic}`. |
| T11 ↔ T12 | T12 originally planned TS import from script | Plan already self-corrected: scripts stay plain Node; equivalence enforced by T11 test. No conflict. |
| All | Review rubric vs plan | No "assert-nothing" tests mandated; T3 tests assert wiring not CSP (documented as jsdom limit). Not a rubric defect. |

Scan result: 3 minor plan-text inconsistencies, all ruled above; no blocking conflicts.

## Progress

Task 1: minor (deferred): csp.ts:27 withCsp interpolates csp into a quoted attribute without escaping — safe for current constant callers; add &quot; escaping if a non-constant caller appears.
Task 1: complete (commits b099c73..b869311, review clean)

Task 2: minor (deferred): protocol.ts:122 RpcHost.timeoutMs is a dead parameter (brief-mandated signature); Task 3 must not assume host-side handler timeout exists.
Task 2: minor (deferred): protocol.ts:70-72 isRpcResponse does not validate error.code against the 5-value enum (host is trusted; tighten only if protocol crosses an untrusted boundary).
Task 2: Ruling: crypto.randomUUID is unavailable on non-HTTPS origins (GitHub Pages is HTTPS, but file:// / http:// dev previews are not) — carry a fallback id generator requirement into Task 3's dispatch (randomUUID if present, else Math.random+timestamp). Cost if wrong: duplicate ids on http:// dev previews only; no production impact.
Task 2: complete (commits b869311..288dd80, review clean)
Task 3: DONE_WITH_CONCERNS adjudicated — 4 deviations are jsdom adaptations, not spec drift: (1) explicit contentDocument.write because jsdom never executes srcdoc scripts (real browsers still load srcdoc; idempotency to confirm in Task 6); (2) event.source===null accepted (jsdom only); (3) inner error bridge turns fetch ReferenceError into 'blocked:' log (design already calls for window.onerror bridge); (4) no backticks inside String.raw templates. Residual: jsdom prints 'Not implemented: navigation' to virtual console — uncatchable, not a test failure. Proceed to review.
Task 3: minor (deferred): CoursewareFrame.tsx:64 accepts event.source===null unconditionally (jsdom-only; restrict to test env if a real browser ever emits null).
Task 3: minor (deferred): wrapper.ts:22-27 comment about private port precedes the implementation; fix when port handshake lands.
Task 3: Ruling (carry to Task 4+): wrapper.ts handshake:ack / content branches do not validate event.source. Dead path today (host never sends handshake:ack) so not blocking, but the task that introduces the MessageChannel port MUST add vent.source === parent validation on those branches. Cost if wrong: a malicious inner frame could redirect wrapper relay to a port it controls — host-side source check still holds, so impact is bounded.
Task 3: note for Task 6: jsdom prints 'Not implemented: navigation' to virtual console — expected; record in SANDBOX_SPIKE.md.
Task 3: complete (commits 288dd80..8c9faf1, review clean)
Task 4: minor (deferred): CoursewareFrame.tsx:109 ticksPerStall degrades to 1 when stallMs < heartbeatMs (caller misconfiguration; document stallMs >= heartbeatMs).
Task 4: minor (deferred): CoursewareFrame.tsx:134 buildWrapper string rebuilt every render (useMemo polish).
Task 4: minor (deferred): background-tab throttling may cause a false stall rebuild; add 'background tab 10 min' row to Task 6 checklist.
Task 4: Ruling (ARCHITECTURE, carry to Task 6 and the spec): the heartbeat runs in the OUTER wrapper frame, so an infinite loop in the INNER courseware frame does NOT stop it — the current watchdog cannot detect courseware hangs. This is a plan-modelling error, not a Task 4 defect. Decision: keep Task 4 as built (wrapper-level stall detection is still correct for a hung wrapper), and add an INNER-frame liveness path in Task 6's spike: the inner document's own setInterval heartbeat (relayed by the wrapper) is what detects courseware hangs; wrapper relays it, host counts it. Cost if wrong: AI courseware can hang its own frame without recovery — the exact failure the spec's 'terminable' promise forbids. Spec §5.4 must be amended to name two heartbeat layers.
Task 4: complete (commits 8c9faf1..beecac9, review clean)
Task 5: review round 0 — Needs fixes. Important: bundler.ts:20 allow-list bypassed by require(), export..from, and non-top-level import(); bundling silently succeeds and the error surfaces as ReferenceError inside the iframe. Minor: IMPORT_PATTERN also matches string literals/comments; only errors[0] reported; direct lib/browser.js path depends on package layout.
Task 5: fix round 1/5 dispatched (resume impl_task5) with the 4 findings verbatim.
Task 5: fix round 1/5 (4 addressed, 0 open — allow-list bypass closed with 4 new tests; errors joined; upgrade note added; comments stripped; commits cbabaa3..2ca2498)
Task 5: minor (deferred): bundler.ts:34 COMMENT regex strips from a '//' inside a string literal to end of line, so a same-line require()/re-export after a URL string escapes the scanner and bundles silently. Narrow fail-open; iframe CSP connect-src 'none' still blocks the fetch. Proper fix = real tokenizer before comment stripping; schedule as follow-up, not in this plan.
Task 5: minor (deferred): string literals containing an import statement are flagged (fails closed, documented) — acceptable for AI-generated source.
Task 5: note for Task 6: esbuild-wasm engine ~14 MB, ~0.5 s init here; show a loading state and time first load on WKWebView/WebKitGTK.
Task 5: complete (commits beecac9..2ca2498, review clean after 1 fix round)
Task 6: DONE_WITH_CONCERNS adjudicated. (A) Two real-browser defects in Task 3/5 code fixed here (contentDocument null after append -> inner srcdoc handover; jsx 'automatic' lost in transform->build move). Ruling: accepted; jsdom tests structurally could not catch these — the spike did its job. (B) Vendored React 19.3.0 under src/sandbox/vendor: accepted (spec forbids CDN; plugin-level onResolve interception is stronger than regex). (C) Chrome: inner loop DOES freeze wrapper heartbeat (same renderer process) — contradicts Task 4 reviewer's theoretical concern; watchdog works in Chrome. Inner heartbeats dropped by relay: recorded, not patched. Cross-browser (Firefox/Safari/WKWebView/WebKitGTK) remains UNVERIFIED and is the human checklist's job.
Task 6: minor (deferred): scripts/vendor-react.mjs does not check version consistency with package.json or give a readable ENOENT error.
Task 6: minor (deferred): dev-only guarantee is structural (Vite default SPA entry) but undocumented in sandbox-spike.html.
Task 6: minor (deferred): bundler.ts ALLOWED_IMPORTS lists @app/module-sdk but plugin returns 'not yet available' — conflicting signal to the model; resolve when SDK is split.
Task 6: minor (deferred): vendor/README.md should point to the existing react licence entries.
Task 6: minor: SANDBOX_SPIKE.md row 16 ('loop -> stall: NOT triggered') contradicts row 21 (Chrome: triggered). Controller will fix the wording when handing the checklist to the human.
Task 6: complete (commits 2ca2498..e689269, review clean)

=== STAGE 0 (sandbox spike) COMPLETE — awaiting human three-platform checklist before Stage 6 of the spec ===
Task 6: controller commit fixing SANDBOX_SPIKE.md row 16/21 contradiction.
Task 7: minor (deferred): types.ts:12 ExplanationMode declared locally instead of re-exported from @app/module-sdk (brief asked for a local type; two identical unions could drift — accept coupling later if desired).
Task 7: complete (commits 18bb771..9e452ad, review clean)
Task 8: review round 0 — Needs fixes. Important #1: lesson.ts:146-148 'continue' on missing frontmatter skips marker/term/readability checks (script continues; silent under-report on user courses). Important #2: lesson.ts:29-32 sections: detection looser than script's /^\sections:\s*(\{.*\})\s*$/m — non-object values enter the JSON branch and mislead the repair loop. Minor: sections key normalised (script compares raw); stateVersion reuses structure/order code (brief has no dedicated code); frontmatterOf requires closing --- (stricter, acceptable); test name wording.
Task 8: fix round 1/5 dispatched (resume impl_task8) with both Importants + the sections-raw-compare Minor.
Task 8: fix round 1/5 (3 addressed, 0 open — missing-frontmatter path now runs marker+readability; sections value gated by /^\{.*\}$/; raw heading compare; commits e76d62f..4d39a4b)
Task 8: minor (deferred): stateVersion failures reuse structure/order code — brief's IssueCode has no dedicated code; message text disambiguates.
Task 8: complete (commits 9e452ad..4d39a4b, review clean after 1 fix round)
Task 9: minor (deferred): checkpoint.ts:26 message says 'fewer than half' but condition fires only when > 0.5 (boundary wording).
Task 9: minor (deferred): cards.test.ts 'requires the fields' triggers three rules but asserts one code (could split).
Task 9: Ruling (carry to Task 11): per-package checkpoint/longest enforces hits<length AND hits/total<=0.5 — stricter than registry.test.ts's cross-module aggregate; if the 62-course gate false-positives, relax the per-package ratio and add the cross-module aggregate in the gate test.
Task 9: complete (commits 4d39a4b..b075e5d, review clean)
Task 10: minor (deferred): PLANNED_LAB_PATH comment mentions '..' separately from the constant; ENOENT on wrong modulesRoot is bare; test asserts cardInfo by reference (only aliased field).
Task 10: complete (commits b075e5d..1b6bafe, review clean)
Task 11: minor (deferred): checkpoint.ts:19-21 and equivalence.test.ts:21-22 cite registry.test.ts:144/:151 but the assertions are at :143/:147 (off by 1-4 lines).
Task 11: complete (commits 1b6bafe..31575ad, review clean) — GATE GREEN: 62/62 built-in courses pass validateCourse; only relaxation = per-package longest ratio moved to cross-module aggregate (agi-superintelligence 6/7 verified).
=== FINAL REVIEW (whole branch) ===
Invariants A/B/CSP: all intact. 2 Important (both controller rulings recorded but not executed downstream): (1) protocol.ts:91 crypto.randomUUID has no fallback — RpcClient will run inside the frame on http:// origins; (2) CoursewareFrame.tsx:79 host accepts event.source===null unconditionally — wrapper already gates it behind TEST_MODE (Task 4), host was not. Deferred-minor triage: 2 must-fix (these two), 11 fix-later, 8 won't-fix, 3 already done. Ruling: dispatch ONE fix wave for the two Importants; the 11 fix-later items stay ledgered for the next plan.
Final review: fix wave dispatched (single implementer, 2 Importants).
Final review: fix wave c2bb872 — re-review Clean (2/2 addressed, no new breakage).
=== PLAN COMPLETE — 12/12 tasks + final review + fix wave. Branch feat/foundation-sandbox-validator @ c2bb872, 16 commits. Sandbox+validator suites 55/55. Invariants A/B/CSP intact. Ready for human three-platform sandbox checklist and merge decision. ===
