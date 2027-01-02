import type { ExplanationMode } from "@app/lib/course-validator/types";
import { validateCourse } from "@app/lib/course-validator";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { Brief, PromptModule } from "./prompts";
import { GeneratedSectionSchema, jsonSchemaFor } from "./schemas";
import { LESSON_HEADINGS } from "./lesson";
import { runAllContent, runContent } from "./steps/content";
import { runCheckpoint } from "./steps/checkpoint";
import { runLab } from "./steps/lab";
import { runOutline } from "./steps/outline";
import { runResearch } from "./steps/research";
import { toPackage } from "./to-package";
import type { StructuredRung } from "./structured";
import { StructuredOutputError } from "./structured";
import type { StepResult, StudioIssue, StudioState, StudioStep } from "./types";

export const STUDIO_STEPS: ReadonlyArray<StudioStep> = ["outline", "research", "content", "lab", "checkpoint"];
export const SECTION_MODES = ["standard", "plain", "simple"] as const;

export function isSectionModeComplete(state: StudioState, mode: ExplanationMode, heading: string): boolean {
  return state.sectionProgress?.[`${mode}/${heading}`]?.status === "done"
    && GeneratedSectionSchema.safeParse({ markdown: state.sections[mode]?.[heading] }).success;
}

export function isSectionComplete(state: StudioState, heading: string): boolean {
  return SECTION_MODES.every((mode) => isSectionModeComplete(state, mode, heading));
}

export function isContentComplete(state: StudioState): boolean {
  return LESSON_HEADINGS.every((heading) => isSectionComplete(state, heading));
}

/** Derives per-section progress from the stored bodies, for legacy drafts and whole-content runs. */
function derivedSectionProgress(sections: StudioState["sections"]): NonNullable<StudioState["sectionProgress"]> {
  const progress: NonNullable<StudioState["sectionProgress"]> = {};
  for (const heading of LESSON_HEADINGS) {
    for (const mode of SECTION_MODES) {
      const markdown = sections[mode]?.[heading];
      if (GeneratedSectionSchema.safeParse({ markdown }).success) {
        progress[`${mode}/${heading}`] = { status: "done" };
      }
    }
  }
  return progress;
}

export function canValidateCourse(state: StudioState): boolean {
  return (
    Boolean(state.outline && state.confirmedA && state.statuses.research === "done") &&
    STUDIO_STEPS.every((step) => state.statuses[step] === "done") &&
    isContentComplete(state)
  );
}

export function isCourseValidated(state: StudioState): boolean {
  return state.confirmedB && state.issues.length === 0 && canValidateCourse(state);
}

export function recoverStudioDraft(state: StudioState): StudioState {
  const statuses = { ...state.statuses };
  for (const step of STUDIO_STEPS) {
    if (statuses[step] === "running") statuses[step] = "idle";
  }

  let sectionProgress = state.sectionProgress;
  if (!sectionProgress) {
    sectionProgress = derivedSectionProgress(state.sections);
  } else {
    sectionProgress = { ...sectionProgress };
    for (const [key, progress] of Object.entries(sectionProgress)) {
      if (progress.status === "running") {
        sectionProgress[key] = { ...progress, status: "idle" };
      }
      if (progress.status === "done") {
        const [rawMode, ...headingParts] = key.split("/");
        const mode = rawMode as ExplanationMode;
        const heading = headingParts.join("/");
        const knownMode = SECTION_MODES.includes(mode as (typeof SECTION_MODES)[number]);
        if (!knownMode || !LESSON_HEADINGS.includes(heading as (typeof LESSON_HEADINGS)[number]) ||
            !GeneratedSectionSchema.safeParse({ markdown: state.sections[mode]?.[heading] }).success) {
          sectionProgress[key] = { status: "idle" };
        }
      }
    }
  }

  const recovered = { ...state, statuses, sectionProgress };
  if (statuses.content === "done" && !isContentComplete(recovered)) {
    statuses.content = "idle";
  }
  return recovered.confirmedB && !isCourseValidated(recovered)
    ? { ...recovered, confirmedB: false }
    : recovered;
}

export function invalidateAfter(state: StudioState, step: StudioStep): StudioState {
  const next = { ...state, confirmedB: false, statuses: { ...state.statuses } };
  for (const later of STUDIO_STEPS.slice(STUDIO_STEPS.indexOf(step) + 1)) {
    next.statuses[later] = "idle";
    if (later === "research") next.references = [];
    if (later === "content") next.sectionProgress = {};
    if (later === "lab") delete next.lab;
    if (later === "checkpoint") delete next.checkpoint;
  }
  return next;
}

/**
 * `runContent` writes into the `sections` object it is handed (`content.ts` assigns
 * `state.sections[mode][heading]`). The pipeline hands it a copy so the store's state never
 * changes outside `set()`: Zustand's reference equality would miss the mutation, and any
 * "state changes only through set()" logic (diffing, undo, persistence) would be broken.
 */
