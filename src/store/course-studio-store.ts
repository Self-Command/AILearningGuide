import { create } from "zustand";
import { openDB } from "idb";
import type { ExplanationMode } from "@app/lib/course-validator/types";
import type { Brief } from "@app/course-studio/prompts";
import {
  confirmA,
  confirmB,
  createStudioState,
  invalidateAfter,
  isContentComplete,
  isSectionModeComplete,
  recoverStudioDraft,
  regenerate,
  runStep,
  SECTION_MODES,
  STUDIO_STEPS,
  type StudioDeps,
} from "@app/course-studio/pipeline";
import { toPackage } from "@app/course-studio/to-package";
import { parseRegenerateTarget } from "@app/course-studio/regenerate-target";
import type { OutlineData, SectionProgress, StudioIssue, StudioState, StudioStep } from "@app/course-studio/types";
import { LESSON_HEADINGS } from "@app/course-studio/lesson";
import { buildModel } from "@app/chat/providers/registry";
import { presetById } from "@app/chat/providers/presets";
import { providerConfigStore, secretStore } from "@app/platform";
import { modules } from "@app/modules/registry";
import type { PromptModule } from "@app/course-studio/prompts";

export type RegenerateTarget = StudioStep | { mode: ExplanationMode; sectionHeading: string };
export interface SectionGenerationOptions {
  /** Learner guidance for this lesson heading; sent to every reading mode it generates. */
  note?: string;
  /** Rewrite sections that already exist. Without this, generation resumes only the missing work. */
  rewrite?: boolean;
}

export { isContentComplete, isSectionComplete, SECTION_MODES } from "@app/course-studio/pipeline";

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
  /** Generates one lesson heading across every missing reading mode, persisting each mode as it lands. */
  generateSection(heading: string, options?: SectionGenerationOptions): Promise<void>;
  /** Explicit batch action: the same per-section workflow applied to every incomplete heading. */
  generateRemainingSections(): Promise<void>;
  /** Learner guidance stored per heading; never changes the course schema or validator contract. */
  setSectionNote(heading: string, note: string): void;
  confirmA(): Promise<void>;
  buildRemaining(): Promise<void>;
  confirmB(): void;
  /** Accepts a step name, a `{ mode, sectionHeading }` object, or the `"<mode>/<heading>"` form the UI emits. */
  regenerate(target: RegenerateTarget | string, options?: { note?: string }): Promise<void>;
  cancel(): void;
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

function knownHeading(heading: string): boolean {
  return LESSON_HEADINGS.some((name) => name === heading);
}

function sectionIssues(state: StudioState): StudioState["issues"] {
  return Object.values(state.sectionProgress ?? {}).flatMap((progress) => progress.issues ?? []);
}

function settledContent(state: StudioState): StudioState {
  const progress = Object.values(state.sectionProgress ?? {});
  const complete = isContentComplete(state);
  const status = complete ? "done" : progress.some((item) => item.status === "error") ? "error"
    : progress.some((item) => item.status === "needs-human") ? "needs-human" : "idle";
  return {
    ...state,
    step: complete ? "lab" : "content",
    statuses: { ...state.statuses, content: status },
    issues: sectionIssues(state),
  };
}

