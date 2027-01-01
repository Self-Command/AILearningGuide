# SDD ledger — plan: docs/superpowers/plans/2027-01-02-user-courses.md

Spec: docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md §5.7/6.4/6.5/11
Worktree: F:\WorkSpace\Projects\AILearningGuide-stage5c  branch feat/user-courses  base main@d122d97
Model policy: inherit directly; parallel implementers where file sets are disjoint.

## Baseline (before Task 1) — d122d97
npm install OK. Stages 0-5B merged. Known baseline = 8-13 env-bound failures (scenes timeouts fluctuate 2-5 + tiny-lm/embedding/evaluation/neural-networks/optimizers CPU-float/timeout). None touched by this plan (Invariant A: src/modules/*/ untouched; registry.ts gets ONE additive change).

## Pre-flight
| Item | Finding |
|---|---|
| ESM live bindings | VERIFIED: `import { modules }` re-reads the binding; `let modules` + refreshModules() suffices for Sidebar/Home/LearnPanel/BookmarksPanel/App/chat-store. |
| ConnectionsScreen.tsx:16-17 | caches buildGraph(modules) at module scope -> must become useMemo keyed on modulesVersion (Task 2). |
| modulesById/modulesBySlug | `let` Maps reassigned in refreshModules (fewer call-site changes); verify App.tsx reads at call time. |
| "every group has modules" test | `mine` must be allowed empty (Task 2 adjusts that ONE assertion). |
| Rust | additive commands only; cargo check --lib is the ceiling (no MSVC). |
| jszip | new dep -> licences.manual.json entry (Task 6). |

## Execution order
1 || 3 (disjoint) -> 2 -> 4 || 5 -> 6.

## Progress
Task 1: minor (deferred, carry to Task 5): two concurrent installs can take the same ordinal (serialize installs in the panel or derive from the already-fetched list); an indexUserCourse failure leaves the course written but unindexed (surface a 'rebuild search' notice via Task 4's user_index_rebuild); InstallDeps.provenance ergonomics.
Task 1: complete (commits d122d97..daa28c9, review clean)
Task 3: minor (deferred): user_course_write parses JSON before validating the id (both precede filesystem; reorder for efficiency); list_in's Rust-side sort is redundant (TS re-sorts by installedAt); hydrate-before-any-repository-call is an implicit precondition (document in Task 2's JSDoc); nested keyPath package.id is refactor-fragile.
Task 3: complete (commits daa28c9..987cfa4, review clean) — Rust tests written, cargo check green, not executed (no MSVC).
Task 2: minor (deferred): trailing slug-dup check now runs on the merged set (comment still says built-in); user course icon CircleDot equals the fallback (WandSparkles exists and would be distinguishable); wrapLesson ignores the shell's components mapping (LessonMarkdown tags headings itself — document); registry.test.ts hardcodes order 1000.
Task 2: complete (commits 987cfa4..1aad4ac, review clean) — Invariant A verified: glob block byte-unchanged, built-in checks scoped to builtInModules, no module folder touched, 276/276 green.
Task 4: minor (deferred): the Desktop fallback path (packaged index corrupt -> bundledSearch) does not merge user documents; IndexedDocument fields are private (serde-only construction); ExplanationMode imported from two places.
Task 4: complete (commits 1aad4ac..2843056, review clean) — carry to Task 5: invoke user_index_rebuild on Desktop after install/uninstall with allUserSearchDocuments() as payload.
Task 5: fix round 1/5 addressed via Task 6 (index deps wired; panel test asserts indexUserCourse/removeFromIndex are called) — see Task 6 review. Task 5: complete (commits 2843056..d9229af).
Task 6: DONE (transfer 9/9, e2e 1/1 with the real bundler, invariant A intact 450/450, licences green) — also fixed two licence-generator correctness issues (OR alternatives; Zlib inline text). Review dispatched.
Task 6: minor (deferred): import validates twice (acceptable for a 20 MB cap); inlineText checks only that the reference package is installed; reindex() is a full rebuild per install/uninstall (incremental at dozens of courses).
Task 6: complete (commits d9229af..77dc5b4, review clean)
=== ALL 6 TASKS COMPLETE — final whole-branch review next ===
=== FINAL REVIEW === Invariants A / live-binding / hydration / Rust-additive / boundary: all intact. 0 Critical, 0 Important, 5 Minor (all deferred). Triage: 0 must-fix, 8 fix-later, 6 won't-fix. Pre-merge verification: user_courses.rs Rust tests have not run on CI yet (branch-only) — merge via PR so CI runs them first. === STAGE 5C COMPLETE — branch feat/user-courses @ 77dc5b4, 6 commits. ===
