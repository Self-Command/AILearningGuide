import { beforeAll, describe, expect, it } from "vitest";
import type { CourseCheckpoint } from "@app/lib/course-validator/types";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import { validateCourse } from "@app/lib/course-validator";
import { LESSON_HEADINGS } from "./lesson";
import type { StepResult, StudioStep } from "./types";

/**
 * `pipeline.ts` imports the lab step, which imports the stage-0 bundler, whose WASM engine
 * needs jsdom's `Uint8Array` realm swapped for Node's (the same fix stage 0's tests use). The
 * swap has to happen before the module graph loads, so the pipeline is imported dynamically.
 */
let pipeline: typeof import("./pipeline");
type StepRunner = (state: import("./types").StudioState, deps: import("./pipeline").StudioDeps) => Promise<StepResult<unknown>>;
type StudioDeps = import("./pipeline").StudioDeps;

beforeAll(async () => {
  const { readFile } = await import("node:fs/promises");
  const { createRequire } = await import("node:module");
  const packageRoot = createRequire(import.meta.url).resolve("esbuild-wasm/package.json").replace(/[/\\]package\.json$/, "");
  const wasmBytes = await readFile(`${packageRoot}/esbuild.wasm`);
  Object.defineProperty(globalThis, "Uint8Array", {
    value: Object.getPrototypeOf(new TextEncoder().encode("")).constructor,
    writable: true,
    configurable: true,
  });
  const bundler = await import("@app/sandbox/bundler");
  bundler.setBundlerWasmModule(await WebAssembly.compile(wasmBytes));
  pipeline = await import("./pipeline");
});

const HEADINGS = [...LESSON_HEADINGS];

function bandSafeSections(): Record<"simple" | "plain" | "standard", Record<string, string>> {
  // Every heading's own text from the validator's passing fixture, so the markers sit in the
  // sections the lesson rules look for them in.
  const pkg = makePackage();
  const out = { simple: {}, plain: {}, standard: {} } as Record<"simple" | "plain" | "standard", Record<string, string>>;
  for (const mode of ["simple", "plain", "standard"] as const) {
    const body = pkg.content[mode];
    for (const heading of HEADINGS) {
      const start = body.indexOf(`## ${heading}`);
      const next = body.indexOf("\n## ", start + 1);
      out[mode][heading] = body.slice(start + `## ${heading}`.length, next === -1 ? undefined : next).trim();
    }
  }
  return out;
}

/** A passing outline mirroring the validator fixture so the assembled course validates. */
function passingOutline() {
  const pkg = makePackage({ slug: "my-lab", folder: "my-lab" });
  return {
    slug: "my-lab",
    title: pkg.title,
    tagline: "A lab about the core mechanism.",
    objectives: pkg.objectives,
    prerequisites: [],
    glossary: pkg.glossary,
    steps: pkg.steps,
    stepInstructions: pkg.stepInstructions,
  };
}

/**
 * Fake steps: every one succeeds with fixture data, and each records its calls so the tests can
 * prove which steps ran, in what order, and whether a blocked step was skipped.
 */
function fakeSteps(opts: { failing?: Partial<Record<StudioStep, StepResult<never>>> } = {}) {
  const calls: StudioStep[] = [];
  const contentCalls: Array<{ mode: string; sectionHeading: string }> = [];
  const pkg = makePackage({ slug: "my-lab", folder: "my-lab" });
  const runners: Record<StudioStep, StepRunner> = {
    outline: async () => {
      calls.push("outline");
      return opts.failing?.outline ?? { ok: true, data: { outline: passingOutline() } };
    },
    research: async () => {
      calls.push("research");
      return opts.failing?.research ?? { ok: true, data: { references: [] } };
    },
    content: async (_state: import("./types").StudioState, _deps: StudioDeps) => {
      calls.push("content");
      // Writes every section like the real runAllContent does, through the per-section seam.
      for (const mode of ["standard", "plain", "simple"] as const) {
        for (const heading of HEADINGS) {
          contentCalls.push({ mode, sectionHeading: heading });
        }
      }
      _state.sections = bandSafeSections();
      return { ok: true, data: undefined };
    },
    lab: async () => {
      calls.push("lab");
      return opts.failing?.lab ?? { ok: true, data: { source: "export default () => <p>lab</p>;", cardInfo: {}, code: "(()=>{})()" } };
    },
    checkpoint: async () => {
      calls.push("checkpoint");
      return opts.failing?.checkpoint ?? { ok: true, data: { checkpoint: pkg.checkpoint as CourseCheckpoint[] } };
    },
  };
  return { runners, calls, contentCalls };
}

