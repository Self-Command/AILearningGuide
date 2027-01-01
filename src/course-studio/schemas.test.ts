import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Reference } from "@app/module-sdk";
import type { CourseCardInfo, CourseCheckpoint } from "@app/lib/course-validator/types";
import {
  CheckpointSchema,
  LabSchema,
  OutlineSchema,
  ReferencesSchema,
  SectionSchema,
  jsonSchemaFor,
  schemaFor,
} from "./schemas";

/**
 * Fixtures mirror the real `attention` module: 5 objectives, 6 steps with 6 instructions,
 * 19 glossary terms, 14 references, and checkpoints whose `objective` indices stay below 5.
 */
const outline = {
  slug: "attention",
  title: "Attention",
  tagline: "Explore how each token compares its query with other tokens' keys.",
  objectives: [
    "Distinguish queries, keys, and values",
    "Read an attention pattern without over-interpreting it",
    "Tell a head that follows content from one that reads a fixed distance",
    "Explain what the causal mask changes",
    "Say why scores are divided by the square root of the head dimension",
  ],
  prerequisites: ["module-07-next-token-prediction"],
  glossary: Array.from({ length: 19 }, (_, index) => ({
    term: `Term ${index + 1}`,
    definition: `Definition ${index + 1} that states the mechanism and its caveat.`,
  })),
  steps: ["Choose a query", "Compare keys", "Scale and normalize", "Mix values", "Lift the mask", "Test a route"],
  stepInstructions: [
    "Click a word chip to make it the query.",
    "Click a heatmap cell and compare the Q and K chips.",
    "Step through Score and Softmax.",
    "Step to Mix and read the Mixed value chip.",
    "Set Mask to Bidirectional and read on later characters.",
    "Press Pronoun sentence and move the head slider.",
  ],
};

const reference: Reference = {
  authors: "Simon J. D. Prince",
  title: "Understanding Deep Learning",
  source: "MIT Press, free to read online",
  year: 2023,
  url: "https://udlbook.github.io/udlbook/",
  note: "Chapter 12 builds dot-product self-attention step by step.",
};

const sevenReferences = Array.from({ length: 7 }, (_, index) => ({
  ...reference,
  url: `https://example.org/ref-${index}`,
}));

const cardInfo: Record<string, CourseCardInfo> = {
  "Attention matrix": {
    title: "Every query–key route at once",
    summary:
      "One grid cell per query and key pair. A brighter cell means that query reads that key more strongly, and the row for each query sums to one share in total.",
    whatYouSee: ["Rows are queries in sentence order.", "Columns are keys in sentence order."],
    howItWorks: ["Each cell is the softmax over one query's scaled scores.", "The values are mixed by these shares."],
    controls: ["Mask switches between causal and bidirectional."],
    notice: ["A row that lights up on the previous token is a positional habit."],
    limits: ["In this lab: the sentence is fixed and short.", "In general: a pattern is evidence about routing, not an explanation."],
  },
};

const checkpoint: CourseCheckpoint[] = [
  { prompt: "What does a high attention weight mean?", options: ["x", "y", "z"], answer: 1, explanation: "A weight is a share of the mixed value.", objective: 0 },
  { prompt: "What does the causal mask change?", options: ["x", "y", "z"], answer: 2, explanation: "It sets later positions' weights to exactly zero.", objective: 3 },
  { prompt: "Where does this lab break?", options: ["x", "y", "z"], answer: 0, explanation: "The sentence is fixed and short.", objective: 4 },
];

describe("OutlineSchema", () => {
  it("accepts a fixture that mirrors the attention module", () => {
    expect(OutlineSchema.safeParse(outline).success).toBe(true);
  });
  it("rejects a steps / stepInstructions length mismatch", () => {
    const result = OutlineSchema.safeParse({ ...outline, stepInstructions: outline.stepInstructions.slice(0, 5) });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message).join("\n")).toMatch(/one instruction per step/i);
    }
  });
  it("rejects only two objectives (the minimum is three)", () => {
    const result = OutlineSchema.safeParse({ ...outline, objectives: outline.objectives.slice(0, 2) });
    expect(result.success).toBe(false);
  });
  it("rejects a glossary with fewer than six terms", () => {
    const result = OutlineSchema.safeParse({ ...outline, glossary: outline.glossary.slice(0, 5) });
    expect(result.success).toBe(false);
  });
  it("rejects an unknown key (strict object)", () => {
    const result = OutlineSchema.safeParse({ ...outline, extra: "nope" });
    expect(result.success).toBe(false);
  });
});

