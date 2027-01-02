import { describe, expect, it, vi } from "vitest";
import { createCourseStudioTools, type CourseStudioStoreSlice } from "./course-studio-tools";
import type { StudioState, StudioStep } from "@app/course-studio/types";
import type { RegenerateTarget } from "@app/store/course-studio-store";
import { LESSON_HEADINGS } from "@app/course-studio/lesson";

const STEPS: StudioStep[] = ["outline", "research", "content", "lab", "checkpoint"];

function stateWith(overrides: Partial<StudioState> = {}): StudioState {
  return {
    id: "user-my-lab",
    slug: "my-lab",
    title: "My Lab",
    step: "outline",
    statuses: Object.fromEntries(STEPS.map((step) => [step, "idle"])) as StudioState["statuses"],
    references: [],
    sections: { simple: {}, plain: {}, standard: {} },
    issues: [],
    provenance: {
      model: "test-model",
      provider: "test",
      structuredRung: "schema",
      startedAt: "2027-01-02T00:00:00.000Z",
      updatedAt: "2027-01-02T00:00:00.000Z",
      repairRounds: Object.fromEntries(STEPS.map((step) => [step, 0])) as Record<StudioStep, number>,
    },
    confirmedA: false,
    confirmedB: false,
    ...overrides,
  };
}

function completedSection(state: StudioState, mode: "standard" | "plain" | "simple", heading: string): StudioState {
  return {
    ...state,
    sections: { ...state.sections, [mode]: { ...state.sections[mode], [heading]: "A complete explanation." } },
    sectionProgress: {
      ...state.sectionProgress,
      [`${mode}/${heading}`]: { status: "done", updatedAt: "2027-01-02T00:00:00.000Z" },
    },
  };
}

function completedCourse(state: StudioState): StudioState {
  let next = state;
  for (const heading of LESSON_HEADINGS) {
    for (const mode of ["standard", "plain", "simple"] as const) next = completedSection(next, mode, heading);
  }
  return next;
}

/**
 * A store double whose `getState()` returns the scripted snapshot plus spy actions. `setError`
 * plays the part of the real store's `catch` — it records the message without rejecting, which is
 * exactly how the production store behaves.
 */
function fakeStoreWithErrors(initial: StudioState | null, overrides: Partial<ReturnType<CourseStudioStoreSlice["getState"]>> = {}) {
  const calls = {
    start: vi.fn(async () => undefined),
    confirmA: vi.fn(async () => undefined),
    confirmB: vi.fn(),
    generateSection: vi.fn(async () => undefined),
    generateRemainingSections: vi.fn(async () => undefined),
    regenerate: vi.fn(async () => undefined),
  };
  let current = initial;
  let error: string | null = null;
  const store: CourseStudioStoreSlice = {
    getState: () => ({
      state: current,
      brief: null,
      userCourseCount: 0,
      busy: false,
      error,
      ...calls,
      ...overrides,
      dismiss: () => undefined,
      setBrief: () => undefined,
      setUserCourseCount: () => undefined,
      toPackage: () => null,
    }),
  };
  return {
    store,
    calls,
    setError(next: string | null) {
      error = next;
    },
    setConfirmed(next: boolean) {
      current = current ? { ...current, confirmedB: next } : current;
    },
    setState(next: StudioState) {
      current = next;
    },
  };
}

const fakeStore = fakeStoreWithErrors;

const run = async (tool: ReturnType<typeof createCourseStudioTools>[number], args: unknown, approval = true) => {
  const result = await tool.execute(args, {
    threadId: "t1",
    moduleId: null,
    signal: new AbortController().signal,
    approval: { request: async () => approval },
  });
  return { result };
};

