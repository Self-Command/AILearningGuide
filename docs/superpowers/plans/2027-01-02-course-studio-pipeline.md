# Stage 5B: Course Studio — Generation Pipeline — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user describe a course in the chat panel and have the model build it through the project's own course rules — outline → research → content → lab → checkpoint — with the stage-1 validator as the gate, two human confirmation points, reference verification, and the stage-0 sandbox rendering the generated lab. The output is a `CoursePackage` that passes `validateCourse` with zero issues, ready for stage 5C to install.

**Architecture:** The pipeline is a pure TS state machine (`src/course-studio/pipeline.ts`) over a `StudioState` with one step per stage; each step calls the model with a Zod schema via `generateText({ output: Output.object({ schema }) })`, validates the result with `validateCourse` (stage 1) plus step-local rules, and on failure feeds the issue list back for ≤ 2 repair rounds before parking as `needs-human`. Structured output uses the capability ladder already probed in stage 3 (strict → schema → json-object → none; the last falls back to a JSON-in-markdown parse). Content is generated per section per mode so a failure redoes one section, not the course. Reference verification calls Crossref → Semantic Scholar → OpenAlex (Web direct; Desktop via the existing `fetch` — no Rust change). The lab is React/JSX bundled by the stage-0 `bundleJsx` and previewed in `CoursewareFrame`; `card-info` labels are scanned from the generated source with the stage-1 `labSurfaceLabels`. Studio state lives in a Zustand store (not persisted until install); the model comes from the user's `generate` slot (any provider — the user chooses).

**Tech Stack:** AI SDK v7 (`generateText`, `Output.object`, `jsonSchema`), `zod@4`, stage-1 `validateCourse`, stage-0 `bundleJsx`/`CoursewareFrame`, stage-3 `providerConfigStore`/`buildModel`/`secretStore`, `react-markdown` (preview of lessons).

**Spec:** `docs/superpowers/specs/2026-12-31-ai-guide-and-course-studio-design.md` §5.2 (pipeline), §5.3 (validator gate), §5.4 (sandbox), §6.4 (studio UI), §11 (rulings: two confirmation points; references verified not deleted; a user course is data not code).

## Global Constraints

• **Invariant B is the gate**: every step's output must pass `validateCourse` (or the step-local subset) with ZERO issues before the pipeline advances; a failure never installs. The validator is never weakened for generated courses.
• **Two human confirmation points**: after Outline (A) and after the full preview (B). The pipeline cannot advance past A or install without an explicit user action.
• **References are verified, never invented**: every reference must resolve via Crossref/Semantic Scholar/OpenAlex (or be marked `unverified` and shown red); the pipeline never deletes an unverified entry silently — the user decides.
• **The lab is data, not code execution in the host**: generated JSX is bundled by `bundleJsx` and runs ONLY inside `CoursewareFrame` (the stage-0 double-srcdoc sandbox). No `eval`, no host-side execution.
• **Per-step model calls are idempotent and resumable**: each step writes its output to `StudioState`; "regenerate section" reruns only that step.
• **User-chosen model**: the `generate` slot supplies the model; no provider is assumed. Capability probing (stage 3) decides the structured-output rung; the pipeline records which rung was used in the provenance.
• **No Rust changes** in this plan. Invariant A: no `src/modules/` change. Platform boundary unchanged.
• TypeScript strict; `npm run typecheck` green at every commit; Vitest includes `src/**/*.test.ts(x)`.

## Review Focus

1. **The model returns a course whose `simple.mdx` has one 22-word sentence** — expected: `validateCourse` flags `lesson/readability`; the pipeline sends that issue back; the repaired section passes; the course never advances with the issue. Pinned in Task 4 (`repairs a readability failure before advancing`).
2. **The model invents a reference with a plausible DOI that does not exist** — expected: Crossref 404 → Semantic Scholar title search → no match → marked `unverified`, shown red in the review panel; NOT deleted, NOT installed as verified. Pinned in Task 5 (`marks an unmatched reference unverified and keeps it`).
3. **The generated JSX fails to bundle (syntax error)** — expected: the lab step parks with the bundler's error text (line:col) fed back for one repair round; the preview shows the error, not a blank frame. Pinned in Task 6 (`feeds a bundler error back once, then parks`).
4. **The user's model does not support structured output (rung `none`)** — expected: the pipeline falls back to a JSON-in-markdown parse with the same Zod validation; a non-JSON reply is a repairable failure, not a crash. Pinned in Task 2 (`falls back to a markdown JSON parse on the none rung`).
5. **A `needs-human` park at step Outline** — expected: the UI shows the issues and offers "Edit outline" / "Regenerate"; nothing downstream runs. Pinned in Task 7 (`parks at outline and offers edit or regenerate`).

