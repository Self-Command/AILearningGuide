import { describe, expect, it, vi } from "vitest";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4GenerateResult, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { z } from "zod";
import { generateStructured, extractJsonBlock, StructuredOutputError, type StructuredRung } from "./structured";

const outlineSchema = z.object({
  title: z.string().min(3),
  objectives: z.array(z.string()).min(3),
});
type Outline = z.infer<typeof outlineSchema>;

const good: Outline = { title: "Attention", objectives: ["Read a route", "Compare keys", "Name the mask"] };
const jsonSchema = JSON.stringify(z.toJSONSchema(outlineSchema));

/** A V4 model whose `doGenerate` answers with the text each scripted turn supplies. */
function scriptedModel(...turns: Array<string | Error>) {
  const calls: Array<{ prompt: unknown }> = [];
  let index = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls.push({ prompt: options.prompt });
      const turn = turns[Math.min(index, turns.length - 1)];
      index += 1;
      if (turn instanceof Error) throw turn;
      const result: LanguageModelV4GenerateResult = {
        content: [{ type: "text" as const, text: turn }],
        finishReason: turn === '{"cut":' ? { unified: "length", raw: "length" } : { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      };
      return result;
    },
  });
  return { model, calls };
}

const deps = (overrides: Partial<Parameters<typeof generateStructured<Outline>>[0]> = {}) => ({
  schema: outlineSchema,
  jsonSchema,
  system: "You write course outlines.",
  prompt: "Outline a lab about attention.",
  rung: "strict" as StructuredRung,
  ...overrides,
});

describe("extractJsonBlock", () => {
  it("returns the first fenced json block", () => {
    expect(extractJsonBlock('Here you go:\n```json\n{"a":1}\n```\nEnjoy.')).toBe('{"a":1}');
  });
  it("ignores prose that contains braces and finds a balanced object without a fence", () => {
    expect(extractJsonBlock('Sure! {"a":{"b":2}} done')).toBe('{"a":{"b":2}}');
  });
  it("returns null when there is no JSON object", () => {
    expect(extractJsonBlock("no json here")).toBeNull();
    expect(extractJsonBlock("{not valid")).toBeNull();
  });
});

describe("generateStructured", () => {
  it.each(["none", "json-object", "schema"] as const)("repairs truncated JSON once on %s", async (rung) => {
    const { model, calls } = scriptedModel('{"cut":', JSON.stringify(good));
    const result = await generateStructured<Outline>({ ...deps({ rung, maxRepair: 1 }), model });
    expect(result.value).toEqual(good);
    expect(result.repairRounds).toBe(1);
    expect(JSON.stringify(calls[1].prompt)).toMatch(/shorter/i);
  });

  it("reports malformed replies as schema issues without retrying transport failures", async () => {
    const { model, calls } = scriptedModel("not JSON");
    await expect(generateStructured({ ...deps({ rung: "json-object", maxRepair: 1 }), model }))
      .rejects.toBeInstanceOf(StructuredOutputError);
    expect(calls).toHaveLength(2);
  });

  it("stops after one shorter retry when a reply is still truncated", async () => {
    const { model, calls } = scriptedModel('{"cut":', '{"cut":', JSON.stringify(good));
    await expect(generateStructured({ ...deps({ rung: "json-object" }), model }))
      .rejects.toBeInstanceOf(StructuredOutputError);
    expect(calls).toHaveLength(2);
  });

  it("asks GLM-5 models for low reasoning effort", async () => {
    const model = new MockLanguageModelV4({
      provider: "zhipu",
      modelId: "glm-5.4",
      doGenerate: async () => ({
        content: [{ type: "text" as const, text: JSON.stringify(good) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }),
    });
    await generateStructured({ ...deps({ rung: "json-object" }), model });
    expect(model.doGenerateCalls[0]?.reasoning).toBe("low");
  });

  it("leaves non-GLM models at the provider default reasoning effort", async () => {
    const { model } = scriptedModel(JSON.stringify(good));
    await generateStructured({ ...deps({ rung: "json-object" }), model });
    expect(model.doGenerateCalls[0]?.reasoning).toBeUndefined();
  });

  it("returns the parsed object on the strict rung and reports the rung", async () => {
    const { model, calls } = scriptedModel(JSON.stringify(good));
    const result = await generateStructured<Outline>({ ...deps(), model });
    expect(result.value).toEqual(good);
    expect(result.repairRounds).toBe(0);
    expect(result.rungUsed).toBe("strict");
    expect(calls).toHaveLength(1);
  });

  it("repairs once when the reply fails the schema, with the issue path in the repair prompt", async () => {
    // First reply: objectives too short -> Zod issue on `objectives`. Second reply: valid.
    const { model, calls } = scriptedModel(
      JSON.stringify({ title: "Attention", objectives: ["only one"] }),
      JSON.stringify(good),
    );
    const result = await generateStructured<Outline>({ ...deps({ rung: "none" }), model });
    expect(result.value).toEqual(good);
    expect(result.repairRounds).toBe(1);
    expect(calls).toHaveLength(2);
    // The repair prompt must still carry the SCHEMA (not just the issue bullet, which also
    // contains the word "objectives") — on the none rung the prompt is the only schema channel.
    const secondPrompt = JSON.stringify(calls[1].prompt);
    expect(secondPrompt).toContain("objectives");
    expect(secondPrompt).toContain("JSON Schema");
  });

  it("throws StructuredOutputError with the issues after maxRepair failures", async () => {
    const { model, calls } = scriptedModel(JSON.stringify({ title: "Attention", objectives: [] }));
    const attempt = generateStructured<Outline>({ ...deps({ rung: "none", maxRepair: 1 }), model });
    await expect(attempt).rejects.toBeInstanceOf(StructuredOutputError);
    expect(calls).toHaveLength(2); // initial + one repair
    await attempt.catch((error: StructuredOutputError) => {
      expect(error.issues.length).toBeGreaterThan(0);
      expect(error.issues[0].path).toBe("objectives");
      // Every round's issues are kept, oldest first; the last round equals `issues`.
      expect(error.history).toHaveLength(2);
      expect(error.history.at(-1)).toEqual(error.issues);
    });
  });

  it("parses a fenced block on the none rung", async () => {
    const { model, calls } = scriptedModel(`\`\`\`json\n${JSON.stringify(good)}\n\`\`\``);
    const result = await generateStructured<Outline>({ ...deps({ rung: "none" }), model });
    expect(result.value).toEqual(good);
    expect(result.rungUsed).toBe("none");
    // The none rung has no schema channel, so the JSON Schema must travel inside the prompt.
    expect(JSON.stringify(calls[0].prompt)).toContain("objectives");
    expect(JSON.stringify(calls[0].prompt)).toContain("JSON Schema");
  });

  it("parses a block that has prose around it on the none rung", async () => {
    const { model } = scriptedModel(`Sure, here is the outline:\n\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\`\n\nLet me know if you want changes.`);
    const result = await generateStructured<Outline>({ ...deps({ rung: "none" }), model });
    expect(result.value).toEqual(good);
  });

  it("uses Output.json on the json-object rung and validates with the schema", async () => {
    const { model } = scriptedModel(JSON.stringify(good));
    const result = await generateStructured<Outline>({ ...deps({ rung: "json-object" }), model });
    expect(result.value).toEqual(good);
    expect(result.rungUsed).toBe("json-object");
  });

  it("rethrows AbortError when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const { model } = scriptedModel(JSON.stringify(good));
    await expect(
      generateStructured<Outline>({ ...deps(), model, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
