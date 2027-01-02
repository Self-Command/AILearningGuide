import { describe, expect, it, vi } from "vitest";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { runAllContent, runContent, sectionReadabilityIssues, type ContentDeps } from "./content";
import { LESSON_HEADINGS, type OutlineLike } from "../lesson";

const outline: OutlineLike = {
  slug: "attention-basics",
  title: "Attention basics",
  tagline: "See how each token picks the others it reads.",
  objectives: ["Explain queries, keys and values", "Read an attention pattern"],
  prerequisites: [],
  glossary: Array.from({ length: 6 }, (_, index) => ({ term: `Term ${index + 1}`, definition: `Definition ${index + 1}.` })),
  steps: ["Choose a query", "Compare keys", "Mix values"],
  stepInstructions: ["Click a word.", "Click a cell.", "Step to Mix."],
};

/**
 * Text that lands inside a mode's band. Simple and plain bands are mutually exclusive on grade
 * (≤ 7 vs 8–10), so no single passage passes both; each mode gets its own. Measured with the real
 * `measure`: simple 4.16 grade / 15.0 wps / no sentence over 19; plain 8.60 grade / none over 35.
 */
const simpleGood =
  ("A model reads each word and gives it a score that shows how much it matters. " +
    "The score tells the model which other words to mix together when it reads. " +
    "Then the model builds a new meaning for the word from the pieces it chose. ")
    .repeat(3)
    .trim();
const plainGood =
  ("A model reads a sentence and gives every word a score that shows how much that word matters for the meaning of the current position. " +
    "The model then uses these scores to decide which words to blend together when it builds its own picture of what the whole sentence is about. " +
    "Each word in the sentence gets a new meaning made from the words the model chose to read. ")
    .repeat(2)
    .trim();
/** Standard has no band; anything reads. */
const standardGood = plainGood;
const goodFor = (mode: "simple" | "plain" | "standard") =>
  mode === "simple" ? simpleGood : mode === "plain" ? plainGood : standardGood;
/** Exactly 22 words: over the Simple 19-word sentence cap, under plain's 35. */
const longSentence =
  "This is a sentence that keeps going and going and going and going and going and going and going and stops here.";
const badSection = `${longSentence} ${simpleGood}`;

/** A model whose replies are scripted per call; each reply is a complete V4 result. */
function scriptedModel(replies: string[]): LanguageModelV4 {
  let call = 0;
  return {
    specificationVersion: "v4",
    provider: "test",
    modelId: "test-model",
    supportedUrls: {},
    async doGenerate() {
      const text = replies[Math.min(call, replies.length - 1)];
      call += 1;
      return {
        content: [{ type: "text" as const, text }],
        finishReason: { unified: "stop", raw: "stop" },
        warnings: [],
        usage: { inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 0, text: 0, reasoning: 0 } },
      };
    },
  } as unknown as LanguageModelV4;
}

const deps = (replies: string[]): ContentDeps => ({
  model: scriptedModel(replies),
  rung: "none",
  jsonSchemaFor: () => '{"type":"object"}',
  signal: new AbortController().signal,
});

const jsonReply = (markdown: string) => "```json\n" + JSON.stringify({ markdown }) + "\n```";
/** A fresh state slice for one `runContent` call, carrying the outline the step reads. */
const freshState = () =>
  ({ outline, sections: { simple: {}, plain: {}, standard: {} } }) as unknown as Parameters<typeof runContent>[0];

describe("sectionReadabilityIssues", () => {
  it("passes text measured inside each mode's band", () => {
    for (const mode of ["simple", "plain", "standard"] as const) {
      expect(sectionReadabilityIssues(goodFor(mode), mode)).toEqual([]);
    }
  });

  it("reports a long Simple sentence with its word count", () => {
    const issues = sectionReadabilityIssues(longSentence, "simple");
    expect(issues.some((issue) => /22-word sentence/.test(issue.message))).toBe(true);
  });
});

