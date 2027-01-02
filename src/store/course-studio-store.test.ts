import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import type { runContent } from "@app/course-studio/steps/content";
import { LESSON_HEADINGS } from "@app/course-studio/lesson";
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

  it("confirmA confirms the outline and starts research without blindly generating content", async () => {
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

    expect(built).toEqual(["research"]);
    const state = useCourseStudioStore.getState().state;
    expect(state?.confirmedA).toBe(true);
    expect(state?.statuses.research).toBe("done");
    expect(state?.statuses.content).toBe("idle");
    expect(state?.statuses.lab).toBe("idle");
    expect(state?.statuses.checkpoint).toBe("idle");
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
                reject(deps.signal?.reason);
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
                  reject(deps.signal?.reason);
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

  it("recovers the last accepted mode and guidance after a reload and deletes dismissed drafts", async () => {
    const session = await store.connectStudioDrafts("studio-reload-test");
    const brief = { topic: "高等数学", audience: "本科生" };
    useCourseStudioStore.setState({ state: readyForSections(), brief });
    injectSection(async (draft, _deps, target) => {
      if (target.mode === "plain") return new Promise<never>(() => {});
      draft.sections[target.mode][target.sectionHeading] = "差商的极限";
      return { ok: true, data: "差商的极限", repairRounds: 0 };
    });
    const pending = useCourseStudioStore.getState().generateSection("What it is", { note: "画切线" });
    await vi.waitFor(() => expect(useCourseStudioStore.getState().state?.sectionProgress?.["plain/What it is"]?.status).toBe("running"));
    await session.close();
    useCourseStudioStore.getState().cancel();
    await pending;
    useCourseStudioStore.getState().dismiss();
    const resumed = await store.connectStudioDrafts("studio-reload-test");
    const restored = useCourseStudioStore.getState();
    expect(restored.brief).toEqual(brief);
    expect(restored.state?.sections.standard["What it is"]).toBe("差商的极限");
    expect(restored.state?.sectionProgress?.["standard/What it is"].status).toBe("done");
    expect(restored.state?.sectionProgress?.["plain/What it is"]?.status).not.toBe("running");
    expect(restored.state?.sectionNotes?.["What it is"]).toBe("画切线");
    expect(restored.busy).toBe(false);
    restored.dismiss();
    await resumed.close();
    const empty = await store.connectStudioDrafts("studio-reload-test");
    expect(useCourseStudioStore.getState().state).toBeNull();
    await empty.close();
  });

  it("migrates a legacy persisted draft without regenerating its valid sections", async () => {
    const name = "studio-legacy-draft-test";
    const legacy = readyForSections(true);
    delete legacy.sectionProgress;

    const writer = await store.connectStudioDrafts(name);
    useCourseStudioStore.setState({ state: legacy, brief: null });
    await writer.close();
    useCourseStudioStore.setState({ state: null, brief: null });

    const reader = await store.connectStudioDrafts(name);
    const restored = useCourseStudioStore.getState().state!;
    expect(restored.sectionProgress).toHaveProperty(`standard/${LESSON_HEADINGS[0]}`);
    expect(Object.values(restored.sectionProgress ?? {})).toHaveLength(LESSON_HEADINGS.length * 3);
    expect(store.isContentComplete(restored)).toBe(true);

    const written: string[] = [];
    injectSection(async (_draft, _deps, target) => {
      written.push(target.mode);
      return { ok: true, data: "unexpected", repairRounds: 0 };
    });
    await useCourseStudioStore.getState().generateSection(LESSON_HEADINGS[0]);
    expect(written).toEqual([]);
    expect(useCourseStudioStore.getState().state?.sections).toEqual(legacy.sections);

    useCourseStudioStore.getState().dismiss();
    await reader.close();
  });

  it("generateSection writes all reading modes for one guided section and keeps partial progress", async () => {
    const sectionCalls: Array<{ mode: string; sectionHeading: string; note?: string }> = [];
    const before = { ...createStartedState(), confirmedA: true, statuses: { ...createStartedState().statuses, research: "done" as const } };
    setStudioDepsForTests(async () => ({
      model: null as never,
      rung: "schema",
      modules: [],
      runners,
      runSection: (async (state: Parameters<typeof runContent>[0], _deps: Parameters<typeof runContent>[1], target: Parameters<typeof runContent>[2]) => {
        sectionCalls.push(target);
        const body = `${target.mode} body from guidance`;
        state.sections[target.mode][target.sectionHeading] = body;
        return { ok: true, data: body } as StepResult<string>;
      }) as NonNullable<StudioDeps["runSection"]>,
    }) as never);
    useCourseStudioStore.setState({ state: before, busy: false, error: null });

    await useCourseStudioStore.getState().generateSection("What to notice", { note: "中文解释，加入切线例子" });

    expect(sectionCalls.map(({ mode, sectionHeading, note }) => ({ mode, sectionHeading, note }))).toEqual([
      { mode: "standard", sectionHeading: "What to notice", note: "中文解释，加入切线例子" },
      { mode: "plain", sectionHeading: "What to notice", note: "中文解释，加入切线例子" },
      { mode: "simple", sectionHeading: "What to notice", note: "中文解释，加入切线例子" },
    ]);
    const after = useCourseStudioStore.getState().state!;
    expect(after.sections.standard["What to notice"]).toBe("standard body from guidance");
    expect(after.sections.plain["What to notice"]).toBe("plain body from guidance");
    expect(after.sections.simple["What to notice"]).toBe("simple body from guidance");
    expect(after.sectionNotes?.["What to notice"]).toBe("中文解释，加入切线例子");
    expect(after.sectionProgress?.["standard/What to notice"]?.status).toBe("done");
    expect(after.statuses.content).toBe("idle");
    expect(useCourseStudioStore.getState().error).toBeNull();
  });

  it("runStep refuses concurrent work instead of silently queueing a second model call", async () => {
    useCourseStudioStore.setState({ state: readyForSections(), busy: true, error: null });
    let generated = 0;
    injectSection(async () => {
      generated += 1;
      return { ok: true, data: "unexpected", repairRounds: 0 };
    });
    await useCourseStudioStore.getState().runStep("research");
    expect(generated).toBe(0);
    expect(useCourseStudioStore.getState().error).toMatch(/already running/i);
  });

  it("generateSection retries a timed-out mode and keeps the recovered section", async () => {
    let attempts = 0;
    const before = { ...createStartedState(), confirmedA: true, statuses: { ...createStartedState().statuses, research: "done" as const } };
    setStudioDepsForTests(async (signal) => ({
      model: null as never,
      rung: "schema",
      modules: [],
      signal,
      runners,
      runSection: (async (state: Parameters<typeof runContent>[0], deps: { signal?: AbortSignal }, target: { mode: string; sectionHeading: string }) => {
        attempts += 1;
        if (target.mode === "standard" && attempts === 1) {
          return new Promise<never>((_resolve, reject) => {
            deps.signal?.addEventListener("abort", () => {
              reject(deps.signal?.reason);
            });
          });
        }
        state.sections[target.mode as "standard" | "plain" | "simple"][target.sectionHeading] = `recovered ${target.mode}`;
        return { ok: true, data: `recovered ${target.mode}` } as StepResult<string>;
      }) as NonNullable<StudioDeps["runSection"]>,
    }) as never);
    useCourseStudioStore.setState({ state: before, busy: false, error: null, stepTimeoutMs: 30, stepRetries: 1 });
    try {
      await useCourseStudioStore.getState().generateSection("What to notice");
      expect(attempts).toBe(4);
      expect(useCourseStudioStore.getState().state?.sections.standard["What to notice"]).toBe("recovered standard");
      expect(useCourseStudioStore.getState().state?.statuses.content).toBe("idle");
    } finally {
      useCourseStudioStore.setState({ stepTimeoutMs: store.DEFAULT_STEP_TIMEOUT_MS, stepRetries: store.DEFAULT_STEP_RETRIES });
    }
  });

  it('regenerate parses "<mode>/<heading>" so only that section reruns', async () => {
    const sectionCalls: Array<{ mode: string; sectionHeading: string }> = [];
    const before: StudioState = {
      ...readyForSections(),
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

  it("retries a provider error from a step and stops before writing any lessons", async () => {
    let tries = 0;
    const before = createStartedState();
    before.statuses.outline = "done";
    useCourseStudioStore.setState({ state: before });
    setStudioDepsForTests(async () => ({
      model: null as never, rung: "schema", modules: [],
      runners: { research: async () => {
        if (++tries === 1) throw new Error("network down");
        return { ok: true, data: { references: [] } };
      } },
    }));
    await useCourseStudioStore.getState().confirmA();
    expect(useCourseStudioStore.getState().state?.statuses).toMatchObject({ research: "done", content: "idle" });
    expect(tries).toBe(2);
  });

  it("keeps failures for other sections and resumes only unaccepted modes", async () => {
    const before = readyForSections();
    const written: string[] = [];
    let repair = false;
    useCourseStudioStore.setState({ state: before });
    injectSection(async (draft, _deps, target) => {
      written.push(target.mode);
      if (target.mode === "plain" && !repair) throw new Error("offline");
      draft.sections[target.mode][target.sectionHeading] = "accepted";
      return { ok: true, data: "accepted", repairRounds: 0 };
    });
    await useCourseStudioStore.getState().generateSection("What it is");
    expect(written).toEqual(["standard", "plain", "plain"]);
    await useCourseStudioStore.getState().generateSection("What to notice");
    expect(useCourseStudioStore.getState().state?.issues).toHaveLength(2);
    repair = true;
    written.length = 0;
    await useCourseStudioStore.getState().generateSection("What it is");
    expect(written).toEqual(["plain", "simple"]);
    expect(useCourseStudioStore.getState().state?.issues.map((issue) => issue.path)).toEqual(["plain/What to notice"]);
  });

  it("stages all modes of a rewrite and restores the previous revision on a failed adaptation", async () => {
    const before = readyForSections(true);
    useCourseStudioStore.setState({ state: before });
    let seenStandard = "";
    injectSection(async (draft, _deps, target) => {
      if (target.mode === "plain") {
        seenStandard = draft.sections.standard[target.sectionHeading];
        return { ok: false, issues: [{ code: "lesson/readability", path: "content/plain.mdx", message: "needs editing" }] };
      }
      draft.sections[target.mode][target.sectionHeading] = "new version";
      return { ok: true, data: "new version", repairRounds: 0 };
    });
    await useCourseStudioStore.getState().generateSection("What it is", { rewrite: true });
    const after = useCourseStudioStore.getState().state!;
    expect(seenStandard).toBe("new version");
    expect(after.sections).toEqual(before.sections);
    expect(after.statuses.content).toBe("needs-human");
    expect(after.confirmedB).toBe(false);
    expect(store.isSectionComplete(after, "What it is")).toBe(false);
    expect(useCourseStudioStore.getState().toPackage()).toBeNull();
  });

  it("invalidates the lab, checkpoint and final confirmation on accepted edits", async () => {
    useCourseStudioStore.setState({ state: readyForSections(true) });
    injectSection(async (draft, _deps, target) => {
      draft.sections[target.mode][target.sectionHeading] = "new body";
      return { ok: true, data: "new body", repairRounds: 0 };
    });
    await useCourseStudioStore.getState().regenerate("plain/What it is");
    const after = useCourseStudioStore.getState().state!;
    expect(after.statuses).toMatchObject({ content: "done", lab: "idle", checkpoint: "idle" });
    expect(after.lab).toBeUndefined();
    expect(after.checkpoint).toBeUndefined();
    expect(after.confirmedB).toBe(false);
    expect(after.step).toBe("lab");
    expect(useCourseStudioStore.getState().toPackage()).toBeNull();
  });

  it("Finish never generates missing lessons, even when old text exists", async () => {
    const before = readyForSections(true);
    before.sectionProgress!["plain/What it is"] = { status: "needs-human" };
    before.statuses.content = "needs-human";
    before.statuses.lab = "idle";
    useCourseStudioStore.setState({ state: before });
    const generated: string[] = [];
    injectSection(async (_draft, _deps, target) => {
      generated.push(target.sectionHeading);
      throw new Error("unexpected generation");
    });
    await useCourseStudioStore.getState().buildRemaining();
    expect(generated).toEqual([]);
    expect(useCourseStudioStore.getState().state?.statuses.lab).toBe("idle");
    expect(useCourseStudioStore.getState().error).toMatch(/section/i);
  });

  it("removing a reference invalidates research, content, lab, checkpoint and both confirmations", () => {
    const before = readyForSections(true);
    before.references = [
      { authors: "A", title: "One", source: "S", year: 2020, url: "https://example.com/1", note: "n" },
      { authors: "B", title: "Two", source: "S", year: 2021, url: "https://example.com/2", note: "n" },
    ];
    before.issues = [];
    useCourseStudioStore.setState({ state: before, busy: false, error: null });
    expect(useCourseStudioStore.getState().toPackage()).not.toBeNull();

    useCourseStudioStore.getState().removeReference(0);

    const after = useCourseStudioStore.getState().state!;
    expect(after.references.map((reference) => reference.title)).toEqual(["Two"]);
    expect(after.confirmedA).toBe(false);
    expect(after.confirmedB).toBe(false);
    expect(after.statuses).toMatchObject({
      outline: "done",
      research: "idle",
      content: "idle",
      lab: "idle",
      checkpoint: "idle",
    });
    expect(after.sectionProgress).toEqual({});
    expect(after.lab).toBeUndefined();
    expect(after.checkpoint).toBeUndefined();
    expect(after.issues).toEqual([]);
    expect(after.step).toBe("research");
    expect(useCourseStudioStore.getState().toPackage()).toBeNull();
  });

  it("clears a stale confirmedB when a restored draft no longer completes the course", async () => {
    const name = "studio-stale-confirmed-b-test";
    const stale = readyForSections(true);
    delete stale.sections.simple[LESSON_HEADINGS[0]];

    const writer = await store.connectStudioDrafts(name);
    useCourseStudioStore.setState({ state: stale, brief: null });
    await writer.close();
    useCourseStudioStore.setState({ state: null, brief: null });

    const reader = await store.connectStudioDrafts(name);
    const restored = useCourseStudioStore.getState().state!;
    expect(restored.confirmedB).toBe(false);
    expect(restored.statuses.content).toBe("idle");
    expect(store.isContentComplete(restored)).toBe(false);
    expect(useCourseStudioStore.getState().toPackage()).toBeNull();

    useCourseStudioStore.getState().dismiss();
    await reader.close();
  });

  it("rejects simultaneous preview rewrites and ignores late responses after dismissal", async () => {
    useCourseStudioStore.setState({ state: readyForSections() });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let requests = 0;
    injectSection(async (draft, _deps, target) => {
      requests += 1;
      await pending;
      draft.sections[target.mode][target.sectionHeading] = "late";
      return { ok: true, data: "late", repairRounds: 0 };
    });
    const first = useCourseStudioStore.getState().generateSection("What it is");
    const second = useCourseStudioStore.getState().regenerate("plain/What it is");
    await vi.waitFor(() => expect(requests).toBeGreaterThan(0));
    useCourseStudioStore.getState().dismiss();
    release();
    await Promise.all([first, second]);
    expect(requests).toBe(1);
    expect(useCourseStudioStore.getState().state).toBeNull();
  });
});

function injectSection(runSection: typeof runContent) {
  setStudioDepsForTests(async (signal) => ({ model: null as never, rung: "schema", modules: [], signal, runSection }));
}

function readyForSections(finished = false): StudioState {
  const state = createStartedState();
  state.confirmedA = true;
  state.statuses.outline = "done";
  state.statuses.research = "done";
  state.step = "content";
  if (!finished) return state;
  state.sectionProgress = {};
  for (const heading of LESSON_HEADINGS) {
    for (const mode of ["standard", "plain", "simple"] as const) {
      state.sections[mode][heading] = "old version";
      state.sectionProgress[mode + "/" + heading] = { status: "done" };
    }
  }
  state.statuses.content = state.statuses.lab = state.statuses.checkpoint = "done";
  state.lab = { source: "old lab", cardInfo: {} };
  state.checkpoint = [];
  state.confirmedB = true;
  return state;
}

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