function copySections(state: StudioState): StudioState["sections"] {
  return {
    simple: { ...state.sections.simple },
    plain: { ...state.sections.plain },
    standard: { ...state.sections.standard },
  };
}

/** Everything a step needs, resolved by the store at call time. The pipeline itself never touches a provider. */
export interface StudioDeps {
  model: LanguageModelV4;
  rung: StructuredRung;
  modules: readonly PromptModule[];
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  brief?: Brief;
  /** Test seam: replaces the real step runners. Production code leaves it undefined. */
  runners?: Partial<Record<StudioStep, StepRunner>>;
  /** Test seam: replaces the per-section content call used by `regenerate`. */
  runSection?: typeof runContent;
}

export type StepRunner = (state: StudioState, deps: StudioDeps) => Promise<StepResult<unknown>>;

const DEFAULT_RUNNERS: Record<StudioStep, StepRunner> = {
  outline: (state, deps) =>
    deps.brief
      ? runOutline(state, { ...deps, brief: deps.brief, modules: deps.modules as never }) as Promise<StepResult<unknown>>
      : Promise.resolve({ ok: false, issues: [{ code: "studio/outline", path: "brief", message: "No brief was given for the course." }] }),
  research: (state, deps) =>
    deps.brief
      ? runResearch(state, { ...deps, brief: deps.brief }) as Promise<StepResult<unknown>>
      : Promise.resolve({ ok: false, issues: [{ code: "studio/outline", path: "brief", message: "No brief was given for the course." }] }),
  content: async (current, deps) => {
    // Section outcomes are keyed "<mode>/<heading>" (ContentState.statuses), which does not fit
    // StudioState's step-keyed `statuses`; the map is local to the run and a parked section is
    // reported through the step's issues.
    const sectionStatuses: Record<string, string> = {};
    await runAllContent({ ...current, statuses: sectionStatuses }, {
      model: deps.model,
      rung: deps.rung,
      signal: deps.signal,
      jsonSchemaFor: () => SECTION_JSON_SCHEMA,
    });
    const parked = Object.entries(sectionStatuses).filter(([, status]) => status === "needs-human");
    if (parked.length > 0) {
      return { ok: false, issues: current.issues.length ? current.issues : [{ code: "lesson/readability" as const, path: "content", message: `${parked.length} section(s) need a person: ${parked.map(([key]) => key).join(", ")}` }] };
    }
    return { ok: true, data: { sections: current.sections } };
  },
  lab: (state, deps) => runLab(state, { model: deps.model, rung: deps.rung, signal: deps.signal ?? new AbortController().signal }) as Promise<StepResult<unknown>>,
  checkpoint: (state, deps) =>
    runCheckpoint(state, { model: deps.model, rung: deps.rung, signal: deps.signal ?? new AbortController().signal }) as Promise<StepResult<unknown>>,
};

/** `SectionSchema` as JSON Schema text for the content step's `none` rung. Serialised once: the schema is a constant. */
const SECTION_JSON_SCHEMA = JSON.stringify(jsonSchemaFor("content"));

export function createStudioState(slug: string, title: string, now = () => new Date().toISOString()): StudioState {
  const at = now();
  return {
    id: `user-${slug}`,
    slug,
    title,
    step: "outline",
    statuses: { outline: "idle", research: "idle", content: "idle", lab: "idle", checkpoint: "idle" },
    references: [],
    sections: { simple: {}, plain: {}, standard: {} },
    issues: [],
    provenance: {
      model: "",
      provider: "",
      structuredRung: "schema",
      startedAt: at,
      updatedAt: at,
      repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
    },
    confirmedA: false,
    confirmedB: false,
  };
}

/** Throws when `step` may not run yet: research needs confirmation A. */
export function advance(step: StudioStep, state: StudioState): void {
  if (step !== "outline" && !state.outline) {
    throw new Error(`Cannot run "${step}" before the outline exists.`);
  }
  if (step === "research" && !state.confirmedA) {
    throw new Error("Confirm the outline before running research.");
  }
}

/**
 * Runs one step and returns the next state. A parked or failed step records its issues and
 * leaves `step` where it was; a finished step records its data and moves on, except that the
 * step after the outline waits for the learner's confirmation.
 */
