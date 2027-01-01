import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { CourseCardInfo, CourseCheckpoint } from "@app/lib/course-validator/types";
import type { Brief } from "./prompts";
import type { StudioDeps } from "./pipeline";
import type { StudioState } from "./types";

/**
 * `./pipeline` imports the lab step, which imports the bundler at module scope, and esbuild-wasm
 * checks `new TextEncoder().encode("") instanceof Uint8Array` when ITS module loads — before any
 * `beforeAll` can run. `vi.hoisted` runs before this file's static imports are evaluated, so the
 * swap lands first; the pipeline modules are then imported dynamically. jsdom's `fetch` is a stub,
 * so the engine is also handed the WASM bytes directly. (Same fix as `StudioPanel.test.tsx`.)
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

let validateCourse: typeof import("@app/lib/course-validator").validateCourse;
let confirmA: typeof import("./pipeline").confirmA;
let confirmB: typeof import("./pipeline").confirmB;
let createStudioState: typeof import("./pipeline").createStudioState;
let runStep: typeof import("./pipeline").runStep;
let LESSON_HEADINGS: typeof import("./lesson").LESSON_HEADINGS;
let toPackage: typeof import("./to-package").toPackage;

beforeAll(async () => {
  const { readFile } = await import("node:fs/promises");
  const { createRequire } = await import("node:module");
  const packageRoot = createRequire(import.meta.url)
    .resolve("esbuild-wasm/package.json")
    .replace(/[/\\]package\.json$/, "");
  const bundler = await import("@app/sandbox/bundler");
  bundler.setBundlerWasmModule(await WebAssembly.compile(await readFile(`${packageRoot}/esbuild.wasm`)));
  ({ validateCourse } = await import("@app/lib/course-validator"));
  const pipeline = await import("./pipeline");
  ({ confirmA, confirmB, createStudioState, runStep } = pipeline);
  ({ LESSON_HEADINGS } = await import("./lesson"));
  ({ toPackage } = await import("./to-package"));
}, 20_000);

afterAll(() => {
  if (realm) Object.defineProperty(globalThis, "Uint8Array", realm);
});

/**
 * The whole studio, end to end, with only the model and the network faked. Every step runs its
 * REAL logic: Zod schemas parse each reply, the outline resolves prerequisites against the module
 * list, references go through the real Crossref cascade with a fake `fetch`, each content section
 * passes the REAL section-level readability gate, the lab bundles for real, and the finished
 * course is judged by the REAL `validateCourse`. What is not real is the prose — the replies are
 * fixtures — so this proves the pipeline's wiring and gates, not a model's ability to write.
 *
 * `vi.mock` is hoisted above every import, so the fixtures it closes over live in `vi.hoisted`.
 */
