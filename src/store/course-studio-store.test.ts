import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
    expect(() => useCourseStudioStore.getState().confirmA()).toThrow();
  });

  it("dismiss clears the course", async () => {
    await useCourseStoreStart();
    useCourseStudioStore.getState().dismiss();
    expect(useCourseStudioStore.getState().state).toBeNull();
  });
});

async function useCourseStoreStart() {
  await useCourseStudioStore.getState().start("my-lab", "My lab", { topic: "t", audience: "a" });
}
