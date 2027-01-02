// @vitest-environment jsdom
import type * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCourseStudioStore } from "@app/store/course-studio-store";
import { createStudioState, STUDIO_STEPS } from "@app/course-studio/pipeline";
import { LESSON_HEADINGS } from "@app/course-studio/lesson";
import type { StudioState } from "@app/course-studio/types";

/**
 * `StudioPanel` reaches `ai` through the store, and `ai` checks `new TextEncoder().encode("")
 * instanceof Uint8Array` at import time. jsdom's realm has its own `Uint8Array`, so the check
 * fails before any test runs. The constructor is swapped for this file's worker and restored
 * afterwards, the same fix stage 0's bundler test uses.
 */
const realm = vi.hoisted(() => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Uint8Array");
  Object.defineProperty(globalThis, "Uint8Array", {
    value: Object.getPrototypeOf(new TextEncoder().encode("")).constructor,
    writable: true,
    configurable: true,
  });
  return descriptor;
});

let StudioPanel: typeof import("./StudioPanel").StudioPanel;
beforeAll(async () => {
  // The lab surface mounts `LabPreview`, which runs the real bundler; jsdom's `fetch` is a stub,
  // so the engine is handed the WASM bytes directly (the same hand-off `LabPreview.test.tsx` does).
  const { readFile } = await import("node:fs/promises");
  const { createRequire } = await import("node:module");
  const packageRoot = createRequire(import.meta.url)
    .resolve("esbuild-wasm/package.json")
    .replace(/[/\\]package\.json$/, "");
  const bundler = await import("@app/sandbox/bundler");
  bundler.setBundlerWasmModule(await WebAssembly.compile(await readFile(`${packageRoot}/esbuild.wasm`)));
  ({ StudioPanel } = await import("./StudioPanel"));
}, 20_000);
afterAll(() => {
  if (realm) Object.defineProperty(globalThis, "Uint8Array", realm);
});

const outline = {
  slug: "my-lab",
  title: "My Lab",
  tagline: "A generated lab.",
  objectives: ["Explain the mechanism", "Name one limit"],
  prerequisites: [],
  glossary: [
    { term: "Query", definition: "What a position asks for." },
    { term: "Key", definition: "What a position offers." },
  ],
  steps: ["Explore", "Notice", "Test"],
  stepInstructions: ["Change one control.", "Compare the readouts.", "Push a control to an extreme."],
};

/** A studio state with the outline landed and the named step parked with `issues`. */
function parkedState(step: keyof StudioState["statuses"], issues: StudioState["issues"] = []): StudioState {
  const state = createStudioState("my-lab", "My Lab");
  state.outline = outline;
  state.statuses = { outline: "done", research: "done", content: "done", lab: "done", checkpoint: "done" };
  state.statuses[step] = "needs-human";
  state.issues = issues;
  state.step = step;
  state.confirmedA = true;
  state.sections = {
    simple: { "The big picture": "Simple text." },
    plain: { "The big picture": "Plain text." },
    standard: { "The big picture": "Standard text." },
  };
  state.references = [
    { authors: "A. Author", title: "Verified paper", source: "Venue", year: 2024, url: "https://doi.org/10.1/ok", note: "n", verification: { status: "verified", source: "crossref", checkedAt: "now" } },
    { authors: "B. Author", title: "Unverified paper", source: "Venue", year: 2024, url: "https://example.com/nope", note: "n", verification: { status: "unverified", checkedAt: "now" } },
    { authors: "C. Author", title: "Mismatched paper", source: "Venue", year: 2024, url: "https://doi.org/10.1/bad", note: "n", verification: { status: "mismatch", source: "crossref", checkedAt: "now" } },
  ];
  return state;
}

function completedState(): StudioState {
  const state = parkedState("content");
  state.statuses = { outline: "done", research: "done", content: "done", lab: "done", checkpoint: "done" };
  state.issues = [];
  state.sectionProgress = {};
  for (const heading of LESSON_HEADINGS) {
    for (const mode of ["standard", "plain", "simple"] as const) {
      state.sections[mode][heading] = `${mode} body for ${heading}`;
      state.sectionProgress[`${mode}/${heading}`] = { status: "done" };
    }
  }
  return state;
}