const NO_DEPS = (): StudioDeps => ({ model: null as never, rung: "schema", modules: [] });

const createStudioState = (slug: string, title: string) => pipeline.createStudioState(slug, title);
const runStep = (step: StudioStep, state: import("./types").StudioState, deps: StudioDeps) => pipeline.runStep(step, state, deps);
const confirmA = (state: import("./types").StudioState) => pipeline.confirmA(state);
const confirmB = (state: import("./types").StudioState, n: number) => pipeline.confirmB(state, n);
const advance = (step: StudioStep, state: import("./types").StudioState) => pipeline.advance(step, state);
const regenerate = (state: import("./types").StudioState, target: StudioStep | { mode: "simple" | "plain" | "standard"; sectionHeading: string }, deps: StudioDeps) => pipeline.regenerate(state, target, deps);

describe("pipeline", () => {
  it("runs every step in order and yields a course the full validator accepts", async () => {
    const { runners, calls } = fakeSteps();
    let state = createStudioState("my-lab", "My lab");
    for (const step of ["outline", "research", "content", "lab", "checkpoint"] as const) {
      state = await runStep(step, state, { ...NO_DEPS(), runners });
      if (step === "outline") state = confirmA(state);
    }
    expect(calls).toEqual(["outline", "research", "content", "lab", "checkpoint"]);
    expect(state.statuses.checkpoint).toBe("done");
    const { toPackage } = await import("./to-package");
    const issues = validateCourse(toPackage(state, 0));
    expect(issues, JSON.stringify(issues)).toEqual([]);
  });

  it("refuses to run research before the outline is confirmed", async () => {
    const { runners } = fakeSteps();
    const state = await runStep("outline", createStudioState("x", "X"), { ...NO_DEPS(), runners });
    expect(() => advance("research", state)).toThrow(/confirm/i);
  });

  it("runs research once the outline is confirmed and records the confirmation", async () => {
    const { runners, calls } = fakeSteps();
    let state = await runStep("outline", createStudioState("x", "X"), { ...NO_DEPS(), runners });
    state = confirmA(state);
    expect(state.confirmedA).toBe(true);
    state = await runStep("research", state, { ...NO_DEPS(), runners });
    expect(calls).toEqual(["outline", "research"]);
  });

  it("parks a failing step as needs-human with its issues and does not advance", async () => {
    const { runners } = fakeSteps({
      failing: { outline: { ok: false, issues: [{ code: "studio/prerequisite", path: "outline.prerequisites", message: "no such lab" }] } },
    });
    const state = await runStep("outline", createStudioState("x", "X"), { ...NO_DEPS(), runners });
    expect(state.statuses.outline).toBe("needs-human");
    expect(state.issues.map((issue) => issue.message)).toContain("no such lab");
    expect(state.step).toBe("outline");
  });

  it("regenerate reruns only the named content section", async () => {
    const { runners, contentCalls } = fakeSteps();
    let state = await runStep("outline", createStudioState("x", "X"), { ...NO_DEPS(), runners });
    state = confirmA(state);
    state = await runStep("content", state, { ...NO_DEPS(), runners });
    contentCalls.length = 0;
    const sectionCalls: Array<{ mode: string; sectionHeading: string }> = [];
    await regenerate(state, { mode: "plain", sectionHeading: "What to notice" }, {
      ...NO_DEPS(),
      runners,
      runSection: async (_state, _deps, target) => {
        sectionCalls.push(target);
        return { ok: true, data: "regenerated", repairRounds: 0 };
      },
    });
    expect(sectionCalls).toEqual([{ mode: "plain", sectionHeading: "What to notice" }]);
  });

  it("confirmB is refused while the validator still reports issues", async () => {
    const { runners } = fakeSteps();
    let state = createStudioState("x", "X");
    for (const step of ["outline", "research", "content", "lab", "checkpoint"] as const) {
      state = await runStep(step, state, { ...NO_DEPS(), runners });
      if (step === "outline") state = confirmA(state);
    }
    // Sabotage one section so the full validator fails.
    state.sections.simple = {};
    expect(() => confirmB(state, 0)).toThrow(/validate|issue/i);
  });

  it("runStep(content) never mutates the caller's sections object", async () => {
    const { runners } = fakeSteps();
    let state = await runStep("outline", createStudioState("x", "X"), { ...NO_DEPS(), runners });
    state = confirmA(state);
    const before = state;
    const written: string[] = [];
    // A runner that writes through the REAL mutation path (runContent writes into the state it is given).
    const mutating: Record<StudioStep, StepRunner> = {
      ...runners,
      content: async (current) => {
        current.sections.simple["What it is"] = "written";
        written.push("written");
        return { ok: true, data: undefined };
      },
    };
    const after = await runStep("content", before, { ...NO_DEPS(), runners: mutating });
    expect(written).toEqual(["written"]);
    expect(after.sections).not.toBe(before.sections);
    expect(before.sections.simple["What it is"]).toBeUndefined();
    expect(after.sections.simple["What it is"]).toBe("written");
  });

  it("regenerate never mutates the caller's sections object", async () => {
    const { runners } = fakeSteps();
    let state = await runStep("outline", createStudioState("x", "X"), { ...NO_DEPS(), runners });
    state = confirmA(state);
    const before = state;
    const after = await regenerate(before, { mode: "plain", sectionHeading: "What to notice" }, {
      ...NO_DEPS(),
      runners,
      runSection: async (current) => {
        current.sections.plain["What to notice"] = "regenerated";
        return { ok: true, data: "regenerated", repairRounds: 0 };
      },
    });
    expect(after.sections).not.toBe(before.sections);
    expect(before.sections.plain["What to notice"]).toBeUndefined();
    expect(after.sections.plain["What to notice"]).toBe("regenerated");
  });

  it("confirmB succeeds on a course with no issues", async () => {
    const { runners } = fakeSteps();
    let state = createStudioState("x", "X");
    for (const step of ["outline", "research", "content", "lab", "checkpoint"] as const) {
      state = await runStep(step, state, { ...NO_DEPS(), runners });
      if (step === "outline") state = confirmA(state);
    }
    expect(confirmB(state, 0).confirmedB).toBe(true);
  });

  it("records a StructuredOutputError from a step as a studio/schema issue", async () => {
    const error = Object.assign(new Error("bad object"), { name: "StructuredOutputError", issues: [{ path: "objectives", message: "Required" }] });
    const runners: Record<StudioStep, StepRunner> = {
      ...fakeSteps().runners,
      outline: async () => {
        throw error;
      },
    };
    const state = await runStep("outline", createStudioState("x", "X"), { ...NO_DEPS(), runners });
    expect(state.statuses.outline).toBe("needs-human");
    expect(state.issues.map((issue) => issue.code)).toContain("studio/schema");
  });

  it("marks the step as error when a runner throws a non-schema exception", async () => {
    const runners: Record<StudioStep, StepRunner> = {
      ...fakeSteps().runners,
      research: async () => {
        throw new Error("network down");
      },
    };
    let state = await runStep("outline", createStudioState("x", "X"), { ...NO_DEPS(), runners: fakeSteps().runners });
    state = confirmA(state);
    state = await runStep("research", state, { ...NO_DEPS(), runners });
    expect(state.statuses.research).toBe("error");
  });

  it("derives section progress when recovering a legacy draft with valid content", () => {
    const state = {
      ...createStudioState("my-lab", "My lab"),
      sections: bandSafeSections(),
      confirmedA: true,
      statuses: {
        outline: "done" as const,
        research: "done" as const,
        content: "done" as const,
        lab: "idle" as const,
        checkpoint: "idle" as const,
      },
    };

    const recovered = pipeline.recoverStudioDraft(state);

    expect(Object.values(recovered.sectionProgress ?? {})).toHaveLength(HEADINGS.length * 3);
    expect(Object.values(recovered.sectionProgress ?? {}).every((progress) => progress.status === "done")).toBe(true);
    expect(pipeline.isContentComplete(recovered)).toBe(true);
    expect(recovered.statuses.content).toBe("done");
  });

  it("keeps legacy content that fails the current schema out of completed progress", () => {
    const sections = bandSafeSections();
    sections.simple[HEADINGS[0]] = "TODO";
    const state = {
      ...createStudioState("my-lab", "My lab"),
      sections,
      confirmedA: true,
      statuses: {
        outline: "done" as const,
        research: "done" as const,
        content: "done" as const,
        lab: "idle" as const,
        checkpoint: "idle" as const,
      },
    };

    const recovered = pipeline.recoverStudioDraft(state);

    expect(recovered.sectionProgress?.[`simple/${HEADINGS[0]}`]).toBeUndefined();
    expect(pipeline.isContentComplete(recovered)).toBe(false);
    expect(recovered.statuses.content).toBe("idle");
  });

  it("clears transient running states left by a recovered draft", () => {
    const state = createStudioState("my-lab", "My lab");
    state.statuses.content = "running";
    state.statuses.lab = "running";
    state.sectionProgress = { [`standard/${HEADINGS[0]}`]: { status: "running" } };

    const recovered = pipeline.recoverStudioDraft(state);

    expect(recovered.statuses.content).toBe("idle");
    expect(recovered.statuses.lab).toBe("idle");
    expect(recovered.sectionProgress?.[`standard/${HEADINGS[0]}`]?.status).toBe("idle");
  });

  it("downgrades persisted done progress when its section content no longer validates", () => {
    const sections = bandSafeSections();
    sections.simple[HEADINGS[0]] = "TODO";
    const state = {
      ...createStudioState("my-lab", "My lab"),
      sections,
      confirmedA: true,
      statuses: {
        outline: "done" as const,
        research: "done" as const,
        content: "done" as const,
        lab: "idle" as const,
        checkpoint: "idle" as const,
      },
      sectionProgress: { [`simple/${HEADINGS[0]}`]: { status: "done" as const } },
    };

    const recovered = pipeline.recoverStudioDraft(state);

    expect(recovered.sectionProgress?.[`simple/${HEADINGS[0]}`]?.status).toBe("idle");
    expect(pipeline.isContentComplete(recovered)).toBe(false);
    expect(recovered.statuses.content).toBe("idle");
  });

  it("clears a stale confirmedB when a recovered draft no longer passes full validation", async () => {
    const { runners } = fakeSteps();
    let state = createStudioState("my-lab", "My lab");
    for (const step of ["outline", "research", "content", "lab", "checkpoint"] as const) {
      state = await runStep(step, state, { ...NO_DEPS(), runners });
      if (step === "outline") state = confirmA(state);
    }
    state = confirmB(state, 0);
    expect(state.confirmedB).toBe(true);
    expect(pipeline.isCourseValidated(state)).toBe(true);

    const broken = {
      ...state,
      sections: { ...state.sections, simple: { ...state.sections.simple, [HEADINGS[0]]: "TODO" } },
    };
    const recovered = pipeline.recoverStudioDraft(broken);

    expect(recovered.confirmedB).toBe(false);
    expect(recovered.statuses.content).toBe("idle");
    expect(pipeline.isContentComplete(recovered)).toBe(false);
    expect(pipeline.isCourseValidated(recovered)).toBe(false);
  });

  it("keeps confirmedB when a recovered draft is still fully validated", async () => {
    const { runners } = fakeSteps();
    let state = createStudioState("my-lab", "My lab");
    for (const step of ["outline", "research", "content", "lab", "checkpoint"] as const) {
      state = await runStep(step, state, { ...NO_DEPS(), runners });
      if (step === "outline") state = confirmA(state);
    }
    state = confirmB(state, 0);

    const recovered = pipeline.recoverStudioDraft(state);

    expect(recovered.confirmedB).toBe(true);
    expect(pipeline.isCourseValidated(recovered)).toBe(true);
  });

  it("isCourseValidated requires every step, complete content, no issues and confirmation B", async () => {
    const { runners } = fakeSteps();
    let state = createStudioState("my-lab", "My lab");
    for (const step of ["outline", "research", "content", "lab", "checkpoint"] as const) {
      state = await runStep(step, state, { ...NO_DEPS(), runners });
      if (step === "outline") state = confirmA(state);
    }
    expect(pipeline.canValidateCourse(state)).toBe(true);
    expect(pipeline.isCourseValidated(state)).toBe(false);

    const confirmed = confirmB(state, 0);
    expect(pipeline.isCourseValidated(confirmed)).toBe(true);
    expect(pipeline.isCourseValidated({ ...confirmed, issues: [{ code: "studio/schema", path: "outline", message: "stale" }] })).toBe(false);
    expect(pipeline.isCourseValidated({ ...confirmed, statuses: { ...confirmed.statuses, lab: "idle" } })).toBe(false);
  });
});