export async function runStep(step: StudioStep, state: StudioState, deps: StudioDeps): Promise<StudioState> {
  advance(step, state);
  const runner = deps.runners?.[step] ?? DEFAULT_RUNNERS[step];
  // The content step writes into `sections`; hand EVERY runner (default or injected) a copy so
  // the caller's nested object is never mutated. `applyData` carries the copy back on success.
  const running: StudioState = {
    ...state,
    statuses: { ...state.statuses, [step]: "running" },
    issues: [],
    sections: step === "content" ? copySections(state) : state.sections,
  };
  let result: StepResult<unknown>;
  try {
    result = await runner(running, deps);
  } catch (error) {
    if (isStructuredOutputError(error)) {
      const issues: StudioIssue[] = error.issues.map((issue) => ({ code: "studio/schema", path: issue.path, message: issue.message }));
      return { ...running, statuses: { ...running.statuses, [step]: "needs-human" }, issues };
    }
    if (deps.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    return {
      ...running,
      statuses: { ...running.statuses, [step]: "error" },
      issues: [{ code: "studio/provider", path: step, message: error instanceof Error ? error.message : String(error) }],
    };
  }
  if (!result.ok) {
    return { ...running, statuses: { ...running.statuses, [step]: "needs-human" }, issues: result.issues };
  }
  return applyData(step, running, result);
}

function applyData(step: StudioStep, state: StudioState, result: { ok: true; data: unknown; repairRounds?: number }): StudioState {
  const repairRounds = { ...state.provenance.repairRounds, [step]: result.repairRounds ?? state.provenance.repairRounds[step] };
  const provenance = { ...state.provenance, repairRounds, updatedAt: new Date().toISOString() };
  const done = invalidateAfter({ ...state, statuses: { ...state.statuses, [step]: "done" }, provenance }, step);
  const data = result.data as Record<string, unknown> | undefined;
  switch (step) {
    case "outline":
      return { ...done, outline: (data?.outline ?? data) as StudioState["outline"], step: "research", confirmedA: false };
    case "research":
      return { ...done, references: (data?.references ?? []) as StudioState["references"], step: "content" };
    case "content":
      // `state` is `running`, whose `sections` is already the copy the runner wrote into.
      return { ...done, sections: state.sections, sectionProgress: derivedSectionProgress(state.sections), step: "lab" };
    case "lab":
      return data ? { ...done, lab: { source: data.source as string, cardInfo: data.cardInfo as never }, step: "checkpoint" } : { ...done, step: "checkpoint" };
    case "checkpoint":
      return { ...done, checkpoint: (data?.checkpoint ?? []) as StudioState["checkpoint"], step: "checkpoint" };
  }
}

export function confirmA(state: StudioState): StudioState {
  if (!state.outline) throw new Error("Nothing to confirm: the outline has not been generated.");
  return { ...state, confirmedA: true, confirmedB: false };
}

/** Confirmation B is only honest on a course that passes the full validator. */
export function confirmB(state: StudioState, userCourseCount: number): StudioState {
  const issues = validateCourse(toPackage(state, userCourseCount));
  if (issues.length > 0) {
    throw Object.assign(new Error(`The course still has ${issues.length} validator issue(s); fix them before confirming.`), { issues });
  }
  return { ...state, confirmedB: true, issues: [] };
}

/** Reruns one content section (or a whole non-content step) and returns the refreshed state. */
export async function regenerate(
  state: StudioState,
  target: StudioStep | { mode: ExplanationMode; sectionHeading: string },
  deps: StudioDeps,
  options: { note?: string } = {},
): Promise<StudioState> {
  if (typeof target === "string") return runStep(target, state, deps);
  if (!state.outline) throw new Error("Cannot regenerate a section without an outline.");
  const run = deps.runSection ?? runContent;
  const working = { outline: state.outline, sections: copySections(state) };
  const result = await run(
    working,
    { model: deps.model, rung: deps.rung, signal: deps.signal, jsonSchemaFor: () => SECTION_JSON_SCHEMA },
    { ...target, ...(options.note?.trim() ? { note: options.note } : {}) },
  );
  const key = `${target.mode}/${target.sectionHeading}`;
  const updatedAt = new Date().toISOString();
  const remaining = state.issues.filter((issue) => issue.path !== key);
  if (!result.ok) {
    const issues = result.issues.map((issue) => ({ ...issue, path: key }));
    return {
      ...state,
      confirmedB: false,
      issues: [...remaining, ...issues],
      sectionProgress: {
        ...state.sectionProgress,
        [key]: { status: "needs-human", updatedAt, issues, error: issues[0]?.message },
      },
    };
  }
  const repairRounds = {
    ...state.provenance.repairRounds,
    content: state.provenance.repairRounds.content + (result.repairRounds ?? 0),
  };
  return {
    ...invalidateAfter(state, "content"),
    step: "content",
    sections: working.sections,
    issues: remaining,
    sectionProgress: {
      ...state.sectionProgress,
      [key]: { status: "done", updatedAt, repairRounds: result.repairRounds ?? 0 },
    },
    provenance: { ...state.provenance, repairRounds, updatedAt },
  };
}

export function isStructuredOutputError(error: unknown): error is StructuredOutputError {
  return (
    error instanceof StructuredOutputError ||
    (error instanceof Error && error.name === "StructuredOutputError" && Array.isArray((error as { issues?: unknown }).issues))
  );
}