const fixtures = vi.hoisted(() => {
  const LESSON = [
    "The big picture",
    "What it is",
    "Why it’s here",
    "How to play with it",
    "What to notice",
    "Where it breaks",
    "Going deeper",
  ];
  const SIMPLE_TEXT =
    "The small model reads every word in the line and then predicts the next word after it. A larger model can notice longer patterns and make a better guess. ";
  const PLAIN_TEXT =
    "The model compares every word with the words before it and produces a numerical similarity score. The scores are converted into attention weights that add up to one. ";
  const sectionText = (mode: "simple" | "plain" | "standard", heading: string) => {
    const filler = (mode === "simple" ? SIMPLE_TEXT : PLAIN_TEXT).repeat(6).trim();
    if (mode !== "standard" && heading === "How to play with it") return `**Try this:** Move the slider to the right and watch the line. ${filler}`;
    if (mode !== "standard" && heading === "Where it breaks") return `**A common mix-up:** The line is not the real model. ${filler}`;
    return filler;
  };
  const sections = new Map<string, string>();
  for (const mode of ["standard", "plain", "simple"] as const) {
    for (const heading of LESSON) sections.set(`${mode}::${heading}`, JSON.stringify({ markdown: sectionText(mode, heading) }));
  }
  return {
    LESSON,
    sections,
    contentCalls: 0,
    outline: {
      slug: "attention-basics",
      title: "Attention basics",
      tagline: "How a token chooses what to read.",
      objectives: ["Read an attention pattern", "Name where the lab breaks", "Explain why scores are divided"],
      prerequisites: ["module-08-attention"],
      glossary: Array.from({ length: 6 }, (_, i) => ({ term: `Term ${i + 1}`, definition: `Definition ${i + 1} in one or two sentences.` })),
      steps: ["Choose a query", "Compare keys", "Read the weights"],
      stepInstructions: ["Click a word to make it the query.", "Compare its key with the other keys.", "Read the weights in the strip."],
    },
    references: Array.from({ length: 7 }, (_, i) => ({
      authors: "A. Author, B. Author, et al.",
      title: `Attention study ${i + 1}`,
      source: "Journal of Attention",
      year: 2020,
      url: `https://doi.org/10.1000/attention-${i + 1}`,
      note: "Adds a measured view of the route the lesson describes.",
    })),
    labSource: `import { useState } from "react";
import { LabSurface } from "@app/module-sdk";
export default function Explore() {
  const [n, setN] = useState(0);
  return <LabSurface label="Attention heatmap"><button onClick={() => setN(n + 1)}>{n}</button></LabSurface>;
}`,
    cardInfo: {
      "Attention heatmap": {
        title: "Every query–key route at once",
        summary: "One cell per query and key pair, shaded by the weight the model gives that route after softmax.",
        whatYouSee: ["One row per query.", "One column per key."],
        howItWorks: ["Scores are divided by the square root of the head dimension.", "Softmax turns them into shares."],
        limits: ["In this lab: the sentence is fixed.", "In general: attention is not an explanation."],
      },
    } satisfies Record<string, CourseCardInfo>,
    // The correct option is the longest in at most one question (the `checkpoint/longest` rule).
    checkpoint: [
      { prompt: "What happens to the weights when one score grows much larger?", options: ["That route takes almost all the weight", "Every route keeps an equal share of the weight", "All of the weights become negative numbers"], answer: 0, explanation: "Softmax sharpens toward the largest score, so the other routes shrink toward zero.", objective: 0 },
      { prompt: "Which change makes the lab stop matching a real model?", options: ["Moving the slider to either end", "Reading a fixed toy sentence", "Pressing the reset button"], answer: 1, explanation: "A fixed sentence cannot show what a longer input does to the routes.", objective: 1 },
      { prompt: "Why divide the scores before softmax?", options: ["To keep every weight positive", "To stop the weights saturating as width grows", "To make the model run faster"], answer: 1, explanation: "Without the division large widths push softmax into a one-hot row whose gradients shrink.", objective: 2 },
    ] satisfies CourseCheckpoint[],
  };
});

vi.mock("./structured", async () => {
  const actual = await vi.importActual<typeof import("./structured")>("./structured");
  return {
    ...actual,
    generateStructured: vi.fn(async (args: { schema: z.ZodType; prompt: string }) => {
      const prompt = args.prompt;
      let reply: unknown;
      if (prompt.includes("prerequisites")) reply = fixtures.outline;
      else if (prompt.includes("DOI")) reply = { references: fixtures.references };
      else if (prompt.includes("LabSurface")) reply = { source: fixtures.labSource, cardInfo: fixtures.cardInfo };
      else if (prompt.includes("checkpoint")) reply = { checkpoint: fixtures.checkpoint };
      else {
        // `contentPrompt` writes `in <mode> mode.` and `Section heading: "<heading>"`.
        const mode = ["simple", "plain", "standard"].find((m) => prompt.includes(`in ${m} mode.`)) ?? "standard";
        const heading = fixtures.LESSON.find((h) => prompt.includes(`Section heading: "${h}"`)) ?? fixtures.LESSON[0];
        reply = JSON.parse(fixtures.sections.get(`${mode}::${heading}`) ?? "{}");
        fixtures.contentCalls += 1;
      }
      const parsed = args.schema.safeParse(reply);
      if (!parsed.success) throw new Error(`fixture does not satisfy the schema: ${parsed.error.message}`);
      return { value: parsed.data, repairRounds: 0, rungUsed: "schema" as const };
    }),
  };
});

