import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { runContent } from "@app/course-studio/steps/content";
import { createStudioState, type StudioDeps } from "@app/course-studio/pipeline";
import type { StudioState } from "@app/course-studio/types";
import type { StepResult, StudioStep } from "@app/course-studio/types";
import type { useCourseStudioStore as UseCourseStudioStore, setStudioDepsForTests as SetDeps } from "./course-studio-store";

/**
 * The store imports the pipeline, which imports the lab step and the stage-0 bundler, whose WASM
 * engine is slow to compile under jsdom. This suite replaces every dep through the test getter,
 * so the bundler is never exercised: mocking it keeps the suite fast and focused on the store.
 */
vi.mock("@app/sandbox/bundler", () => ({
  initBundler: async () => undefined,
  bundleJsx: async () => ({ error: "not used in this suite" }),
  setBundlerWasmModule: () => undefined,
}));

let store: typeof import("./course-studio-store");
let useCourseStudioStore: typeof UseCourseStudioStore;
let setStudioDepsForTests: typeof SetDeps;

beforeAll(async () => {
  store = await import("./course-studio-store");
  useCourseStudioStore = store.useCourseStudioStore;
  setStudioDepsForTests = store.setStudioDepsForTests;
}, 60_000);

/**
 * The store resolves model deps through a `deps` getter the tests replace, so nothing here
 * touches a provider, a slot or a keychain.
 */
const calls: StudioStep[] = [];
/** The smallest outline the content step's precondition ("outline must exist") accepts. */
const outlineData = {
  slug: "my-lab",
  title: "My lab",
  tagline: "A lab",
  objectives: ["Explain the mechanism"],
  prerequisites: [],
  glossary: Array.from({ length: 6 }, (_, index) => ({ term: `t${index}`, definition: `d${index}` })),
  steps: ["Explore"],
  stepInstructions: ["Change one control."],
};
const runners: Partial<Record<StudioStep, (state: never, deps: never) => Promise<StepResult<unknown>>>> = {
  outline: async () => {
    calls.push("outline");
    return { ok: false, issues: [{ code: "studio/prerequisite", path: "outline.prerequisites", message: "parked" }] };
  },
  research: async () => {
    calls.push("research");
    return { ok: true, data: { references: [] } };
  },
};