describe("ReferencesSchema", () => {
  it("accepts seven to fifteen references", () => {
    expect(ReferencesSchema.safeParse({ references: sevenReferences }).success).toBe(true);
    expect(ReferencesSchema.safeParse({ references: Array.from({ length: 15 }, (_, i) => ({ ...reference, url: `https://example.org/${i}` })) }).success).toBe(true);
  });
  it("rejects six references", () => {
    expect(ReferencesSchema.safeParse({ references: sevenReferences.slice(0, 6) }).success).toBe(false);
  });
  it("rejects sixteen references", () => {
    expect(
      ReferencesSchema.safeParse({ references: Array.from({ length: 16 }, (_, i) => ({ ...reference, url: `https://example.org/${i}` })) }).success,
    ).toBe(false);
  });
  it("rejects a reference missing its note", () => {
    const { note: _note, ...withoutNote } = reference;
    expect(ReferencesSchema.safeParse({ references: [{ ...withoutNote, url: "https://example.org/a" }, ...sevenReferences.slice(1)] }).success).toBe(false);
  });
});

describe("SectionSchema, LabSchema, CheckpointSchema", () => {
  it("SectionSchema takes a markdown body", () => {
    expect(SectionSchema.safeParse({ markdown: "## What it is\n\nA paragraph." }).success).toBe(true);
    expect(SectionSchema.safeParse({ markdown: "" }).success).toBe(false);
  });
  it("LabSchema takes source and a card-info map", () => {
    expect(LabSchema.safeParse({ source: "export default () => <p>hi</p>;", cardInfo }).success).toBe(true);
    expect(LabSchema.safeParse({ source: "", cardInfo }).success).toBe(false);
    expect(LabSchema.safeParse({ source: "x", cardInfo: { Heatmap: { title: "t" } } }).success).toBe(false);
  });
  it("CheckpointSchema takes at least three questions whose objective index is in range", () => {
    expect(CheckpointSchema(5).safeParse({ checkpoint }).success).toBe(true);
    const outOfRange = CheckpointSchema(5).safeParse({
      checkpoint: [...checkpoint.slice(0, 2), { ...checkpoint[2], objective: 5 }],
    });
    expect(outOfRange.success).toBe(false);
    if (!outOfRange.success) {
      expect(outOfRange.error.issues.map((issue) => issue.message).join("\n")).toMatch(/objective/i);
    }
  });
  it("CheckpointSchema rejects fewer than three questions", () => {
    expect(CheckpointSchema(5).safeParse({ checkpoint: checkpoint.slice(0, 2) }).success).toBe(false);
  });
});

describe("schemaFor / jsonSchemaFor", () => {
  it("returns the schema for every step", () => {
    expect(schemaFor("outline")).toBe(OutlineSchema);
    expect(schemaFor("research")).toBe(ReferencesSchema);
    expect(schemaFor("content")).toBe(SectionSchema);
    expect(schemaFor("lab")).toBe(LabSchema);
    expect(schemaFor("checkpoint", 5)).toBeInstanceOf(z.ZodType);
  });
  it("jsonSchemaFor produces a JSON Schema object with an object root", () => {
    for (const step of ["outline", "research", "content", "lab"] as const) {
      const json = jsonSchemaFor(step);
      expect(json.type).toBe("object");
      expect(typeof json.properties).toBe("object");
    }
    expect(jsonSchemaFor("checkpoint", 5).type).toBe("object");
  });
  it("jsonSchemaFor keeps the outline's required keys", () => {
    const json = jsonSchemaFor("outline") as { required?: string[] };
    expect(json.required).toEqual(
      expect.arrayContaining(["slug", "title", "tagline", "objectives", "prerequisites", "glossary", "steps", "stepInstructions"]),
    );
  });
});