/** Bundles through the same initialised engine the lab step uses, so the assertion is on the real output. */
async function bundleLab(source: string): Promise<ReturnType<typeof import("@app/sandbox/bundler").bundleJsx>> {
  const { bundleJsx, initBundler } = await import("@app/sandbox/bundler");
  await initBundler();
  return bundleJsx(source);
}

/** A `fetch` that answers only Crossref (title matches, so every reference verifies); anything else is a miss. */
function crossrefFetch(): typeof fetch {
  return async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://api.crossref.org/works/")) {
      const doi = decodeURIComponent(url.slice("https://api.crossref.org/works/".length));
      const title = doi.replace("10.1000/attention-", "Attention study ");
      // Crossref returns `message.title` as an array; the cascade reads the first entry.
      return new Response(JSON.stringify({ status: "ok", message: { title: [title] } }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
  };
}

describe("course studio end to end", () => {
  it("takes a brief to a course that passes the full validator, through both confirmations", async () => {
    const brief: Brief = { topic: "attention basics", audience: "a curious student", prerequisitesHint: "attention" };
    let state: StudioState = createStudioState("attention-basics", "Attention basics");
    fixtures.contentCalls = 0;
    const deps: StudioDeps = {
      model: {} as LanguageModelV4,
      rung: "schema",
      modules: [{ id: "module-08-attention", title: "Attention", order: 19, group: "inside-models" }],
      fetchFn: crossrefFetch(),
      brief,
    };

    state = await runStep("outline", state, deps);
    expect(state.statuses.outline, JSON.stringify(state.issues)).toBe("done");
    expect(state.outline?.prerequisites).toEqual(["module-08-attention"]);
    state = confirmA(state);
    expect(state.confirmedA).toBe(true);

    state = await runStep("research", state, deps);
    expect(state.statuses.research, JSON.stringify(state.issues)).toBe("done");
    expect(state.references).toHaveLength(7);
    expect(state.references.every((r) => r.verification?.status === "verified")).toBe(true);

    state = await runStep("content", state, deps);
    expect(state.statuses.content, JSON.stringify(state.issues)).toBe("done");
    expect(fixtures.contentCalls).toBe(21);
    for (const mode of ["simple", "plain", "standard"] as const) {
      for (const heading of LESSON_HEADINGS) expect(state.sections[mode][heading], `${mode}/${heading}`).toBeTruthy();
    }

    state = await runStep("lab", state, deps);
    expect(state.statuses.lab, JSON.stringify(state.issues)).toBe("done");
    expect(state.lab?.source).toBe(fixtures.labSource);
    // The lab imports `@app/module-sdk`, so it only bundles because the Task 6b shim is inlined
    // in place of that import. The real `LabSurface` primitive (not a local stand-in) is what
    // emits the `lab-surface` class alongside `data-lab-surface`, so both markers prove the
    // full path: generated source → SDK import → shim → bundle.
    const bundled = await bundleLab(fixtures.labSource);
    expect("error" in bundled && bundled.error).toBe(false);
    expect("code" in bundled && bundled.code).toContain("data-lab-surface");
    expect("code" in bundled && bundled.code).toContain("lab-surface");

    state = await runStep("checkpoint", state, deps);
    expect(state.statuses.checkpoint, JSON.stringify(state.issues)).toBe("done");
    expect(state.checkpoint).toHaveLength(3);

    const issues = validateCourse(toPackage(state, 0));
    expect(issues, JSON.stringify(issues)).toEqual([]);
    const confirmed = confirmB(state, 0);
    expect(confirmed.confirmedB).toBe(true);
  });
});