describe("course studio tools", () => {
  it("registers five tools with approval on every tool that spends model calls", () => {
    const { store } = fakeStore(null);
    const tools = createCourseStudioTools({ store });
    expect(tools.map((tool) => tool.name)).toEqual([
      "course_start",
      "course_status",
      "course_confirm",
      "course_generate",
      "course_regenerate",
    ]);
    expect(tools.find((tool) => tool.name === "course_start")?.needsApproval).toBe(false);
    expect(tools.find((tool) => tool.name === "course_status")?.needsApproval).toBe(false);
    expect(tools.find((tool) => tool.name === "course_confirm")?.needsApproval).toBe(true);
    expect(tools.find((tool) => tool.name === "course_generate")?.needsApproval).toBe(true);
    expect(tools.find((tool) => tool.name === "course_regenerate")?.needsApproval).toBe(true);
    expect(Object.fromEntries(tools.map((tool) => [tool.name, tool.timeoutMs]))).toEqual({
      course_start: 5 * 60_000,
      course_status: 8_000,
      course_confirm: 6 * 60_000,
      course_generate: 20 * 60_000,
      course_regenerate: 20 * 60_000,
    });
  });

  it("course_start derives a slug and title from the brief and runs the outline", async () => {
    const { store, calls, setState } = fakeStore(null);
    vi.mocked(store.getState().start).mockImplementation(async () => {
      setState(stateWith({ statuses: { ...stateWith().statuses, outline: "done" } }));
    });
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_start")!;
    const { result } = await run(tool, { brief: "How attention heads route information" });
    expect(calls.start).toHaveBeenCalledWith(
      "how-attention-heads-route-information",
      "How Attention Heads Route Information",
      expect.objectContaining({ topic: "How attention heads route information" }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("How Attention Heads Route Information");
    expect(result.text).toMatch(/outline/i);
  });

  it("course_start accepts a structured brief with an audience and keeps acronym casing in the title", async () => {
    const { store, calls } = fakeStore(null);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_start")!;
    await run(tool, { brief: JSON.stringify({ topic: "LoRA adapters", audience: "ML engineers" }) });
    expect(calls.start).toHaveBeenCalledWith(
      "lora-adapters",
      "LoRA Adapters",
      expect.objectContaining({ topic: "LoRA adapters", audience: "ML engineers" }),
    );
  });

  it("course_start refuses to replace a course in progress unless asked to", async () => {
    const { store, calls } = fakeStore(stateWith({ statuses: { ...stateWith().statuses, outline: "done" }, confirmedA: true }));
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_start")!;
    const refused = await run(tool, { brief: "Another topic" });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.text).toMatch(/already in progress/i);
    expect(calls.start).not.toHaveBeenCalled();

    const replaced = await run(tool, { brief: "Another topic", replace: true });
    expect(replaced.result.isError).toBeFalsy();
    expect(calls.start).toHaveBeenCalledOnce();
  });

  it("course_start reports a parked outline with its issue count", async () => {
    const { store } = fakeStore(
      stateWith({
        statuses: { ...stateWith().statuses, outline: "needs-human" },
        issues: [
          { code: "studio/prerequisite", path: "outline", message: "No lab named \"transformers\"." },
          { code: "studio/slug", path: "outline", message: "Slug already taken." },
        ],
      }),
    );
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_start")!;
    // replace:true gets past the in-progress guard so the (parked) result snapshot is reported.
    const { result } = await run(tool, { brief: "Transformers", replace: true });
    // start() is a spy that does not change state; the report reads the (parked) snapshot.
    expect(result.text).toMatch(/2 issues/);
    expect(result.text).toMatch(/needs-human/);
  });

  it("course_start refuses an empty brief without touching the store", async () => {
    const { store, calls } = fakeStore(null);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_start")!;
    const { result } = await run(tool, { brief: "   " });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/brief/i);
    expect(calls.start).not.toHaveBeenCalled();
  });

  it("course_start does not report success when the outline step did not finish", async () => {
    const { store, setState } = fakeStore(null);
    vi.mocked(store.getState().start).mockImplementation(async () => {
      setState(
        stateWith({
          statuses: { ...stateWith().statuses, outline: "error" },
          issues: [{ code: "studio/provider", path: "outline", message: "network down" }],
        }),
      );
    });
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_start")!;
    const { result } = await run(tool, { brief: "Attention" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/did not complete/i);
    expect(result.text).toMatch(/error/i);
    expect(result.text).not.toMatch(/outline generated/i);
  });

  it("course_start reports a missing snapshot instead of claiming an outline exists", async () => {
    const { store } = fakeStore(null);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_start")!;
    const { result } = await run(tool, { brief: "Attention" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/did not complete/i);
    expect(result.text).toMatch(/missing/i);
  });

  it("course_start reports the store's error instead of a stale success when the outline step fails", async () => {
    // The real store's start() catches the step's throw and records it in `error`; it never rejects.
    const { store, setError } = fakeStoreWithErrors(null);
    vi.mocked(store.getState().start).mockImplementation(async () => setError("The generate slot has no model."));
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_start")!;
    const { result } = await run(tool, { brief: "Attention" });
    expect(result.isError).toBe(true);
    expect(result.text).toBe("The generate slot has no model.");
    expect(result.text).not.toMatch(/outline generated/i);
  });

  it("course_status summarises every step, the issue count and both confirmations", async () => {
    const { store } = fakeStore(
      stateWith({
        step: "content",
        statuses: { ...stateWith().statuses, outline: "done", research: "done", content: "needs-human" },
        issues: [{ code: "lesson/readability", path: "content/simple.mdx", message: "too long" }],
        confirmedA: true,
      }),
    );
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_status")!;
    const { result } = await run(tool, {});
    expect(result.isError).toBeFalsy();
    for (const step of STEPS) expect(result.text).toContain(step);
    expect(result.text).toMatch(/needs-human/);
    expect(result.text).toMatch(/issues: 1\b/);
    expect(result.text).toMatch(/confirmed A: yes/i);
    expect(result.text).toMatch(/confirmed B: no/i);
  });

  it("course_status says so (without an error) when no course is in progress", async () => {
    const { store } = fakeStore(null);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_status")!;
    const { result } = await run(tool, {});
    // An empty studio is a legitimate state for the model to learn about, not a failure.
    expect(result.isError).toBeFalsy();
    expect(result.text).toMatch(/no course/i);
  });

  it("course_confirm requires approval and does nothing when denied", async () => {
    const { store, calls } = fakeStore(stateWith());
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_confirm")!;
    const { result } = await run(tool, { point: "A" }, false);
    expect(result.isError).toBe(true);
    expect(result.text).toBe("Denied");
    expect(calls.confirmA).not.toHaveBeenCalled();
    expect(calls.confirmB).not.toHaveBeenCalled();
  });

  it("course_confirm A confirms the outline, runs research, and leaves lesson generation explicit", async () => {
    const built = stateWith({
      confirmedA: true,
      statuses: { ...Object.fromEntries(STEPS.map((step) => [step, "idle"])) as StudioState["statuses"], research: "done" },
    });
    const { store, calls } = fakeStore(built);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_confirm")!;
    const { result } = await run(tool, { point: "A" });
    expect(calls.confirmA).toHaveBeenCalledOnce();
    expect(result.isError).toBeFalsy();
    expect(result.text).toMatch(/outline confirmed/i);
    expect(result.text).toMatch(/lessons have NOT been generated/i);
    expect(result.text).toMatch(/course_generate/i);
  });

  it("course_confirm A reports research that needs attention instead of claiming success", async () => {
    const parked = stateWith({
      confirmedA: true,
      statuses: { ...Object.fromEntries(STEPS.map((step) => [step, "idle"])) as StudioState["statuses"], research: "needs-human" },
      issues: [{ code: "lesson/markers", path: "content/plain.mdx", message: "needs a Try this" }],
    });
    const { store } = fakeStore(parked);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_confirm")!;
    const { result } = await run(tool, { point: "A" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/research is needs-human with 1 issue/i);
  });

  it("course_confirm B reports a refusal with the remaining issue count", async () => {
    const confirmB = vi.fn(() => {
      throw new Error("The course still has 3 validator issue(s); fix them before confirming.");
    });
    const { store } = fakeStore(stateWith({ confirmedA: true }), { confirmB });
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_confirm")!;
    const { result } = await run(tool, { point: "B" });
    expect(result.isError).toBe(true);
    expect(result.text).toBe("Not ready: 3 issues remain");
    expect(confirmB).toHaveBeenCalledOnce();
  });

  it("course_confirm B reports a refusal when the store records a validation failure", async () => {
    const initial = stateWith({ confirmedA: true });
    const { store, calls, setError, setState } = fakeStoreWithErrors(initial);
    const confirmB = vi.fn(() => {
      setState({ ...initial, confirmedB: false, issues: [{ code: "lesson/markers", path: "content/plain.mdx", message: "needs a Try this" }] });
      setError("The course still has 1 validator issue(s); fix them before confirming.");
    });
    vi.mocked(store.getState().confirmB).mockImplementation(confirmB);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_confirm")!;
    const { result } = await run(tool, { point: "B" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/validator issue|not ready/i);
    expect(confirmB).toHaveBeenCalledOnce();
  });

  it("course_confirm B succeeds when the validator is clean", async () => {
    const initial = completedCourse(stateWith({
      outline: {
        slug: "my-lab",
        title: "My Lab",
        tagline: "A test course",
        objectives: ["Explain the test"],
        prerequisites: [],
        glossary: [{ term: "test", definition: "A check" }],
        steps: ["Explore"],
        stepInstructions: ["Open the lab"],
      },
      confirmedA: true,
      statuses: Object.fromEntries(STEPS.map((step) => [step, "done"])) as StudioState["statuses"],
    }));
    const confirmB = vi.fn(() => setState({ ...initial, confirmedB: true }));
    const { store, setState } = fakeStoreWithErrors(initial);
    vi.mocked(store.getState().confirmB).mockImplementation(confirmB);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_confirm")!;
    const { result } = await run(tool, { point: "B" });
    expect(confirmB).toHaveBeenCalledOnce();
    expect(result.isError).toBeFalsy();
    expect(result.text).toMatch(/confirmed|ready/i);
  });

  it("course_confirm B does not trust a confirmedB flag on an incomplete course", async () => {
    const initial = stateWith({
      confirmedA: true,
      confirmedB: true,
      statuses: { ...stateWith().statuses, outline: "done" },
    });
    const { store } = fakeStore(initial);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_confirm")!;
    const { result } = await run(tool, { point: "B" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/not ready/i);
  });

  it("course_status reports confirmed B only when the course is actually validated", async () => {
    const initial = stateWith({
      confirmedA: true,
      confirmedB: true,
      statuses: { ...stateWith().statuses, outline: "done" },
    });
    const { store } = fakeStore(initial);
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_status")!;
    const { result } = await run(tool, {});
    expect(result.text).toMatch(/confirmed B: no/i);
  });

  it("course_confirm rejects an unknown point", async () => {
    const { store, calls } = fakeStore(stateWith());
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_confirm")!;
    const { result } = await run(tool, { point: "C" });
    expect(result.isError).toBe(true);
    expect(calls.confirmA).not.toHaveBeenCalled();
    expect(calls.confirmB).not.toHaveBeenCalled();
  });

  it("course_regenerate resolves a '<mode>/<heading>' target to a section", async () => {
    const initial = stateWith({ confirmedA: true });
    const { store, calls, setState } = fakeStore(initial);
    vi.mocked(store.getState().regenerate).mockImplementation(async () => {
      setState(completedSection(initial, "plain", "What to notice"));
    });
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_regenerate")!;
    const { result } = await run(tool, { target: "plain/What to notice" });
    expect(calls.regenerate).toHaveBeenCalledWith({ mode: "plain", sectionHeading: "What to notice" });
    expect(result.isError).toBeFalsy();
    expect(result.text).toMatch(/regenerat/i);
  });

  it("course_regenerate passes a step name through unchanged", async () => {
    const initial = stateWith();
    const { store, calls, setState } = fakeStore(initial);
    vi.mocked(store.getState().regenerate).mockImplementation(async () => {
      setState({
        ...initial,
        statuses: { ...initial.statuses, lab: "done" },
      });
    });
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_regenerate")!;
    await run(tool, { target: "lab" });
    expect(calls.regenerate).toHaveBeenCalledWith("lab" satisfies RegenerateTarget);
  });

  it("course_regenerate rejects a target that is neither a step nor '<mode>/<heading>'", async () => {
    const { store, calls } = fakeStore(stateWith());
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_regenerate")!;
    const { result } = await run(tool, { target: "not-a-step/What to notice" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/step|mode/i);
    expect(calls.regenerate).not.toHaveBeenCalled();
  });

  it("course_regenerate requires approval and does nothing when denied", async () => {
    const { store, calls } = fakeStore(stateWith());
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_regenerate")!;
    const { result } = await run(tool, { target: "lab" }, false);
    expect(result.text).toBe("Denied");
    expect(calls.regenerate).not.toHaveBeenCalled();
  });

  it("course_generate writes one selected section with learner guidance", async () => {
    const initial = stateWith({ confirmedA: true });
    const { store, calls, setState } = fakeStore(initial);
    vi.mocked(store.getState().generateSection).mockImplementation(async () => {
      let next = initial;
      for (const mode of ["standard", "plain", "simple"] as const) {
        next = completedSection(next, mode, "What to notice");
      }
      setState(next);
    });
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_generate")!;
    const { result } = await run(tool, { section: "What to notice", note: "用切线斜率引入" });
    expect(calls.generateSection).toHaveBeenCalledWith("What to notice", {
      note: "用切线斜率引入",
      rewrite: undefined,
    });
    expect(calls.generateRemainingSections).not.toHaveBeenCalled();
    expect(result.isError).toBeFalsy();
    expect(result.text).toMatch(/What to notice/);
  });

  it("course_generate all uses the per-section loop only when explicitly requested", async () => {
    const initial = stateWith({ confirmedA: true });
    const { store, calls, setState } = fakeStore(initial);
    vi.mocked(store.getState().generateRemainingSections).mockImplementation(async () => {
      setState(completedCourse(initial));
    });
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_generate")!;
    const { result } = await run(tool, { all: true });
    expect(calls.generateRemainingSections).toHaveBeenCalledOnce();
    expect(calls.generateSection).not.toHaveBeenCalled();
    expect(result.isError).toBeFalsy();
  });

  it("course_generate rejects ambiguous or guessable section arguments", async () => {
    const { store, calls } = fakeStore(stateWith({ confirmedA: true }));
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_generate")!;
    expect((await run(tool, {})).result.isError).toBe(true);
    expect((await run(tool, { all: true, section: "What to notice" })).result.isError).toBe(true);
    expect((await run(tool, { section: "第 3 节" })).result.isError).toBe(true);
    expect(calls.generateSection).not.toHaveBeenCalled();
  });

  it("course_generate does not report success when a section was not produced", async () => {
    const { store } = fakeStore(stateWith({ confirmedA: true }));
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_generate")!;
    const { result } = await run(tool, { section: "What to notice" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/did not complete/i);
  });

  it("course_regenerate does not report success when the replacement section did not land", async () => {
    const { store } = fakeStore(stateWith({ confirmedA: true }));
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_regenerate")!;
    const { result } = await run(tool, { target: "plain/What to notice" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/did not complete/i);
  });

  it("course_regenerate reports the store's error instead of the stale status when the rerun fails", async () => {
    const { store, setError } = fakeStoreWithErrors(stateWith({ confirmedA: true }));
    vi.mocked(store.getState().regenerate).mockImplementation(async () => setError("The model could not produce a valid section."));
    const tool = createCourseStudioTools({ store }).find((item) => item.name === "course_regenerate")!;
    const { result } = await run(tool, { target: "plain/What to notice" });
    expect(result.isError).toBe(true);
    expect(result.text).toBe("The model could not produce a valid section.");
    expect(result.text).not.toMatch(/regenerat/i);
  });
});
