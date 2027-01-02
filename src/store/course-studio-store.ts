import { create } from "zustand";
import type { ExplanationMode } from "@app/lib/course-validator/types";
import type { Brief } from "@app/course-studio/prompts";
import {
  confirmA,
  confirmB,
  createStudioState,
  regenerate,
  runStep,
  STUDIO_STEPS,
  type StudioDeps,
} from "@app/course-studio/pipeline";
import { toPackage } from "@app/course-studio/to-package";
import { parseRegenerateTarget } from "@app/course-studio/regenerate-target";
import type { StudioState, StudioStep } from "@app/course-studio/types";
import type { OutlineData } from "@app/course-studio/types";
import type { ModelSlot } from "@app/platform/provider-config";
import { buildModel } from "@app/chat/providers/registry";
import { presetById } from "@app/chat/providers/presets";
import { probeCapabilities } from "@app/chat/providers/capabilities";
import { providerConfigStore, secretStore } from "@app/platform";
import { modules } from "@app/modules/registry";
import type { PromptModule } from "@app/course-studio/prompts";

export type RegenerateTarget = StudioStep | { mode: ExplanationMode; sectionHeading: string };

/**
 * Resolves the model deps for one call from the user's `generate` slot: whichever provider and
 * model they picked, probed once for its structured-output rung. The pipeline never sees a
 * provider; this getter is the only place the two meet.
 */
export type StudioDepsGetter = (signal?: AbortSignal) => Promise<StudioDeps>;

let depsOverride: StudioDepsGetter | null = null;

/** Test seam. Production code leaves it null and `defaultDeps` runs. */
export function setStudioDepsForTests(getter: StudioDepsGetter | null) {
  depsOverride = getter;
}

/** One model call may take this long before the step is marked failed instead of waiting forever. */
export const DEFAULT_STEP_TIMEOUT_MS = 5 * 60_000;
/** A step that times out or errors gets this many retries before it is parked. */
export const DEFAULT_STEP_RETRIES = 1;

const DEFAULT_RUNG: StudioDeps["rung"] = "schema";

async function defaultDeps(signal?: AbortSignal, brief?: Brief): Promise<StudioDeps> {
  const config = providerConfigStore();
  const slot = (await config.slotModels()).generate;
  if (!slot) {
    throw new Error("Choose a model for the generate slot in Settings → AI connection before building a course.");
  }
  const providerConfig = await config.get(slot.providerId);
  const secret = await secretStore().get(slot.providerId);
  const model = buildModel(
    { id: slot.providerId, baseUrl: providerConfig?.baseUrl ?? "", model: slot.modelId, enabled: true, extraHeaders: providerConfig?.extraHeaders },
    secret,
  );
  // A never-probed model gets the `schema` rung (the middle of the ladder) unless a probe says
  // otherwise; probing here would add a network round-trip to every course start, so the
  // settings page's "Discover models" remains the place the rung is measured.
  const rung =
    providerConfig?.capabilities?.structuredOutput ??
    presetById(slot.providerId)?.defaultStructuredOutput ??
    DEFAULT_RUNG;
  return {
    model,
    rung,
    modules: modules as unknown as readonly PromptModule[],
    signal,
    brief,
    fetchFn: fetch,
  };
}

interface CourseStudioState {
  state: StudioState | null;
  brief: Brief | null;
  userCourseCount: number;
  busy: boolean;
  error: string | null;
  /** Per-step model-call budget; tests shorten it. */
  stepTimeoutMs: number;
  /** Retries per step after a timeout or transport error. */
  stepRetries: number;
  start(slug: string, title: string, brief: Brief): Promise<void>;
  runStep(step: StudioStep): Promise<void>;
  /**
   * Confirms the outline and builds the rest of the course (research → content → lab →
   * checkpoint). The production run showed that nothing ran those steps after the outline was
   * confirmed, so a course could never reach "Confirm and validate"; the confirmation now IS the
   * build. Resolves when the build stops: every step done, or a step parked with issues.
   */
  confirmA(): Promise<void>;
  /** Runs every step that is not yet done, in order; stops at the first parked step. */
  buildRemaining(): Promise<void>;
  confirmB(): void;
  /** Accepts a step name, a `{ mode, sectionHeading }` object, or the `"<mode>/<heading>"` form the UI emits. */
  regenerate(target: RegenerateTarget | string): Promise<void>;
  dismiss(): void;
  setBrief(brief: Brief): void;
  setUserCourseCount(count: number): void;
  /** Edits the outline in place (the editor's fields); re-confirmation is the user's call. */
  updateOutline(patch: Partial<OutlineData>): void;
  /** Drops one reference by index; an unverified entry is kept until the user removes it. */
  removeReference(index: number): void;
  toPackage(): ReturnType<typeof toPackage> | null;
}

