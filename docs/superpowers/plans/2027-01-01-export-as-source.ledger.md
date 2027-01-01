# SDD ledger — plan: docs/superpowers/plans/2027-01-01-export-as-source.md

Spec: docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md §5.8, §11
Worktree: F:\WorkSpace\Projects\AILearningGuide-stage6  branch feat/export-as-source  base main@fff5052
Model policy: inherit directly; parallel implementers where file sets are disjoint.

## Baseline (before Task 1) — fff5052
Stages 0-5C merged; CI green on main (Rust 33/33). Known baseline = 3 platform-sensitive files (ci.yml runs them informationally).

## Pre-flight
| Item | Finding |
|---|---|
| check-modules regexes | depend on CANONICAL field order + double-quoted literals; extractors shared via scripts/lib/module-source.mjs (Task 1) |
| compiler location | scripts/lib/compile-course.mjs (plain ESM) + a typed .d.ts — the lab-surfaces.mjs precedent; both CLI and app import one implementation |
| Explore.tsx | imports lab.source.ts via ?raw; renders through UserExplore/CoursewareFrame — nothing generated executes at build time |
| id/order on export | id = module-<order>-<slug>; --order required; NEXT_STEPS.md documents progress does not migrate |

## Execution order
1 -> 2 -> 3 -> 4.

## Progress
Task 1: minor (deferred): the glossary-term regex stayed at its call site in check-modules.mjs:132 (a second copy of module-source.mjs:92 — export glossaryTermsOf and use it in both); unescapeQuoted is a copy of a private fn in search-documents.mjs (export + re-export instead); one 200-char import line.
Task 1: complete (commits fff5052..58889d8, review clean — zero drift, check-modules byte-identical).
Task 2: minor (deferred): lessonSource strips LF frontmatter only (CRLF would double the block — the gate rejects CRLF anyway); tagline === title (CoursePackage has no tagline; read OutlineData.tagline when 5B adds it); glossary keys unquoted vs the hand-written quoted form; the card-info bullet-count test reuses one global count per field.
Task 2: complete (commits 58889d8..b184135, review clean — every extractor round-trips the compiled output).
Task 3: DONE_WITH_CONCERNS (7/7) — REAL GAP FOUND: the compiler puts LabSurface labels in lab.source.ts (?raw), but collectModuleLabels (scripts/lib/lab-surfaces.mjs) and effectiveLabSource (src/lib/course-validator/builtin-adapter.ts) scan only Explore.tsx, so check-modules would reject an exported course as cards/orphan. Fix: add the './lab.source.ts?raw' delegation branch to BOTH scanners (the PlannedLab precedent). The round-trip test pins the gap (exact cards/orphan) and proves [] once fixed.
Task 3: fix round 1/5 dispatched (fresh implementer; the scanner files belong to no task in this plan).
Task 4: minor (deferred): --out default resolves against CWD not the repo root (anchor the default to root; explicit --out stays CWD-relative); docs show only the macOS --course path; revokeObjectURL after 1s (Safari slow-download edge).
Task 4: complete (commits b184135..34fed99, review clean).
Scanner fix ba72e79 — re-review Clean (both scanners, same precedence, regex matches the wrapper; 62 built-ins byte-identical; round-trip asserts []). Task 3: complete (commits b184135..ba72e79 after 1 fix round).
=== ALL 4 TASKS COMPLETE — final whole-branch review next ===
=== FINAL REVIEW === Invariants intact (gates unmodified, round-trip proof, scanner parity, no build exec, Invariant A). 0 Critical, 0 Important, 5 Minor. Triage: 0 must-fix, 6 fix-later, 4 won't-fix. === STAGE 6 COMPLETE — branch feat/export-as-source @ ba72e79, 5 commits. ===