---

## File Structure

• `src/course-studio/types.ts` — `StudioStep`, `StudioState`, `StepStatus`, `Provenance`, `ReferenceVerification`.
• `src/course-studio/schemas.ts` — Zod schemas per step: `OutlineSchema`, `ReferencesSchema`, `SectionSchema`, `LabSchema`, `CheckpointSchema`; each mirrors the `CoursePackage` fields it fills.
• `src/course-studio/structured.ts` — `generateStructured(model, schema, prompt, rung, repair)`: the ladder + JSON-in-markdown fallback + repair loop (≤ 2).
• `src/course-studio/steps/outline.ts`, `research.ts`, `content.ts`, `lab.ts`, `checkpoint.ts` — one per pipeline stage; each `(state, deps) => Promise<StepResult>`.
• `src/course-studio/pipeline.ts` — `runStep(step, state, deps)`, `advance()`, `confirmA()`, `confirmB()`, `regenerate(section)`.
• `src/course-studio/verify-references.ts` — Crossref/S2/OpenAlex cascade; `fetchFn` injected.
• `src/course-studio/to-package.ts` — `StudioState → CoursePackage` (`source: "user"`, `id: "user-<slug>"`, `order: 1000 + n`, `group: "mine"` — the `mine` group itself is 5C).
• `src/course-studio/prompts.ts` — the per-step prompts; the content prompt embeds the `CONTENT_STYLE_GUIDE` rules (paragraph < 80 words, markers, terms-first-use) as text.
• `src/store/course-studio-store.ts` — Zustand: `state`, `runStep`, `confirm`, `regenerate`, `dismiss`; not persisted until install (5C).
• `src/chat/tools/course-studio-tools.ts` — `course_outline`, `course_build_section`, `course_status` tools so the chat can drive the pipeline (approval-gated like `open_module`).
• `src/course-studio/ui/StudioPanel.tsx`, `OutlineEditor.tsx`, `ReferenceReview.tsx`, `SectionPreview.tsx`, `LabPreview.tsx` — the wizard surfaces; `LessonMarkdown` (react-markdown + remark-frontmatter) renders a section.
• Tests beside each file.

---

## Part A — Schemas and the structured-output ladder (Tasks 1–3)

### Task 1: Studio types and per-step Zod schemas

**Files:** `src/course-studio/types.ts`, `src/course-studio/schemas.ts`, `src/course-studio/schemas.test.ts`

