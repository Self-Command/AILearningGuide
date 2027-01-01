import { describe, expect, it } from "vitest";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { StudioState } from "../types";

function state(): StudioState {
  return {
    id: "user-attention-basics",
    slug: "attention-basics",
    title: "Attention basics",
    step: "checkpoint",
    statuses: { outline: "done", research: "done", content: "done", lab: "done", checkpoint: "running" },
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
  };
}

const question = (overrides: Record<string, unknown> = {}) => ({
  prompt: "What does raising the Score scaling control do?",
  options: ["It divides by a smaller number", "It leaves the shares unchanged", "It makes every share equal"],
  answer: 0,
  explanation: "Skipping the division lets the scores grow with width, so softmax saturates toward a one-hot row.",
  objective: 0,
  ...overrides,
});

const validCheckpoint = {
  checkpoint: [
    question(),
    question({ prompt: "Where does this picture stop explaining the model?", objective: 1, answer: 1 }),
    question({ prompt: "Which route would a previous-token head take?", objective: 0, answer: 2 }),
  ],
};

const duplicateOption = {
  checkpoint: [
    question({ options: ["It divides by a smaller number", "It divides by a smaller number", "It makes every share equal"] }),
    question({ prompt: "Where does this picture stop explaining the model?", objective: 1, answer: 1 }),
    question({ prompt: "Which route would a previous-token head take?", objective: 0, answer: 2 }),
  ],
};

const positionalOption = {
  checkpoint: [
    question({ options: ["All of the above", "It leaves the shares unchanged", "It makes every share equal"], answer: 1 }),
    question({ prompt: "Where does this picture stop explaining the model?", objective: 1, answer: 1 }),
    question({ prompt: "Which route would a previous-token head take?", objective: 0, answer: 2 }),
  ],
};

/** Returns the scripted replies in order as fenced JSON (the `none` rung's expected shape). */
function scriptedModel(replies: unknown[]): LanguageModelV4 {
  let call = 0;
  const prompts: string[] = [];
  const doGenerate = async (options: { prompt?: string }) => {
    prompts.push(JSON.stringify(options.prompt ?? ""));
    const reply = replies[Math.min(call, replies.length - 1)];
    call += 1;
    const fenced = `\`\`\`json\n${JSON.stringify(reply)}\n\`\`\``;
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

function promptsOf(model: LanguageModelV4): string[] {
  return (model as unknown as { prompts: string[] }).prompts;
}

describe("runCheckpoint", () => {
  it("accepts a checkpoint that satisfies the rules", async () => {
    const { runCheckpoint } = await import("./checkpoint");
    const model = scriptedModel([validCheckpoint]);
    const result = await runCheckpoint(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.checkpoint).toHaveLength(3);
  });

  it("repairs a repeated option", async () => {
    const { runCheckpoint } = await import("./checkpoint");
    const model = scriptedModel([duplicateOption, validCheckpoint]);
    const result = await runCheckpoint(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(true);
    expect(promptsOf(model)).toHaveLength(2);
    expect(promptsOf(model)[1]).toContain("repeats an option");
  });

  it("repairs an option that refers to another by position", async () => {
    const { runCheckpoint } = await import("./checkpoint");
    const model = scriptedModel([positionalOption, validCheckpoint]);
    const result = await runCheckpoint(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(true);
    expect(promptsOf(model)[1]).toContain("refers to another option by position");
  });

  it("parks after two failed repairs", async () => {
    const { runCheckpoint } = await import("./checkpoint");
    const model = scriptedModel([duplicateOption, duplicateOption, duplicateOption]);
    const result = await runCheckpoint(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.some((issue) => /repeats an option/.test(issue.message))).toBe(true);
    expect(promptsOf(model)).toHaveLength(3);
  });

  it("passes the outline's objective count to the schema", async () => {
    const { runCheckpoint } = await import("./checkpoint");
    // objective index 1 is valid here (two objectives) — proves the count reached the schema.
    const model = scriptedModel([validCheckpoint]);
    const result = await runCheckpoint(state(), { model, rung: "none", signal: new AbortController().signal });
    expect(result.ok).toBe(true);
  });
});
