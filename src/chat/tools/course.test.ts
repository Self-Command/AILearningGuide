import { describe, expect, it, vi } from "vitest";
import type { SearchHit } from "@app/search/types";
import type { ModuleState } from "@app/module-sdk";
import { createCourseTools, type CourseToolDeps } from "./course";
import type { ToolContext } from "./types";

function hit(overrides: Partial<SearchHit>): SearchHit {
  return {
    id: "module:x",
    kind: "module",
    title: "Attention",
    subtitle: "Look inside models",
    body: "Query key value",
    moduleId: "attention",
    moduleTitle: "Attention",
    moduleSlug: "attention",
    groupId: "inside-models",
    mode: null,
    section: null,
    stepIndex: null,
    term: null,
    cardLabel: null,
    screen: null,
    settingsTab: null,
    rankBoost: 1,
    score: 1,
    snippet: "Softmax turns scores into shares.",
    ...overrides,
  };
}

function deps(overrides: Partial<CourseToolDeps> = {}) {
  const openModule = vi.fn();
  const setCurrentStep = vi.fn();
  const setSearchFocus = vi.fn();
  const attention = { id: "module-08-attention", slug: "attention", title: "Attention", steps: ["Choose a query", "Compare keys", "Mix values"] };
  const base: CourseToolDeps = {
    search: vi.fn(async () => []),
    store: {
      openModule,
      setCurrentStep,
      setSearchFocus,
      activeModuleId: null,
      mode: "plain",
      moduleStates: {},
      progress: {},
    },
    modulesById: new Map([[attention.id, attention]]),
    modulesBySlug: new Map([[attention.slug, attention]]),
  };
  return { ...base, ...overrides, spies: { openModule, setCurrentStep, setSearchFocus } } as CourseToolDeps & {
    spies: { openModule: ReturnType<typeof vi.fn>; setCurrentStep: ReturnType<typeof vi.fn>; setSearchFocus: ReturnType<typeof vi.fn> };
  };
}

function ctx(approval = true): ToolContext {
  return { threadId: "t1", moduleId: "module-08-attention", signal: new AbortController().signal, approval: { request: async () => approval } };
}

function toolNamed(tools: ReturnType<typeof createCourseTools>, name: string) {
  const tool = tools.find((item) => item.name === name);
  if (!tool) throw new Error(`no tool named ${name}`);
  return tool;
}

describe("createCourseTools", () => {
  it("returns the three course tools in a fixed order", () => {
    expect(createCourseTools(deps()).map((tool) => tool.name)).toEqual(["search_course", "open_module", "get_current_lab_state"]);
  });
});

describe("search_course", () => {
  it("lists hits with a deep-link source per module", async () => {
    const search = vi.fn(async () => [
      hit({}),
      hit({ id: "screen:settings", kind: "screen", title: "Settings", subtitle: "App", moduleSlug: null, snippet: "Keys live in the keychain." }),
    ]);
    const tool = toolNamed(createCourseTools(deps({ search })), "search_course");
    const result = await tool.execute({ query: "attention softmax" }, ctx());
    expect(search).toHaveBeenCalledWith("attention softmax", 5);
    expect(result.isError).toBe(false);
    expect(result.text).toBe(
      "• Attention — Look inside models\n  Softmax turns scores into shares.\n• Settings — App\n  Keys live in the keychain.",
    );
    expect(result.sources).toEqual([{ url: "#/attention", title: "Attention" }]);
  });

  it("clamps limit to 1..10 and reports an empty result", async () => {
    const search = vi.fn(async () => []);
    const tool = toolNamed(createCourseTools(deps({ search })), "search_course");
    const result = await tool.execute({ query: "nothing", limit: 50 }, ctx());
    expect(search).toHaveBeenCalledWith("nothing", 10);
    expect(result).toEqual({ text: "No lesson matched \"nothing\".", isError: false, sources: [] });
  });

  it("rejects an empty query", async () => {
    const tool = toolNamed(createCourseTools(deps()), "search_course");
    const result = await tool.execute({ query: "  " }, ctx());
    expect(result.isError).toBe(true);
  });
});

