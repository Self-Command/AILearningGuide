import { beforeAll, describe, expect, it } from "vitest";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { CourseCardInfo } from "@app/lib/course-validator/types";
import type { StudioState } from "../types";

/**
 * The real `bundleJsx` runs under jsdom because the bundler lazy-loads esbuild-wasm inside
 * `initBundler()` (its realm check runs only when a bundle is actually built), and jsdom's
 * `fetch` is a stub, so the WASM bytes are handed to the engine directly.
 */
let bundleJsx: typeof import("@app/sandbox/bundler").bundleJsx;
let initBundler: typeof import("@app/sandbox/bundler").initBundler;

async function loadBundler(): Promise<void> {
  const { readFile } = await import("node:fs/promises");
  const { createRequire } = await import("node:module");
  const packageRoot = createRequire(import.meta.url)
    .resolve("esbuild-wasm/package.json")
    .replace(/[/\\]package\.json$/, "");
  const wasmBytes = await readFile(`${packageRoot}/esbuild.wasm`);
  const bundler = await import("@app/sandbox/bundler");
  bundler.setBundlerWasmModule(await WebAssembly.compile(wasmBytes));
  ({ bundleJsx, initBundler } = bundler);
}

const cardInfo = (label: string): CourseCardInfo => ({
  title: `${label} card`,
  summary: `${label} shows the mechanism the lesson describes, with every readout tied to a control the learner can move.`,
  whatYouSee: ["One axis per token.", "A cell shade per weight."],
  howItWorks: ["Scores are divided by the square root of the head dimension.", "Softmax turns them into shares."],
  limits: ["In this lab: the sentence is fixed.", "In general: attention is not an explanation."],
});

// Stage 0's bundler pre-scan allows `@app/module-sdk` but its esbuild plugin refuses it until the
// SDK is split for the sandbox, so a generated lab that imports it cannot bundle TODAY. The card
// scanner reads the SOURCE for `<LabSurface label="…">`, so the label is present without the import.
const sourceWithHeatmap = `import { useState } from "react";
const LabSurface = ({ label, children }) => <section data-lab-surface={label}>{children}</section>;
export default function Explore() {
  const [n, setN] = useState(0);
  return <LabSurface label="Heatmap"><button onClick={() => setN(n + 1)}>{n}</button></LabSurface>;
}`;

const brokenSource = `import { useState } from "react";
const LabSurface = ({ label, children }) => <section data-lab-surface={label}>{children}</section>;
export default function Explore() {
  return <LabSurface label="Heatmap"><p>cells</p></LabSurface>;
`;

function state(overrides: Partial<StudioState> = {}): StudioState {
  return {
    id: "user-attention-basics",
    slug: "attention-basics",
    title: "Attention basics",
    step: "lab",
    statuses: { outline: "done", research: "done", content: "done", lab: "running", checkpoint: "idle" },
    outline: {
      slug: "attention-basics",
      title: "Attention basics",
      tagline: "How a token chooses what to read.",
      objectives: ["Read an attention pattern", "Name where it breaks"],
      prerequisites: [],
      glossary: Array.from({ length: 6 }, (_, i) => ({ term: `Term ${i + 1}`, definition: `Definition ${i + 1}.` })),
      steps: ["Look", "Compare", "Test"],
      stepInstructions: ["Look at the cells.", "Compare two rows.", "Push one control to an extreme."],
    },
    references: [],
    sections: { simple: {}, plain: {}, standard: {} },
    issues: [],
    provenance: {
      model: "test-model",
      provider: "test",
      structuredRung: "strict",
      startedAt: "2027-01-02T00:00:00Z",
      updatedAt: "2027-01-02T00:00:00Z",
      repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
    },
    confirmedA: true,
    confirmedB: false,
    ...overrides,
  };
}

