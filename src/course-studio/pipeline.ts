import type { ExplanationMode, Issue } from "@app/lib/course-validator/types";
import { validateCourse } from "@app/lib/course-validator";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { Brief, PromptModule } from "./prompts";
import { jsonSchemaFor } from "./schemas";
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
    if (error instanceof Error && error.name === "AbortError") throw error;
    return {
      ...running,
      statuses: { ...running.statuses, [step]: "error" },
      issues: [{ code: "studio/schema", path: step, message: error instanceof Error ? error.message : String(error) }],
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
  const done = { ...state, statuses: { ...state.statuses, [step]: "done" as const }, provenance };
  const data = result.data as Record<string, unknown> | undefined;
  switch (step) {
    case "outline":
      return { ...done, outline: (data?.outline ?? data) as StudioState["outline"], step: "research", confirmedA: false };
    case "research":
      return { ...done, references: (data?.references ?? []) as StudioState["references"], step: "content" };
    case "content":
      // `state` is `running`, whose `sections` is already the copy the runner wrote into.
      return { ...done, sections: state.sections, step: "lab" };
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
): Promise<StudioState> {
  if (typeof target === "string") return runStep(target, state, deps);
  if (!state.outline) throw new Error("Cannot regenerate a section without an outline.");
  const run = deps.runSection ?? runContent;
  const working: StudioState = { ...state, sections: copySections(state) };
  const result = await run(
    working,
    { model: deps.model, rung: deps.rung, signal: deps.signal, jsonSchemaFor: () => SECTION_JSON_SCHEMA },
    target,
  );
  if (!result.ok) return { ...state, issues: result.issues };
  return { ...state, sections: working.sections, issues: [] };
}

export function isStructuredOutputError(error: unknown): error is StructuredOutputError {
  return (
    error instanceof StructuredOutputError ||
    (error instanceof Error && error.name === "StructuredOutputError" && Array.isArray((error as { issues?: unknown }).issues))
  );
}