describe("runContent", () => {
  it("propagates transport failures to the retry controller", async () => {
    const config = deps([]);
    config.model.doGenerate = async () => { throw new Error("network unavailable"); };
    await expect(runContent(freshState(), config, { mode: "standard", sectionHeading: "What it is" }))
      .rejects.toThrow("network unavailable");
  });

  it.each(["TODO", "   ", "## Extra section\n\nUnexpected body"])("rejects invalid section body %j", async (body) => {
    const state = freshState();
    const result = await runContent(state, deps([jsonReply(body)]), { mode: "standard", sectionHeading: "What it is" });
    expect(result.ok).toBe(false);
    expect(state.sections.standard["What it is"]).toBeUndefined();
  });

  it("repairs a readability failure once and keeps the repaired text", async () => {
    const state = freshState();
    const prompts: string[] = [];
    const model = scriptedModel([jsonReply(badSection), jsonReply(simpleGood)]);
    const spy = { ...deps([]), model };
    // Capture prompts by wrapping the model.
    // The SDK hands `doGenerate` a `LanguageModelV4Prompt` (an array of parts), so serialise it.
    const wrapped = {
      ...model,
      doGenerate: async (options: { prompt?: unknown }) => {
        prompts.push(JSON.stringify(options.prompt));
        return model.doGenerate(options as never);
      },
    } as unknown as LanguageModelV4;
    const result = await runContent(state, { ...spy, model: wrapped }, { mode: "simple", sectionHeading: "What it is" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(state.sections.simple["What it is"]).toBe(simpleGood);
      expect(result.repairRounds).toBe(1);
    }
    expect(prompts.length).toBe(2);
    expect(prompts[1]).toContain("22-word sentence");
  });

  it("marks a never-passing section needs-human with the issue", async () => {
    const state = freshState();
    const result = await runContent(state, deps([jsonReply(badSection), jsonReply(badSection), jsonReply(badSection)]), {
      mode: "simple",
      sectionHeading: "What it is",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.some((issue) => /22-word sentence/.test(issue.message))).toBe(true);
    expect(state.sections.simple["What it is"]).toBeUndefined();
  });

  it("repairs on the second round when the first correction still misses the band", async () => {
    const state = freshState();
    const result = await runContent(
      state,
      deps([jsonReply(badSection), jsonReply(badSection), jsonReply(simpleGood)]),
      { mode: "simple", sectionHeading: "What it is" },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.repairRounds).toBe(2);
    expect(state.sections.simple["What it is"]).toBe(simpleGood);
  });

  it("passes standard text that carries no markers", async () => {
    const state = freshState();
    const result = await runContent(state, deps([jsonReply(standardGood)]), { mode: "standard", sectionHeading: "What it is" });
    expect(result.ok).toBe(true);
    expect(state.sections.standard["What it is"]).toBe(standardGood);
  });
});

describe("runAllContent", () => {
  it("marks only the failing section needs-human while a passing sibling stays done", async () => {
    const sections = { simple: {}, plain: {}, standard: {} };
    const statuses: Record<string, string> = {};
    const state = {
      sections,
      statuses,
      outline,
    } as unknown as Parameters<typeof runAllContent>[0];
    // In simple mode "What it is" always answers with the long-sentence text and every other
    // section answers well for its mode, so the simple "What it is" parks while its siblings —
    // including the same heading in plain and standard — stay `done`. The limit runs through
    // standard and plain (14 sections) plus two of simple, so the simple "What it is" is reached
    // without scripting all 21 replies. A repair prompt repeats neither the heading in quotes nor
    // the mode phrase, so the mock carries the last mode forward and recognises a repair by the
    // rejected text it quotes.
    let call = 0;
    let lastMode: "standard" | "plain" | "simple" = "standard";
    const headings = LESSON_HEADINGS;
    const model = {
      specificationVersion: "v4",
      provider: "test",
      modelId: "test-model",
      supportedUrls: {},
      async doGenerate(options: { prompt?: unknown }) {
        const promptText = JSON.stringify(options.prompt);
        // A first-round prompt names the heading; a repair prompt instead quotes the rejected
        // text, so the long sentence's opening words identify the same section. The heading is
        // searched without its quotes because JSON serialisation escapes them.
        const heading =
          promptText.match(/Section heading: \\*"([^"\\]+)/)?.[1] ??
          (promptText.includes("keeps going and going") ? "What it is" : undefined);
        const mentioned = (["standard", "plain", "simple"] as const).find((item) =>
          promptText.includes(`lesson in ${item} mode`),
        );
        if (mentioned) lastMode = mentioned;
        call += 1;
        const bad = lastMode === "simple" && heading === "What it is";
        const text = bad ? jsonReply(badSection) : jsonReply(goodFor(lastMode));
        return (scriptedModel([text]) as unknown as { doGenerate: () => Promise<unknown> }).doGenerate();
      },
    } as unknown as LanguageModelV4;
    await runAllContent(state, { ...deps([]), model, maxSectionsForTest: 16 });
    expect(statuses["simple/What it is"]).toBe("needs-human");
    expect(statuses["simple/The big picture"]).toBe("done");
    expect(statuses["plain/What it is"]).toBe("done");
    expect(statuses["standard/What it is"]).toBe("done");
  });
});