/** A model whose `doGenerate` returns the scripted JSON objects in order, as fenced text on the `none` rung. */
function scriptedModel(replies: unknown[]): LanguageModelV4 {
  let call = 0;
  const prompts: string[] = [];
  const doGenerate = async (options: { prompt?: string }) => {
    // AI SDK v7 hands `prompt` as message parts; serialise so the test can assert on the text.
    prompts.push(JSON.stringify(options.prompt ?? ""));
    const reply = replies[Math.min(call, replies.length - 1)];
    call += 1;
    const text = typeof reply === "string" ? reply : JSON.stringify(reply);
    // The `none` rung parses a fenced block, so the reply is wrapped the way a model would.
    const fenced = `Here is the lab:\n\`\`\`json\n${text}\n\`\`\``;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(fenced));
        controller.close();
      },
    });
    return {
      request: { body: {} },
      content: [{ type: "text", text: fenced }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: { inputTokens: { total: 0 }, outputTokens: { total: 0 } },
      warnings: [],
      stream,
    } as unknown as Awaited<ReturnType<LanguageModelV4["doGenerate"]>>;
  };
  const model = { specificationVersion: "v4", provider: "test", modelId: "test-model", supportedUrls: {}, doGenerate } as unknown as LanguageModelV4;
  return Object.assign(model, { prompts });
}

/** The prompts the scripted model received, in call order. */
function promptsOf(model: LanguageModelV4): string[] {
  return (model as unknown as { prompts: string[] }).prompts;
}

describe("runLab", () => {
  beforeAll(async () => {
    await loadBundler();
    await initBundler();
  }, 20_000);

  it("reports a missing card-info entry, then accepts the repair", async () => {
    const { runLab } = await import("./lab");
    const model = scriptedModel([
      { source: sourceWithHeatmap, cardInfo: {} },
      { source: sourceWithHeatmap, cardInfo: { Heatmap: cardInfo("Heatmap") } },
    ]);
    const result = await runLab(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.cardInfo.Heatmap).toBeTruthy();
      expect(result.data.code).toMatch(/\bfunction\b|\bvar\b/);
    }
  });

  it("rejects a module that cannot supply the default component to the sandbox mount", async () => {
    const { runLab } = await import("./lab");
    const source = sourceWithHeatmap.replace("export default", "export");
    const model = scriptedModel(Array(2).fill({ source, cardInfo: { Heatmap: cardInfo("Heatmap") } }));
    const result = await runLab(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toMatch(/default/i);
  });

  it("does not accept an empty lab with no surfaces or explanations", async () => {
    const { runLab } = await import("./lab");
    const model = scriptedModel(Array(2).fill({ source: "export default () => null", cardInfo: {} }));
    const result = await runLab(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toMatch(/LabSurface/);
  });

  it("feeds a bundler error back once, then accepts the fixed source", async () => {
    const { runLab } = await import("./lab");
    const model = scriptedModel([
      { source: brokenSource, cardInfo: { Heatmap: cardInfo("Heatmap") } },
      { source: sourceWithHeatmap, cardInfo: { Heatmap: cardInfo("Heatmap") } },
    ]);
    const result = await runLab(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(true);
    expect(promptsOf(model)).toHaveLength(2);
    // The repair prompt must carry the bundler's own message so the model knows what to fix.
    expect(promptsOf(model)[1]).toMatch(/\d+:\d+/);
  });

  it("parks with the line:column when the source still fails to bundle", async () => {
    const { runLab } = await import("./lab");
    const model = scriptedModel([
      { source: brokenSource, cardInfo: { Heatmap: cardInfo("Heatmap") } },
      { source: brokenSource, cardInfo: { Heatmap: cardInfo("Heatmap") } },
    ]);
    const result = await runLab(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((issue) => /\d+:\d+/.test(issue.message))).toBe(true);
    }
  });
});

describe("the lab repair prompt", () => {
  it("quotes the rule issues so the model can fix them", async () => {
    const { labRepairPrompt } = await import("./lab");
    const prompt = labRepairPrompt(
      { source: sourceWithHeatmap, cardInfo: {} },
      [
        { message: 'no explanation for the "Heatmap" card' },
      ],
      null,
    );
    expect(prompt).toContain('"Heatmap" card');
    expect(prompt).toContain("LabSurface");
  });

  it("quotes the bundler error with its line:column", async () => {
    const { labRepairPrompt } = await import("./lab");
    const prompt = labRepairPrompt(
      { source: brokenSource, cardInfo: {} },
      [],
      "Expected a closing tag for LabSurface at 3:52",
    );
    expect(prompt).toContain("3:52");
    expect(prompt).toContain("syntax");
  });
});