describe("useCourseStudioStore", () => {
  beforeEach(() => {
    calls.length = 0;
    setStudioDepsForTests(async () => ({ model: null as never, rung: "schema", modules: [], runners } as never));
    useCourseStudioStore.getState().dismiss();
  });

  it("starts a course and runs the outline through the injected deps", async () => {
    await useCourseStudioStore.getState().start("my-lab", "My lab", { topic: "t", audience: "a" });
    expect(calls).toEqual(["outline"]);
    const state = useCourseStudioStore.getState().state;
    expect(state?.statuses.outline).toBe("needs-human");
    expect(state?.issues[0].message).toBe("parked");
  });

  it("confirmA refuses while the outline is parked", async () => {
    await useCourseStoreStart();
    // The outline step parked the course with an issue, so there is no outline to confirm; the
    // store must refuse instead of building on top of nothing.
    await expect(useCourseStudioStore.getState().confirmA()).rejects.toThrow(/Nothing to confirm/);
    expect(calls).toEqual(["outline"]);
    expect(useCourseStudioStore.getState().busy).toBe(false);
  });

  it("confirmA confirms the outline and builds every remaining step in order", async () => {
    const built: StudioStep[] = [];
    setStudioDepsForTests(async () => ({
      model: null as never,
      rung: "schema",
      modules: [],
      runners: {
        outline: async () => {
          calls.push("outline");
          return { ok: true, data: { outline: outlineData } } as never;
        },
        research: async () => {
          built.push("research");
          return { ok: true, data: { references: [] } } as never;
        },
        content: async () => {
          built.push("content");
          return { ok: true, data: { sections: {} } } as never;
        },
        lab: async () => {
          built.push("lab");
          return { ok: true, data: { source: "export default () => null;", cardInfo: {} } } as never;
        },
        checkpoint: async () => {
          built.push("checkpoint");
          return { ok: true, data: { checkpoint: [] } } as never;
        },
      },
    } as never));
    await useCourseStudioStore.getState().start("my-lab", "My lab", { topic: "t", audience: "a" });
    expect(useCourseStudioStore.getState().state?.statuses.outline).toBe("done");

    await useCourseStudioStore.getState().confirmA();

    expect(built).toEqual(["research", "content", "lab", "checkpoint"]);
    const state = useCourseStudioStore.getState().state;
    expect(state?.confirmedA).toBe(true);
    for (const step of ["research", "content", "lab", "checkpoint"] as const) {
      expect(state?.statuses[step]).toBe("done");
    }
    expect(useCourseStudioStore.getState().busy).toBe(false);
    expect(useCourseStudioStore.getState().error).toBeNull();
  });

  it("parks a step whose model call never answers instead of hanging the build", async () => {
    try {
      setStudioDepsForTests(async (signal) => ({
        model: null as never,
        rung: "schema",
        modules: [],
        signal,
        runners: {
          outline: async () => ({ ok: true, data: { outline: outlineData } }) as never,
          // Research never resolves and honours the abort signal like a real fetch would.
          research: (_state: never, deps: { signal?: AbortSignal }) =>
            new Promise<never>((_resolve, reject) => {
              deps.signal?.addEventListener("abort", () => {
                const error = new Error("aborted");
                error.name = "AbortError";
                reject(error);
              });
            }),
        },
      } as never));
      const started = useCourseStudioStore.getState().start("my-lab", "My lab", { topic: "t", audience: "a" });
      await started;
      useCourseStudioStore.setState({ state: { ...useCourseStudioStore.getState().state!, confirmedA: true }, stepTimeoutMs: 30, stepRetries: 0 });

      const build = useCourseStudioStore.getState().buildRemaining();
      await build;

      const state = useCourseStudioStore.getState().state!;
      expect(state.statuses.research).toBe("error");
      expect(state.issues[0]?.code).toBe("studio/timeout");
      expect(state.issues[0]?.message).toMatch(/timed out/);
      expect(useCourseStudioStore.getState().busy).toBe(false);
    } finally {
      useCourseStudioStore.setState({ stepTimeoutMs: store.DEFAULT_STEP_TIMEOUT_MS, stepRetries: store.DEFAULT_STEP_RETRIES });
    }
  });

  it("retries a step once after a timeout and keeps the retry's result", async () => {
    try {
      let researchCalls = 0;
      setStudioDepsForTests(async (signal) => ({
        model: null as never,
        rung: "schema",
        modules: [],
        signal,
        runners: {
          outline: async () => ({ ok: true, data: { outline: outlineData } }) as never,
          research: (_state: never, deps: { signal?: AbortSignal }) => {
            researchCalls += 1;
            if (researchCalls === 1) {
              return new Promise<never>((_resolve, reject) => {
                deps.signal?.addEventListener("abort", () => {
                  const error = new Error("aborted");
                  error.name = "AbortError";
                  reject(error);
                });
              });
            }
            return Promise.resolve({ ok: true, data: { references: [] } } as never);
          },
        },
      } as never));
      await useCourseStudioStore.getState().start("my-lab", "My lab", { topic: "t", audience: "a" });
      useCourseStudioStore.setState({ state: { ...useCourseStudioStore.getState().state!, confirmedA: true }, stepTimeoutMs: 30 });

      await useCourseStudioStore.getState().buildRemaining();

      expect(researchCalls).toBe(2);
      const state = useCourseStudioStore.getState().state!;
      expect(state.statuses.research).toBe("done");
      expect(state.issues.map((issue) => issue.path)).not.toContain("research");
    } finally {
      useCourseStudioStore.setState({ stepTimeoutMs: store.DEFAULT_STEP_TIMEOUT_MS });
    }
  });

  it("dismiss clears the course", async () => {
    await useCourseStoreStart();
    useCourseStudioStore.getState().dismiss();
    expect(useCourseStudioStore.getState().state).toBeNull();
  });

  it('regenerate parses "<mode>/<heading>" so only that section reruns', async () => {
    const sectionCalls: Array<{ mode: string; sectionHeading: string }> = [];
    const before: StudioState = {
      ...createStartedState(),
      sections: {
        simple: { "What to notice": "simple notice" },
        plain: { "What to notice": "old plain notice", "What it is": "plain is" },
        standard: { "What to notice": "standard notice" },
      },
    };
    setStudioDepsForTests(async () => ({
      model: null as never,
      rung: "schema",
      modules: [],
      runners,
      runSection: (async (state: Parameters<typeof runContent>[0], _deps: Parameters<typeof runContent>[1], target: Parameters<typeof runContent>[2]) => {
        sectionCalls.push(target);
        state.sections[target.mode][target.sectionHeading] = "new plain notice";
        return { ok: true, data: "new plain notice" } as StepResult<string>;
      }) as NonNullable<StudioDeps["runSection"]>,
    }) as never);
    useCourseStudioStore.setState({ state: before, busy: false, error: null });

    await useCourseStudioStore.getState().regenerate("plain/What to notice");

    expect(sectionCalls).toEqual([{ mode: "plain", sectionHeading: "What to notice" }]);
    expect(calls).toEqual([]);
    const after = useCourseStudioStore.getState().state;
    expect(after?.sections.plain["What to notice"]).toBe("new plain notice");
    expect(after?.sections.plain["What it is"]).toBe("plain is");
    expect(after?.sections.simple["What to notice"]).toBe("simple notice");
    expect(after?.sections.standard["What to notice"]).toBe("standard notice");
    expect(useCourseStudioStore.getState().error).toBeNull();
  });

  it("regenerate reports an unparseable string instead of treating it as a step", async () => {
    useCourseStudioStore.setState({ state: createStartedState(), busy: false, error: null });
    await useCourseStudioStore.getState().regenerate("not-a-step");
    expect(calls).toEqual([]);
    expect(useCourseStudioStore.getState().error).toMatch(/Unknown regenerate target "not-a-step"/);
  });
});

async function useCourseStoreStart() {
  await useCourseStudioStore.getState().start("my-lab", "My lab", { topic: "t", audience: "a" });
}

/** A state that already has an outline, so the section path's "outline must exist" precondition holds. */
function createStartedState(): StudioState {
  const state = createStudioState("my-lab", "My lab");
  return {
    ...state,
    outline: {
      slug: "my-lab",
      title: "My lab",
      tagline: "t",
      objectives: ["o1"],
      prerequisites: [],
      glossary: Array.from({ length: 6 }, (_, i) => ({ term: `t${i}`, definition: `d${i}` })),
      steps: ["a", "b", "c"],
      stepInstructions: ["a", "b", "c"],
    },
  };
}
