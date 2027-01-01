# Stage 6: Export a Course as Source — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a validated `CoursePackage` (a user course from Stage 5C) into a real `src/modules/<slug>/` folder whose files pass `npm run check` unchanged — so a good AI-built course can become an official built-in course through the project's own gates, not around them.

**Architecture:** A pure TS compiler `compileCourse(pkg, options) → Record<path, string>` emits the seven files a module needs, in the exact shapes `check-modules.mjs`'s regexes and `registry.ts`'s glob require: `module.ts` (literal fields in the canonical order), `content/{simple,plain,standard}.mdx` (the package's markdown with frontmatter rebuilt to match `terms`), `card-info.ts`, `scenes.ts` (empty — user courses carry no scenes), `Explore.tsx` (a thin wrapper that renders the lab through the stage-5B sandbox: `import labSource from "./lab.source.ts?raw"` — Vite `?raw` keeps the AI-authored TSX as a string, so nothing generated is executed at build time and the stage-0 sandbox stays the only execution path), `assets.json` (`{"assets":[]}`), and `lab.source.ts` (the raw TSX). The compiler is verified by a round-trip test: compile → write to a temp dir → run the SAME regex extractors `check-modules.mjs` uses (extracted into a shared helper) → `toPackage` the result → `validateCourse` is `[]`. A CLI `scripts/export-course.mjs` writes the folder for a human to commit; a Settings button downloads the same files as a zip.

**Tech Stack:** TypeScript, the stage-1 validator + `check-modules.mjs` extractors (shared via a new `scripts/lib/module-source.mjs`), Vitest, `jszip` (already a dep).

**Spec:** `docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md` §5.8 (export as source), §11 (rulings: `id` export form `module-<order>-<slug>`, `order` assigned by a human, progress does not migrate).

## Global Constraints

• **The output must pass the UNMODIFIED gates**: `check-modules.mjs`, `readability.mjs --check`, `registry.test.ts`, `card-info.test.ts`, `scenes.test.ts` (an empty `scenes.ts` is valid), `index:search`. No gate is relaxed for generated source.
• **Nothing generated executes at build time**: `Explore.tsx` imports the lab as a string (`?raw`) and renders it through `CoursewareFrame` via the stage-5B `bundleJsx`. The exporter never emits a static `import` of generated TSX.
• **Canonical field order in `module.ts`** (the regexes depend on it): `id, slug, formerSlugs?, title, group, order, icon, accent, prerequisites, estimatedMinutes, steps, stepInstructions, stateVersion, tagline, objectives, glossary, references?, checkpoint, initialState, Explore, serializeState, hydrateState`. Strings are double-quoted literals (the `countStrings` helper counts `"`), arrays are multi-line, `checkpoint` is a list with `prompt` FIRST in each object.
• **Frontmatter parity**: each `.mdx` carries `objectives` and `terms` as one-line JSON arrays matching the module's `objectives` and `glossary.map(term)` exactly — the same `terms` in all three.
• **`id`/`order` on export** (spec §11): the exporter rewrites `id` to `module-<order>-<slug>` and emits `order` as a placeholder the human assigns (`NEXT_STEPS.md`); `check-modules` requires `order ≥ 1` unique, so the exporter takes `--order <n>` and refuses to write without it. Progress does NOT migrate (documented in `NEXT_STEPS.md`).
• **The exported course is a built-in**: `source: "builtin"`, `group` must be one of the seven real groups (a `mine` course is exported INTO a group the human chooses via `--group`).
• Invariant A applies to the OUTPUT only after a human commits it; the exporter itself never touches `src/modules/` unless run with `--write` (the default is `--dry-run` printing the file list).
• TypeScript strict; `npm run typecheck` green at every commit.

## Review Focus

1. **A generated `module.ts` whose `stepInstructions` has a trailing comma** — expected: `countStrings` still equals `steps.length`; the regex `/\bstepInstructions:\s*\[([\s\S]*?)\],\s*stateVersion:/` matches; `check-modules` passes. Pinned in Task 2 (`emits module.ts in the canonical shape`).
2. **A glossary term containing a double quote** — expected: JSON-escaped in `module.ts` and in the `terms` frontmatter; the regex-extracted `terms` equals the glossary. Pinned in Task 2 (`escapes quotes in glossary terms`).
3. **A `simple.mdx` with a 22-word sentence** — expected: `readability --check` fails on the OUTPUT, so the exporter refuses (`validateCourse` already blocks it before compile — but the round-trip test proves the compiled markdown is byte-equal to the package's). Pinned in Task 3 (`round-trips markdown byte-for-byte`).
4. **A `card-info.ts` whose `limits` lack `In general: `** — expected: `check-modules` fails on the output; the exporter's pre-check (`validateCourse`) blocks it first. Pinned in Task 3.
5. **Exporting a course whose `slug` collides with an existing module folder** — expected: the CLI refuses (`--force` required, off by default). Pinned in Task 4.

---

## File Structure

• `scripts/lib/module-source.mjs` — the regex extractors `check-modules.mjs` uses today (`moduleId`, `moduleSlug`, `moduleOrder`, `stepsAndInstructions`, `objectivesAndGlossary`, `checkpointBlock`, `cardInfoDeclarations`), extracted so the compiler's round-trip test uses the SAME code. `check-modules.mjs` imports from it (behaviour unchanged).
• `src/user-courses/compile/compile-course.ts` — `compileCourse(pkg, { id, order, group, icon?, accent? }) → Record<string, string>`; the single source of truth for file shapes.
• `src/user-courses/compile/format.ts` — `tsString(value)`, `tsArray(items)`, `tsObject(fields, order)`, `jsonLine(value)` helpers; each pinned by a test.
• `src/user-courses/compile/compile-course.test.ts` — shape tests + the round-trip (`compile → extractors → toPackage → validateCourse []`).
• `src/user-courses/compile/explore-template.ts` — the `Explore.tsx` text (a constant with the `?raw` import and `CoursewareFrame`).
• `scripts/export-course.mjs` — CLI: `--course <id> --order <n> --group <g> [--out <dir>] [--write]`; default dry-run; `--zip <path>` for a zip.
• `src/user-courses/ui/ExportSourceButton.tsx` — Settings "My courses" row action that compiles and downloads the zip.
• `docs/EXPORTING_A_COURSE.md` — the human procedure (`export-course.mjs` → review → assign `order` → `npm run check` → commit).

---

### Task 1: Shared source extractors (no behaviour change)

**Files:** `scripts/lib/module-source.mjs` (new), `scripts/check-modules.mjs` (import from it; zero logic change), `scripts/lib/module-source.test.mjs`? — NO: tests live under `src/`; put the extractor tests in `src/user-courses/compile/extractors.test.ts` (Task 2 uses them).

**Interfaces:** export `moduleId(source)`, `moduleSlug(source)`, `moduleOrder(source)`, `moduleStateVersion(source)`, `stepsAndInstructions(source) → { steps: string[]; instructions: string[] }` (using the SAME two regexes and `countStrings`), `objectivesAndGlossary(source)`, `checkpointBlock(source)`, `cardInfoDeclarations(source)`. Move the regexes VERBATIM; `check-modules.mjs` calls them. Run `npm run check:modules` — must print the same `Validated 62 modules … 301 explained lab cards.`

- [ ] Commit `refactor(scripts): extract the module-source regexes into a shared helper`.

### Task 2: `format.ts` + `compileCourse` shape

**Files:** `src/user-courses/compile/format.ts`, `compile-course.ts`, `explore-template.ts`, `compile-course.test.ts`

**Interfaces:**
• `tsString(v: string): string` — JSON.stringify (double quotes, escapes `"`/`\`/newlines as `\n`).
• `tsArray(items: string[], indent = 4): string` — one item per line, trailing comma on the last item BEFORE the closing bracket on its own line (`[\n    "a",\n    "b",\n  ]`) — the regexes tolerate this; `countStrings` counts exactly the items.
• `compileCourse(pkg, opts)` → `{ "module.ts", "Explore.tsx", "card-info.ts", "scenes.ts", "assets.json", "lab.source.ts", "content/simple.mdx", "content/plain.mdx", "content/standard.mdx" }`.
• `module.ts` emitted in the canonical order with `checkpoint` objects having `prompt` first; `initialState: {}`; `Explore` imported from `./Explore`; `serializeState`/`hydrateState` as the stage-5B `UserExplore`-compatible defaults.
• `Explore.tsx` = the template: `import labSource from "./lab.source.ts?raw"; import { UserExplore } from "@app/user-courses/UserExplore"; export default function Explore(props) { return <UserExplore source={labSource} {...props} />; }` — confirm `UserExplore`'s props match `ModuleContext`.
• `card-info.ts` = `const cardInfo: ModuleCardInfo = {…}; export default cardInfo;` with each entry's fields in the order `title, summary, whatYouSee, howItWorks, controls?, notice?, limits` and every bullet a `tsString` on its own line at 6-space indent (the `^ {6}"` regex counts them).
• `scenes.ts` = `import type { LabScene } from "@app/module-sdk";\nconst scenes: LabScene[] = [];\nexport default scenes;`.
• MDX = the package's markdown with the frontmatter REBUILT: `objectives: <json>`, `terms: <json>` (one-line JSON arrays) — but the body byte-identical to the package's body.

- [ ] Tests: `tsString` escapes; `tsArray` shape; `compileCourse` emits all nine files; `module.ts` matches EVERY extractor (`moduleId` === opts.id, `moduleOrder` === opts.order, `stepsAndInstructions` round-trips, `objectivesAndGlossary` round-trips, `checkpointBlock` has ≥ 3 with `prompt` first); `card-info.ts` declarations count === `Object.keys(pkg.cardInfo).length`; the three MDX `terms` lines are identical and equal the glossary. RED → GREEN.
- [ ] Commit `feat(user-courses): compile a course package into module source files`.

### Task 3: Round-trip through the real gates

**Files:** `src/user-courses/compile/round-trip.test.ts`

**Interfaces:** the test writes the compiled files to a temp dir shaped like `src/modules/<slug>/`, then (a) runs the extractors on `module.ts` + `card-info.ts` and rebuilds a `CoursePackage` via the stage-1 `toPackage`-equivalent for built-ins (adapt `builtin-adapter.ts`'s `toPackage` — it reads from disk, so point it at the temp dir), (b) asserts `validateCourse(pkg2)` is `[]`, (c) asserts each MDX body (after the frontmatter) is byte-identical to the package's `content[mode]` body, (d) runs `labSurfaceLabels` on `lab.source.ts` and asserts every label has a `cardInfo` entry. Use the stage-5B e2e fixture as the input package.

- [ ] Tests: round-trip `validateCourse` `[]`; MDX bodies byte-equal; card-info coverage from the compiled `lab.source.ts`. RED → GREEN.
- [ ] Commit `test(user-courses): compiled source round-trips through the validator and extractors`.

### Task 4: CLI + Settings button

**Files:** `scripts/export-course.mjs`, `src/user-courses/ui/ExportSourceButton.tsx` (+ test), `docs/EXPORTING_A_COURSE.md`; `package.json` script `export:course`.

**Interfaces:**
• CLI: `node scripts/export-course.mjs --course <id> --order <n> --group <groupId> [--out src/modules] [--write] [--zip <path>]`. Reads the course from the Desktop file store (or `--json <path>` for a `course.json` on disk — needed on Web/CI); default DRY-RUN prints the file list and the first line of each; `--write` refuses if `src/modules/<slug>/` exists without `--force`; writes `NEXT_STEPS.md` beside the folder (`assign order`, `npm run check`, `progress does not migrate`). The CLI cannot import TS — so `compileCourse` must ALSO be reachable from Node: either (a) compile via `tsx`/`ts-node`? Not a dep — prefer (b) a tiny `scripts/lib/compile-course.mjs` that `import()`s the BUILT `compile-course.js`? There is no build step for scripts. **Decision:** put the pure compiler in `scripts/lib/compile-course.mjs` (plain ESM, no TS), and have `src/user-courses/compile/compile-course.ts` be a thin typed re-export of it (`export * from "../../../scripts/lib/compile-course.mjs"` with a `.d.ts`) — the SAME pattern `lab-surfaces.mjs` already uses. The tests then import the `.mjs` and the types come from the `.d.ts`. Adjust Task 2's file paths accordingly.
• Settings button: "Export as source" per course row → compiles with a dialog asking `order` + `group` → downloads a zip (reuse `jszip`) containing the nine files + `NEXT_STEPS.md`.
• `docs/EXPORTING_A_COURSE.md` — the procedure.

- [ ] Tests: CLI dry-run prints the list; `--write` refuses an existing folder; `--zip` produces a zip with all files; the button downloads a zip (jsdom: assert `URL.createObjectURL` called with a Blob). RED → GREEN.
- [ ] Commit `feat(user-courses): export-course CLI and Settings export button`.

---

## Self-Review Notes

• Spec coverage: §5.8 (compile to `src/modules/<slug>/`, run `npm run check`) — Tasks 2–4; §11 rulings (`id` form, human-assigned `order`, progress not migrating) — Task 4's `NEXT_STEPS.md`.
• The compiler lives in `scripts/lib/` as plain ESM so BOTH the Node CLI and the TS app import one implementation (the `lab-surfaces.mjs` precedent) — decided here so Task 2 does not discover it late.
• `Explore.tsx` keeps the AI-authored TSX as a `?raw` string rendered through the sandbox — the "nothing generated executes at build time" constraint is structural.
• The round-trip test (Task 3) is the plan's proof: the compiled output is re-read by the SAME regexes `check-modules.mjs` uses and re-validated by the SAME validator — not a parallel check.