**Interfaces:**
• `StudioStep = "outline" | "research" | "content" | "lab" | "checkpoint"`.
• `StepStatus = "idle" | "running" | "done" | "needs-human" | "error"`.
• `ReferenceVerification = { status: "verified" | "mismatch" | "unverified"; source?: "crossref" | "semantic-scholar" | "openalex"; checkedAt: string }`.
• `StudioReference = Reference & { verification?: ReferenceVerification }` (import `Reference` from `@app/module-sdk`).
• `StudioState = { id; slug; title; step: StudioStep; statuses: Record<StudioStep, StepStatus>; outline?: OutlineData; references: StudioReference[]; sections: Record<ExplanationMode, Record<string, string>>; lab?: { source: string; cardInfo: Record<string, CourseCardInfo> }; checkpoint?: CourseCheckpoint[]; issues: Issue[]; provenance: Provenance; confirmedA: boolean; confirmedB: boolean }`.
• `Provenance = { model: string; provider: string; structuredRung: "strict" | "schema" | "json-object" | "none"; startedAt: string; updatedAt: string; repairRounds: Record<StudioStep, number> }`.
• Schemas (Zod, each `.strict()` where the SDK rung allows): `OutlineSchema = { slug, title, tagline, objectives: string[].min(3).max(6), prerequisites: string[], glossary: { term, definition }[].min(6), steps: string[].min(3), stepInstructions: string[] }` with a `refine` that `stepInstructions.length === steps.length`; `ReferencesSchema = { references: Reference[].min(7).max(15) }`; `SectionSchema = { markdown: string }` (one mode's one section body, frontmatter excluded); `LabSchema = { source: string; cardInfo: Record<string, CourseCardInfo> }`; `CheckpointSchema = { checkpoint: CourseCheckpoint[].min(3) }` with a refine that every `objective` index is `< outline.objectives.length` — the outline is passed as a closure value.
• Export `schemaFor(step)` and `jsonSchemaFor(step)` (via `zod`'s `z.toJSONSchema` for the `none` rung's prompt).

- [ ] Tests: every schema accepts a fixture that mirrors a real built-in course (take `attention`'s module.ts fields) and rejects the failure modes the validator cares about (steps/instructions mismatch; 2 objectives; 6 references; a checkpoint objective index out of range). RED → GREEN.
- [ ] Commit `feat(course-studio): studio types and per-step schemas`.

### Task 2: `generateStructured` — the ladder with repair

**Files:** `src/course-studio/structured.ts`, `src/course-studio/structured.test.ts`

**Interfaces:**
• `generateStructured<T>({ model, schema: ZodType<T>, jsonSchema, system, prompt, rung, maxRepair = 2, signal }): Promise<{ value: T; repairRounds: number; rungUsed }>` — rung `strict` → `generateText({ output: Output.object({ schema }), providerOptions: { openai: { strictJsonSchema: true } } })`; `schema` → same without `strictJsonSchema`; `json-object` → `Output.json()` + Zod `safeParse`; `none` → plain prompt that embeds `jsonSchema` and asks for a ```json fence; extract the first balanced ```json block, `JSON.parse`, `safeParse`. Any Zod failure → format `error.issues` as a bullet list ("path: message") and re-prompt with the previous reply + issues, ≤ `maxRepair`; still failing → throw `StructuredOutputError(issues)`. `signal` aborts.
• The ladder rung comes from `probeCapabilities` (stage 3) — `structuredOutput` maps directly.

- [ ] Tests with a fake model: strict rung returns the object; Zod failure → ONE repair call whose prompt contains the issue path → success; two failures → throws with the issues; `none` rung parses a fenced block; `none` rung with prose around the block; a non-JSON reply on `none` → repair then throw; abort → `AbortError`. RED → GREEN.
- [ ] Commit `feat(course-studio): structured output ladder with repair`.

### Task 3: Prompts

**Files:** `src/course-studio/prompts.ts`, `src/course-studio/prompts.test.ts`

**Interfaces:** `outlinePrompt(brief)`, `researchPrompt(outline, brief)`, `contentPrompt(outline, mode, sectionHeading, styleRules)`, `labPrompt(outline, sdkCatalog)`, `checkpointPrompt(outline)`, `repairPrompt(previous, issues)`. Each returns `{ system, prompt }`. The content prompt embeds the `CONTENT_STYLE_GUIDE` rules as text (short paragraphs, `**Try this:**` / `**A common mix-up:**` for simple+plain, terms-first-use, one number per point) AND the `readability` bands so the model aims at them. The lab prompt lists the SDK primitives by name (`LabSurface`, `RangeControl`, `SegmentedControl`, `LineChart`, `Heatmap`, `ArcDiagram`, `StageFlow`, `PredictCheck`, `GoalMeter`, `StepPager`, `Metric`, `VectorChip`, `FormulaWithValues`) and states the `LabSurface label="…"` ↔ `card-info` contract. Tests pin: the content prompt contains both markers for `simple`/`plain` and neither for `standard`; the lab prompt names every primitive; `repairPrompt` includes every issue string.

- [ ] RED → GREEN; commit `feat(course-studio): per-step prompts embedding the authoring rules`.

---

## Part B — The five steps (Tasks 4–6)

### Task 4: Outline + Research steps

**Files:** `src/course-studio/steps/outline.ts`, `src/course-studio/steps/research.ts`, `src/course-studio/verify-references.ts`, tests.

**Interfaces:**
• `runOutline(state, { model, rung, brief, signal })` → `StepResult<{ outline: OutlineData }>` — calls `generateStructured(OutlineSchema)`; then step-local checks: every `prerequisites[i]` resolves to an existing module id with a lower `order` (read `modulesById` from the registry — read-only) else an issue; slug is kebab-case and not already taken by a built-in or user course. Issues → the pipeline parks.
• `runResearch(state, deps)` → `StepResult<{ references: StudioReference[] }>` — calls `generateStructured(ReferencesSchema)` with a prompt that instructs: "every entry will be verified automatically; never write a DOI you did not see in search results"; then `verifyReferences(refs, fetchFn)` — cascade per ref: if `url` contains a DOI → Crossref `GET https://api.crossref.org/works/<doi>` and compare normalised titles (exact / contains / Jaccard ≥ 0.6) → `verified` or `mismatch`; else Semantic Scholar `GET https://api.semanticscholar.org/graph/v1/paper/search?query=<title>&limit=3` → title match → adopt its DOI/venue → `verified`; else OpenAlex `GET https://api.openalex.org/works?search=<title>&per-page=3` → match → `verified`; else `unverified`. Network failure → `unverified` with `source` undefined (never throws). `fetchFn` injected; 10 s timeout per call.

- [ ] Tests (fake `generateStructured` via a fake model, fake `fetch`): outline with an unknown prerequisite → parks with the issue; outline slug colliding with a built-in → issue; research: DOI verified by Crossref (title match); DOI title mismatch → `mismatch`; no DOI → S2 hit → verified; S2 miss → OpenAlex hit; all miss → `unverified` and KEPT; Crossref network error → `unverified`, no throw. RED → GREEN.
- [ ] Commit `feat(course-studio): outline and research steps with reference verification`.

### Task 5: Content step — per section, per mode, validator-gated

**Files:** `src/course-studio/steps/content.ts`, `src/course-studio/lesson.ts`, tests.

**Interfaces:**
• `runContent(state, deps, { mode, sectionHeading })` → generates ONE section body for ONE mode via `SectionSchema`, writes it into `state.sections[mode][sectionHeading]`, then assembles a candidate lesson (frontmatter + the seven headings with the sections generated so far, placeholders for the rest) and runs ONLY the lesson rules (`lessonIssues` from stage 1) against it; a `lesson/readability` or `lesson/markers` issue → one repair round for THAT section with the issue text; still failing → the section is marked `needs-human` with the issues. `runAllContent(state, deps)` iterates modes × headings (standard first — it has the fewest constraints — then plain, then simple, each seeded with the standard text as reference).
• `lesson.ts`: `assembleLesson(mode, sections, outline)` → the full markdown with frontmatter (`objectives`, `terms`) — the SAME seven headings the built-in courses use (so `validateCourse`'s heading rule passes), or the custom `sections:` shape if the outline declares one (keep to the default seven in this plan).

- [ ] Tests: a 22-word Simple sentence → `lesson/readability` → repair prompt contains the sentence → repaired → passes; `standard` content without markers passes; `plain` missing `**Try this:**` → repair; a section that never passes → `needs-human` with the issue, other sections untouched. RED → GREEN.
- [ ] Commit `feat(course-studio): per-section content generation gated by the lesson rules`.

### Task 6: Lab + Checkpoint steps

**Files:** `src/course-studio/steps/lab.ts`, `src/course-studio/steps/checkpoint.ts`, tests.

**Interfaces:**
• `runLab(state, deps)` → `LabSchema` (source + cardInfo); then `labSurfaceLabels(source)` (stage-1 scanner) — every label MUST have a `cardInfo` entry with both `In this lab: ` and `In general: ` limits (else issue + repair); then `bundleJsx(source)` — a bundler error → ONE repair round with the error text (`line:col`); still failing → `needs-human` with the error. On success the `LabPreview` can render `CoursewareFrame` with the bundled code.
• `runCheckpoint(state, deps)` → `CheckpointSchema`; then `checkpointIssues` (stage 1) — options distinct, no positional refs, `answer` in range, objective coverage — issues → repair ≤ 2 → park.
• Both steps import the stage-1 rule functions directly (`cardIssues`, `checkpointIssues` on a minimal `CoursePackage` assembled from the state so far).

- [ ] Tests: lab source with a `LabSurface label="Heatmap"` and no card-info entry → issue → repair adds it → passes; syntactically broken JSX → bundler error fed back once → fixed → passes; still broken → `needs-human` with `line:col` in the issue; checkpoint with a duplicate option → repair; checkpoint with "all of the above" → repair. RED → GREEN.
- [ ] Commit `feat(course-studio): lab and checkpoint steps gated by the card and checkpoint rules`.

---

## Part C — Pipeline, store, tools (Tasks 7–8)

### Task 7: Pipeline state machine + store

**Files:** `src/course-studio/pipeline.ts`, `src/course-studio/to-package.ts`, `src/store/course-studio-store.ts`, tests.

**Interfaces:**
• `runStep(step, state, deps)` → dispatches to the step module; writes `statuses[step]`; on `needs-human` records `issues`; on `done` advances `step` unless the next step needs confirmation (A after outline, B before install).
• `confirmA(state)` / `confirmB(state)` set the flags; `advance()` refuses to run `research` while `!confirmedA`.
• `regenerate(section)` reruns ONLY that content section (or the whole step for non-content steps) and re-runs `toPackage` validation.
• `toPackage(state)` → `CoursePackage` with `source: "user"`, `id: "user-" + slug`, `order: 1000 + <n>` (n = count of user courses — passed in), `group: "mine"`, `folder: slug`, `content` assembled per mode, `labSource: state.lab.source`, `cardInfo: state.lab.cardInfo`. Then `validateCourse(pkg)` — the FULL gate — before `confirmB` is allowed.
• Store: `useCourseStudioStore` (NOT persisted): `state`, `brief`, `runStep(step)`, `confirmA()`, `confirmB()`, `regenerate(target)`, `dismiss()`, `toPackage()`.

- [ ] Tests: full happy path with fake steps → `validateCourse(toPackage(state))` is `[]`; `advance` past outline without `confirmA` throws; `regenerate("plain/What to notice")` reruns only that section; `toPackage` with an incomplete state → issues. RED → GREEN.
- [ ] Commit `feat(course-studio): pipeline state machine, package assembly and store`.

### Task 8: Chat tools that drive the studio

**Files:** `src/chat/tools/course-studio-tools.ts`, test.

**Interfaces:** `createCourseStudioTools({ store })` → `course_start { brief }` (`needsApproval: false`; creates a studio state, runs outline), `course_status {}` (returns the step statuses + issue count as text), `course_confirm { point: "A" | "B" }` (`needsApproval: true`), `course_regenerate { target }` (`needsApproval: true`). Registered via the global registry (unknown names pass `toolsFor` unfiltered — stage 5A made that work).

- [ ] Tests: `course_start` runs outline and reports; `course_status` reflects a park; `course_confirm` requires approval; `course_regenerate` reruns the target. RED → GREEN.
- [ ] Commit `feat(course-studio): chat tools to start, inspect, confirm and regenerate a course`.

---

## Part D — UI (Tasks 9–10)

### Task 9: Studio panel — outline editor, reference review, section preview

**Files:** `src/course-studio/ui/StudioPanel.tsx`, `OutlineEditor.tsx`, `ReferenceReview.tsx`, `SectionPreview.tsx`, `LessonMarkdown.tsx`, tests; mounted from `ChatPanel` as a tab ("Studio") beside the thread list.

**Interfaces:** `StudioPanel` shows the step tracker (5 steps, status colours), the current step's surface, and the two confirmation buttons. `OutlineEditor` = editable fields for title/objectives/glossary/steps; "Confirm outline" → `confirmA`. `ReferenceReview` lists references with a verified/mismatch/unverified badge (red for unverified) and per-row "Remove" / "Keep". `SectionPreview` renders a mode's assembled lesson through `LessonMarkdown` (`react-markdown` + `remark-gfm` + `remark-frontmatter`; `h2/h3` mapped like the Learn panel so headings are visible) with a per-section "Regenerate". `LessonMarkdown` reuses `GuideMarkdown`'s safe-link rules.

- [ ] Tests: step tracker renders statuses; outline edits update the store; reference badges; section preview renders markdown and its regenerate button calls the store; confirm A disabled while issues exist. RED → GREEN.
- [ ] Commit `feat(course-studio): studio panel with outline, reference and section surfaces`.

### Task 10: Lab preview + end-to-end

**Files:** `src/course-studio/ui/LabPreview.tsx`, `src/course-studio/ui/CheckpointPreview.tsx`, tests; `StudioPanel` wiring.

**Interfaces:** `LabPreview` runs `bundleJsx(state.lab.source)` (memoised) and renders `CoursewareFrame` with the bundled IIFE; a bundler error shows the error text and a "Regenerate lab" button; the card-info coverage is listed (label → ✓/✗). `CheckpointPreview` renders the questions read-only with the answer hidden until "Reveal". End-to-end test: fake model + fake steps → outline → confirm A → research → content (3 modes × 7 sections with fakes) → lab → checkpoint → `toPackage` → `validateCourse` `[]` → confirm B enabled.

- [ ] Tests: lab preview renders the frame on a good bundle; shows the error on a bad one; card-info coverage list; end-to-end happy path. RED → GREEN.
- [ ] Commit `feat(course-studio): lab and checkpoint previews; end-to-end pipeline test`.

---

## Self-Review Notes

• Spec coverage: §5.2 five stages + two confirmation points (Tasks 4–7, 9), §5.3 validator as the gate (Tasks 4–7 — every step calls the stage-1 rule functions; `toPackage` runs the full `validateCourse`), §5.4 sandbox (Task 10 — generated JSX runs only in `CoursewareFrame`), §6.4 wizard + regenerate + provenance (Tasks 7, 9), §11 references verified-not-deleted (Task 4).
• No Rust, no `src/modules/`, no platform-boundary change — the whole stage is app-layer TS over existing seams.
• Model choice is the user's `generate` slot; the capability rung is read from the stage-3 probe and recorded in provenance.
• 5C (install into the registry, `mine` group, search merge, import/export) is deliberately NOT here: this plan ends at a validated `CoursePackage` + `confirmB`.