async function depsFor(signal?: AbortSignal): Promise<StudioDeps> {
  const brief = useCourseStudioStore.getState().brief ?? undefined;
  return depsOverride ? depsOverride(signal) : defaultDeps(signal, brief);
}

export const useCourseStudioStore = create<CourseStudioState>()((set, get) => ({
  state: null,
  brief: null,
  userCourseCount: 0,
  busy: false,
  error: null,
  stepTimeoutMs: DEFAULT_STEP_TIMEOUT_MS,
  stepRetries: DEFAULT_STEP_RETRIES,
  start: async (slug, title, brief) => {
    set({ busy: true, error: null, brief });
    try {
      const state = createStudioState(slug, title);
      const next = await runStep("outline", state, await depsFor());
      set({ state: next, busy: false });
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : String(error) });
    }
  },
  runStep: async (step) => {
    const current = get().state;
    if (!current) return;
    set({ busy: true, error: null });
    try {
      const next = await runStep(step, current, await depsFor());
      set({ state: next, busy: false });
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : String(error) });
    }
  },
  confirmA: async () => {
    const current = get().state;
    if (!current) return;
    set({ state: confirmA(current), error: null });
    await get().buildRemaining();
  },
  buildRemaining: async () => {
    let current = get().state;
    if (!current) return;
    console.info(`[studio] building from step "${current.step}"; confirmedA=${current.confirmedA}`);
    set({ busy: true, error: null });
    try {
      for (const step of STUDIO_STEPS) {
        current = get().state;
        if (!current || current.statuses[step] === "done") continue;
        console.info(`[studio] step "${step}" starting (attempt budget ${get().stepRetries + 1})`);
        // Show the step as running the moment it starts: `runStep` only writes its result
        // when the model answers, so without this a slow call leaves the tracker on `idle`.
        set({ state: { ...current, statuses: { ...current.statuses, [step]: "running" }, issues: [] } });
        current = get().state;
        if (!current) break;
        // A vendor that never answers must not leave the build hanging: abort the call and
        // park the step with a message the learner can act on.
        let next: StudioState | undefined;
        const attempts = Math.max(1, get().stepRetries + 1);
        let lastIssues: StudioState["issues"] = [];
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
          const controller = new AbortController();
          const budget = get().stepTimeoutMs;
          const timer = setTimeout(() => controller.abort(new Error(`Step "${step}" timed out after ${Math.round(budget / 1000)} seconds.`)), budget);
          try {
            next = await runStep(step, current, await depsFor(controller.signal));
            lastIssues = [];
            break;
          } catch (error) {
            if (!(error instanceof Error && error.name === "AbortError")) throw error;
            const reason = controller.signal.reason instanceof Error ? controller.signal.reason.message : `Step "${step}" timed out.`;
            lastIssues = [{ code: "studio/timeout" as const, path: step, message: reason }];
            // A retry gets a fresh attempt at the same step; the last one is parked below.
          } finally {
            clearTimeout(timer);
          }
        }
        if (!next) {
          next = { ...current, statuses: { ...current.statuses, [step]: "error" }, issues: lastIssues };
        }
        set({ state: next });
        console.info(`[studio] step "${step}" finished as ${next.statuses[step]}`);
        if (next.statuses[step] !== "done") break;
      }
      set({ busy: false });
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : String(error) });
    }
  },
  confirmB: () => {
    const current = get().state;
    if (!current) return;
    set({ state: confirmB(current, get().userCourseCount) });
  },
  regenerate: async (target) => {
    const current = get().state;
    if (!current) return;
    // The UI hands over "<mode>/<heading>"; the pipeline would read that as a STEP name. Parse here so
    // every caller (UI, chat tool, tests) reaches the pipeline with the same resolved target.
    const resolved =
      typeof target === "string" ? parseRegenerateTarget(target) : target;
    if (!resolved) {
      set({ error: `Unknown regenerate target "${target}". Use a step name or "<mode>/<heading>".` });
      return;
    }
    set({ busy: true, error: null });
    try {
      const next = await regenerate(current, resolved, await depsFor());
      set({ state: next, busy: false });
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : String(error) });
    }
  },
  dismiss: () => set({ state: null, brief: null, error: null, busy: false }),
  setBrief: (brief) => set({ brief }),
  setUserCourseCount: (userCourseCount) => set({ userCourseCount }),
  updateOutline: (patch) =>
    set((state) => {
      if (!state.state?.outline) return state;
      return {
        state: { ...state.state, outline: { ...state.state.outline, ...patch }, confirmedA: false },
      };
    }),
  removeReference: (index) =>
    set((state) => {
      if (!state.state) return state;
      const references = state.state.references.filter((_, position) => position !== index);
      return { state: { ...state.state, references, confirmedA: false } };
    }),
  toPackage: () => {
    const current = get().state;
    return current ? toPackage(current, get().userCourseCount) : null;
  },
}));