function withProgress(state: StudioState, key: string, progress: SectionProgress): StudioState {
  return { ...state, confirmedB: false, sectionProgress: { ...state.sectionProgress, [key]: progress } };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function canWrite(state: StudioState): boolean {
  return Boolean(state.outline && state.confirmedA && state.statuses.research === "done");
}

function canValidate(state: StudioState): boolean {
  return canWrite(state) && STUDIO_STEPS.every((step) => state.statuses[step] === "done") && isContentComplete(state);
}

type Job = { controller: AbortController; saved: StudioState };
type Attempt = { state: StudioState } | { issue: StudioIssue };

export const useCourseStudioStore = create<CourseStudioState>()((set, get) => {
  let active: Job | null = null;

  const locked = () => {
    if (!get().busy) return false;
    set({ error: "Another generation is already running." });
    return true;
  };

  const save = (job: Job, state: StudioState) => {
    if (active !== job) return;
    job.saved = state;
    set({ state, error: null });
  };

  const perform = async (action: (job: Job) => Promise<void>) => {
    const state = get().state;
    if (!state || locked()) return;
    const job = { controller: new AbortController(), saved: state };
    active = job;
    set({ busy: true, error: null });
    try {
      await action(job);
    } catch (error) {
      if (active === job) set({ state: job.saved, error: errorMessage(error) });
    } finally {
      if (active === job) {
        active = null;
        set({ busy: false });
      }
    }
  };

  const attempt = async (job: Job, path: string, write: (deps: StudioDeps) => Promise<StudioState>): Promise<Attempt> => {
    const { stepTimeoutMs, stepRetries } = get();
    const attempts = Math.max(1, stepRetries + 1);
    for (let index = 1; ; index += 1) {
      job.controller.signal.throwIfAborted();
      const controller = new AbortController();
      const timeout = new Error(`"${path}" timed out after ${stepTimeoutMs / 1000} seconds.`);
      const timer = setTimeout(() => controller.abort(timeout), stepTimeoutMs);
      const stop = () => controller.abort(job.controller.signal.reason);
      job.controller.signal.addEventListener("abort", stop, { once: true });
      const { signal } = controller;
      const interrupted = new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      try {
        console.info(`[studio] ${path} starting (attempt ${index}/${attempts})`);
        const deps = await Promise.race([depsFor(signal), interrupted]);
        signal.throwIfAborted();
        const next = await Promise.race([write({ ...deps, signal }), interrupted]);
        signal.throwIfAborted();
        const provider = next.issues.find((issue) => issue.code === "studio/provider" && issue.path === path);
        if (provider && index < attempts) continue;
        const provenance = {
          ...next.provenance,
          model: deps.model?.modelId ?? next.provenance.model,
          provider: deps.model?.provider ?? next.provenance.provider,
          structuredRung: deps.rung,
        };
        return { state: { ...next, provenance } };
      } catch (error) {
        job.controller.signal.throwIfAborted();
        const timedOut = signal.aborted && signal.reason === timeout;
        if (index < attempts && (timedOut || !(error instanceof Error && error.name === "AbortError"))) continue;
        return { issue: {
          code: timedOut ? "studio/timeout" : "studio/provider",
          path,
          message: timedOut ? timeout.message : errorMessage(error),
        } };
      } finally {
        clearTimeout(timer);
        job.controller.signal.removeEventListener("abort", stop);
      }
    }
  };

  const runTrackedStep = async (job: Job, step: Exclude<StudioStep, "content">): Promise<boolean> => {
    const current = job.saved;
    if (step === "research" && !current.confirmedA) throw new Error("Confirm the outline before running research.");
    if (step === "lab" || step === "checkpoint") {
      if (!canWrite(current) || !isContentComplete(current)) throw new Error("Complete all lesson sections first.");
      if (step === "checkpoint" && current.statuses.lab !== "done") throw new Error("Complete the lab first.");
    }
    const running: StudioState = {
      ...current, step, confirmedB: false, issues: [], statuses: { ...current.statuses, [step]: "running" },
    };
    set({ state: running });
    const result = await attempt(job, step, (deps) => runStep(step, running, deps));
    const next: StudioState = "state" in result ? result.state : {
      ...running, statuses: { ...running.statuses, [step]: "error" }, issues: [result.issue],
    };
    save(job, next);
    console.info(`[studio] step "${step}" finished as ${next.statuses[step]}`);
    return next.statuses[step] === "done";
  };

  const writeSection = async (
    job: Job, heading: string, rewrite = false, only?: ExplanationMode,
  ): Promise<boolean> => {
    if (!knownHeading(heading)) throw new Error(`Unknown lesson section "${heading}".`);
    const original = job.saved;
    if (!canWrite(original)) throw new Error("Confirm the outline and finish research before generating a lesson section.");
    const note = original.sectionNotes?.[heading];
    const atomic = !only && (rewrite || SECTION_MODES.some((mode) => original.sectionProgress?.[`${mode}/${heading}`]?.retryAsSection));
    let candidate = original;
    for (const mode of only ? [only] : SECTION_MODES) {
      job.controller.signal.throwIfAborted();
      if (!only && !atomic && isSectionModeComplete(candidate, mode, heading)) continue;
      const key = `${mode}/${heading}`;
      const visible = withProgress(job.saved, key, { status: "running", updatedAt: new Date().toISOString() });
      set({ state: { ...visible, step: "content", statuses: { ...visible.statuses, content: "running" }, issues: sectionIssues(visible) } });
      const result = await attempt(job, key, (deps) => regenerate(candidate, { mode, sectionHeading: heading }, deps, { note }));
      if (active !== job) return false;
      if ("issue" in result || !isSectionModeComplete(result.state, mode, heading)) {
        const failed: SectionProgress = "issue" in result
          ? { status: "error", error: result.issue.message, issues: [result.issue] }
          : result.state.sectionProgress![key];
        save(job, settledContent(withProgress(job.saved, key, {
          ...failed, retryAsSection: atomic, updatedAt: new Date().toISOString(),
        })));
        return false;
      }
      candidate = result.state;
      if (!atomic) save(job, settledContent(candidate));
    }
    if (atomic) save(job, settledContent(candidate));
    return true;
  };

  return {
    state: null,
    brief: null,
    userCourseCount: 0,
    busy: false,
    error: null,
    stepTimeoutMs: DEFAULT_STEP_TIMEOUT_MS,
    stepRetries: DEFAULT_STEP_RETRIES,
    start: async (slug, title, brief) => {
      if (locked()) return;
      set({ state: createStudioState(slug, title), brief });
      await perform(async (job) => { await runTrackedStep(job, "outline"); });
    },
    runStep: async (step) => {
      if (!get().state || locked()) return;
      if (step === "content") return get().generateRemainingSections();
      await perform(async (job) => { await runTrackedStep(job, step); });
    },
    generateSection: async (rawHeading, options = {}) => {
      if (locked()) return;
      const heading = rawHeading.trim();
      if (options.note !== undefined) get().setSectionNote(heading, options.note);
      await perform(async (job) => { await writeSection(job, heading, options.rewrite); });
    },
    generateRemainingSections: () => perform(async (job) => {
      for (const heading of LESSON_HEADINGS) {
        if (!(await writeSection(job, heading))) break;
      }
    }),
    setSectionNote: (heading, note) => set((store) => {
      if (!store.state || store.busy || !knownHeading(heading)) return store;
      const sectionNotes = { ...store.state.sectionNotes };
      if (note.trim()) sectionNotes[heading] = note.slice(0, 2_000);
      else delete sectionNotes[heading];
      return { state: { ...store.state, sectionNotes } };
    }),
    confirmA: async () => {
      const current = get().state;
      if (!current || locked()) return;
      const confirmed = confirmA(current);
      set({ state: confirmed, error: null });
      if (confirmed.statuses.research !== "done") await get().runStep("research");
    },
    buildRemaining: () => perform(async (job) => {
      if (job.saved.statuses.research !== "done" && !(await runTrackedStep(job, "research"))) return;
      if (!canWrite(job.saved) || !isContentComplete(job.saved)) throw new Error("Complete all lesson sections first.");
      if (job.saved.statuses.lab !== "done" && !(await runTrackedStep(job, "lab"))) return;
      if (job.saved.statuses.checkpoint !== "done") await runTrackedStep(job, "checkpoint");
    }),
    confirmB: () => {
      const current = get().state;
      if (!current || locked()) return;
      if (!canValidate(current)) {
        set({ error: "Finish the lesson sections, lab and checkpoint before validating." });
        return;
      }
      try {
        set({ state: confirmB(current, get().userCourseCount), error: null });
      } catch (error) {
        const { issues = [] } = error as { issues?: StudioState["issues"] };
        set({ state: { ...current, confirmedB: false, issues }, error: errorMessage(error) });
      }
    },
    regenerate: async (target, options = {}) => {
      if (locked()) return;
      const resolved = typeof target === "string" ? parseRegenerateTarget(target) : target;
      if (!resolved || (typeof resolved === "object" && (!SECTION_MODES.includes(resolved.mode) || !knownHeading(resolved.sectionHeading)))) {
        set({ error: `Unknown regenerate target "${target}". Use a step name or "<mode>/<heading>".` });
        return;
      }
      if (typeof resolved === "string") return get().runStep(resolved);
      if (options.note !== undefined) get().setSectionNote(resolved.sectionHeading, options.note);
      await perform(async (job) => { await writeSection(job, resolved.sectionHeading, false, resolved.mode); });
    },
    cancel: () => {
      const job = active;
      if (!job) return;
      active = null;
      job.controller.abort();
      set({ state: job.saved, busy: false, error: null });
    },
    dismiss: () => {
      get().cancel();
      set({ state: null, brief: null, error: null, busy: false });
    },
    setBrief: (brief) => { if (!get().busy) set({ brief }); },
    setUserCourseCount: (userCourseCount) => set({ userCourseCount }),
    updateOutline: (patch) => set((store) => {
      const current = store.state;
      if (!current?.outline || store.busy) return store;
      return { state: {
        ...invalidateAfter(current, "outline"), step: "outline", issues: [],
        outline: { ...current.outline, ...patch }, confirmedA: false,
      } };
    }),
    removeReference: (index) => set((store) => {
      const current = store.state;
      if (!current || store.busy || !current.references[index]) return store;
      const references = current.references.filter((_, position) => position !== index);
      return { state: { ...current, references, confirmedA: false, confirmedB: false } };
    }),
    toPackage: () => {
      const { state, busy, userCourseCount } = get();
      return state?.confirmedB && !busy && canValidate(state) ? toPackage(state, userCourseCount) : null;
    },
  };
});

interface StudioDraft {
  state: StudioState;
  brief: Brief | null;
}

export async function connectStudioDrafts(name = "discover-ai-studio") {
  const database = await openDB(name, 1, {
    upgrade(db) { db.createObjectStore("drafts"); },
  });
  const draft: StudioDraft | undefined = await database.get("drafts", "active");
  if (draft && !useCourseStudioStore.getState().state) {
    const { state, brief } = draft;
    if (!state?.statuses || !state.sections || !state.provenance || !Array.isArray(state.issues)) {
      database.close();
      throw new Error("The saved course draft is incomplete.");
    }
    useCourseStudioStore.setState({ state: recoverStudioDraft(state), brief });
  }
  let pending = Promise.resolve();
  const unsubscribe = useCourseStudioStore.subscribe(({ state, brief }, previous) => {
    if (state === previous.state && brief === previous.brief) return;
    if (state && STUDIO_STEPS.some((step) => state.statuses[step] === "running")) return;
    const write = state ? database.put("drafts", { state, brief }, "active") : database.delete("drafts", "active");
    pending = write.then(() => undefined).catch(() => {
      useCourseStudioStore.setState({ error: "The draft could not be saved locally. Keep this window open." });
    });
  });
  return {
    async close() {
      unsubscribe();
      await pending;
      database.close();
    },
  };
}