describe("StudioPanel", () => {
  beforeEach(() => {
    useCourseStudioStore.setState({ state: null, busy: false, error: null, brief: null });
  });
  afterEach(cleanup);

  it("renders the five steps with their statuses", () => {
    useCourseStudioStore.setState({ state: parkedState("content") });
    render(<StudioPanel />);
    for (const step of STUDIO_STEPS) {
      expect(screen.getByTestId(`studio-step-${step}`).getAttribute("data-status")).toBe(
        step === "content" ? "needs-human" : "done",
      );
    }
  });

  it("shows the empty state when no course is in progress", () => {
    render(<StudioPanel />);
    expect(screen.getByText(/No course is in progress/i)).toBeTruthy();
  });

  it("edits the outline through updateOutline and un-confirms A", () => {
    const state = parkedState("outline");
    state.confirmedA = true;
    useCourseStudioStore.setState({ state });
    render(<StudioPanel />);
    const title = screen.getByLabelText("Title");
    fireEvent.change(title, { target: { value: "My Better Lab" } });
    const next = useCourseStudioStore.getState().state!;
    expect(next.outline?.title).toBe("My Better Lab");
    expect(next.confirmedA).toBe(false);
  });

  it("badges references by verification status and removes one on request", async () => {
    useCourseStudioStore.setState({ state: parkedState("research") });
    render(<StudioPanel />);
    fireEvent.click(screen.getByRole("button", { name: "References" }));
    expect(screen.getByText("Verified paper").closest("li")?.getAttribute("data-verification")).toBe("verified");
    expect(screen.getByText("Unverified paper").closest("li")?.getAttribute("data-verification")).toBe("unverified");
    expect(screen.getByText("Mismatched paper").closest("li")?.getAttribute("data-verification")).toBe("mismatch");
    const removeButtons = screen.getAllByRole("button", { name: /Remove/i });
    fireEvent.click(removeButtons[1]);
    await waitFor(() => {
      const refs = useCourseStudioStore.getState().state!.references;
      expect(refs.map((reference) => reference.title)).toEqual(["Verified paper", "Mismatched paper"]);
    });
  });

  it("previews a mode's lesson and regenerates one section", async () => {
    const regenerate = vi.fn(async () => undefined);
    useCourseStudioStore.setState({ state: parkedState("content") });
    // Swap the store action for a spy so the test proves the button reaches the store.
    useCourseStudioStore.setState({ regenerate });
    render(<StudioPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Lessons" }));
    expect(screen.getByRole("heading", { level: 2, name: "The big picture" })).toBeTruthy();
    expect(screen.getByText("Standard text.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Plain/i }));
    expect(screen.getByText("Plain text.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Regenerate .*What to notice/i }));
    // The UI hands the store the "<mode>/<heading>" string; the STORE parses it (the pipeline would
    // otherwise read the string as a step name). The parse itself is pinned in the store's own tests.
    await waitFor(() => expect(regenerate).toHaveBeenCalledWith("plain/What to notice"));
  });

  it("disables Confirm B while issues remain and enables it once they clear", () => {
    useCourseStudioStore.setState({
      state: parkedState("checkpoint", [{ code: "lesson/markers", path: "content/plain.mdx", message: "needs a Try this" }]),
    });
    render(<StudioPanel />);
    expect((screen.getByRole("button", { name: /Confirm and validate/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("enables Confirm B when every step is done and no issues remain", () => {
    const state = parkedState("checkpoint");
    state.statuses = { outline: "done", research: "done", content: "done", lab: "done", checkpoint: "done" };
    useCourseStudioStore.setState({ state });
    render(<StudioPanel />);
    expect((screen.getByRole("button", { name: /Confirm and validate/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("renders the lab preview on the lab surface once a lab exists", async () => {
    const state = parkedState("lab");
    state.statuses.lab = "done";
    state.issues = [];
    state.lab = {
      source: `const LabSurface = ({ label, children }) => <section data-lab-surface={label}>{children}</section>;
export default function Explore() {
  return <LabSurface label="Heatmap"><p>cells</p></LabSurface>;
}`,
      cardInfo: {},
    };
    useCourseStudioStore.setState({ state });
    render(<StudioPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Lab" }));
    await waitFor(() => expect(screen.getByText(/lab ready|did not compile/i)).toBeTruthy(), { timeout: 20_000 });
    expect(document.querySelector('[data-lab-coverage="Heatmap"]')?.textContent).toMatch(/✗/);
  });

  it("uses mode completion progress to count sections and resumes only unaccepted modes", async () => {
    const state = completedState();
    state.sections.plain[LESSON_HEADINGS[1]] = "TODO";
    const generateSection = vi.fn(async () => undefined);
    useCourseStudioStore.setState({ state, generateSection });
    const { rerender } = render(<StudioPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Lessons" }));

    expect(screen.getByLabelText("Completed lesson sections").textContent).toMatch(/6\s*\/\s*7/);
    const section = screen.getByTestId("section-2");
    expect(section.getAttribute("data-status")).toBe("error");
    expect(section.querySelector('[data-state="incomplete"]')?.textContent).toBe("Plain");
    fireEvent.click(screen.getByRole("button", { name: "Retry section" }));
    await waitFor(() => expect(generateSection).toHaveBeenCalledWith(
      LESSON_HEADINGS[1],
      expect.objectContaining({ rewrite: false }),
    ));

    useCourseStudioStore.setState({ busy: true });
    rerender(<StudioPanel />);
    expect((screen.getByRole("button", { name: "Retry section" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Generate all remaining sections" }) as HTMLButtonElement).disabled).toBe(true);
    expect((section.querySelector("textarea") as HTMLTextAreaElement).disabled).toBe(true);
  });

  it("does not mark a saved preview complete when its body fails section validation", () => {
    const state = completedState();
    state.sections.plain[LESSON_HEADINGS[4]] = "TODO";
    const regenerate = vi.fn(async () => undefined);
    useCourseStudioStore.setState({ state, regenerate });
    const { rerender } = render(<StudioPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Lessons" }));
    fireEvent.click(screen.getByRole("tab", { name: "Plain" }));

    const retry = screen.getByRole("button", { name: /Regenerate What to notice, Plain: incomplete draft/i });
    expect(retry.getAttribute("data-status")).toBe("incomplete");
    expect(retry.getAttribute("data-complete")).toBe("false");
    expect(screen.getByText("TODO")).toBeTruthy();
    fireEvent.click(retry);
    expect(regenerate).toHaveBeenCalledWith(`plain/${LESSON_HEADINGS[4]}`);

    useCourseStudioStore.setState({ busy: true });
    rerender(<StudioPanel />);
    expect((screen.getByRole("button", { name: /Regenerate What to notice, Plain: incomplete draft/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("stops an active generation and offers research retry after a research failure", async () => {
    const cancel = vi.fn();
    useCourseStudioStore.setState({ state: completedState(), busy: true, cancel });
    render(<StudioPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Stop generation" }));
    expect(cancel).toHaveBeenCalledTimes(1);
    cleanup();

    const state = completedState();
    state.statuses.research = "error";
    const runStep = vi.fn(async () => undefined);
    useCourseStudioStore.setState({ state, busy: false, runStep });
    render(<StudioPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Retry research" }));
    await waitFor(() => expect(runStep).toHaveBeenCalledWith("research"));
  });

  it("keeps checkpoint failed finish visible and resumes only the unfinished checkpoint phase", async () => {
    const state = completedState();
    state.statuses.checkpoint = "error";
    state.issues = [{ code: "studio/timeout", path: "checkpoint", message: "timed out" }];
    const buildRemaining = vi.fn(async () => undefined);
    useCourseStudioStore.setState({ state, buildRemaining });
    render(<StudioPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Lessons" }));

    const hint = screen.getByText(/Checkpoint failed\./i);
    expect(hint.textContent).not.toMatch(/\blab\b/i);
    fireEvent.click(screen.getByRole("button", { name: /Finish course/i }));
    await waitFor(() => expect(buildRemaining).toHaveBeenCalledTimes(1));
  });
});