describe("open_module", () => {
  it("is flagged as needing approval", () => {
    expect(toolNamed(createCourseTools(deps()), "open_module").needsApproval).toBe(true);
  });

  it("opens by id or slug and clamps the step to the last one", async () => {
    const d = deps();
    const tool = toolNamed(createCourseTools(d), "open_module");
    const byId = await tool.execute({ moduleIdOrSlug: "module-08-attention", step: 99 }, ctx());
    expect(d.spies.openModule).toHaveBeenCalledWith("module-08-attention");
    expect(d.spies.setCurrentStep).toHaveBeenCalledWith("module-08-attention", 2);
    expect(byId).toEqual({ text: "Opened Attention at step 3", isError: false });

    const bySlug = await tool.execute({ moduleIdOrSlug: "attention" }, ctx());
    expect(bySlug).toEqual({ text: "Opened Attention", isError: false });
  });

  it("focuses a lesson section in the learner's reading mode", async () => {
    const d = deps();
    const tool = toolNamed(createCourseTools(d), "open_module");
    await tool.execute({ moduleIdOrSlug: "attention", section: "Why it’s here" }, ctx());
    expect(d.spies.setSearchFocus).toHaveBeenCalledWith({
      kind: "learn",
      moduleId: "module-08-attention",
      mode: "plain",
      section: "Why it’s here",
    });
  });

  it("refuses an unknown lab without touching the store", async () => {
    const d = deps();
    const tool = toolNamed(createCourseTools(d), "open_module");
    const result = await tool.execute({ moduleIdOrSlug: "nope" }, ctx());
    expect(result).toEqual({ text: "No lab named \"nope\".", isError: true });
    expect(d.spies.openModule).not.toHaveBeenCalled();
  });

  it("does nothing when approval is denied", async () => {
    const d = deps();
    const tool = toolNamed(createCourseTools(d), "open_module");
    const result = await tool.execute({ moduleIdOrSlug: "attention" }, ctx(false));
    expect(result).toEqual({ text: "Denied", isError: true });
    expect(d.spies.openModule).not.toHaveBeenCalled();
    expect(d.spies.setCurrentStep).not.toHaveBeenCalled();
    expect(d.spies.setSearchFocus).not.toHaveBeenCalled();
  });
});

describe("get_current_lab_state", () => {
  it("reports the open lab, its step and its state as JSON", async () => {
    const state: ModuleState = { head: 3, mask: "causal" };
    const d = deps({
      store: {
        ...deps().store,
        activeModuleId: "module-08-attention",
        moduleStates: { "module-08-attention": state },
        progress: { "module-08-attention": { currentStep: 1 } },
      },
    });
    const tool = toolNamed(createCourseTools(d), "get_current_lab_state");
    const result = await tool.execute({}, ctx());
    expect(result).toEqual({
      text: "Lab: Attention\nStep 2: Compare keys\nState: {\"head\":3,\"mask\":\"causal\"}",
      isError: false,
    });
  });

  it("omits the State line when the lab has no saved state", async () => {
    const d = deps({ store: { ...deps().store, activeModuleId: "module-08-attention", progress: { "module-08-attention": { currentStep: 0 } } } });
    const tool = toolNamed(createCourseTools(d), "get_current_lab_state");
    const result = await tool.execute({}, ctx());
    expect(result.text).toBe("Lab: Attention\nStep 1: Choose a query");
  });

  it("says so when no lab is open", async () => {
    const tool = toolNamed(createCourseTools(deps()), "get_current_lab_state");
    const result = await tool.execute({}, ctx());
    expect(result).toEqual({ text: "No lab is open", isError: true });
  });
});
