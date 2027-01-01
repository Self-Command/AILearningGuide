import { describe, expect, it } from "vitest";
import { assembleLesson, LESSON_HEADINGS, type OutlineLike } from "./lesson";
import type { ExplanationMode } from "@app/lib/course-validator/types";

const outline: OutlineLike = {
  slug: "attention-basics",
  title: "Attention basics",
  tagline: "See how each token picks the others it reads.",
  objectives: ["Explain queries, keys and values", "Read an attention pattern"],
  prerequisites: [],
  glossary: [
    { term: "Query", definition: "What a position looks for." },
    { term: "Key", definition: "What a position offers." },
    { term: "Value", definition: "What a position carries." },
    { term: "Weight", definition: "The share a route gets." },
    { term: "Head", definition: "One set of projections." },
    { term: "Mask", definition: "The rule that hides later positions." },
  ],
  steps: ["Choose a query", "Compare keys", "Mix values"],
  stepInstructions: ["Click a word.", "Click a cell.", "Step to Mix."],
};

describe("assembleLesson", () => {
  it("writes the frontmatter as one-line JSON arrays matching the glossary order", () => {
    const lesson = assembleLesson("plain", {}, outline);
    expect(lesson.startsWith("---\n")).toBe(true);
    expect(lesson).toContain(`objectives: ${JSON.stringify(outline.objectives)}`);
    expect(lesson).toContain(`terms: ${JSON.stringify(outline.glossary.map((item) => item.term))}`);
    expect(lesson.indexOf("terms:")).toBeLessThan(lesson.indexOf("\n---\n", 4));
  });

  it("lays out the seven headings in order, Standard style", () => {
    const lesson = assembleLesson("standard", { "What it is": "Body." }, outline);
    const positions = LESSON_HEADINGS.map((heading) => lesson.indexOf(`## ${heading}`));
    expect(positions.every((position) => position > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("uses the curly apostrophe in Why it’s here", () => {
    expect(assembleLesson("plain", {}, outline)).toContain("## Why it’s here");
  });

  it("renders a missing section as an empty body under its heading", () => {
    const lesson = assembleLesson("plain", {}, outline);
    expect(lesson).toContain("## What it is\n\n## Why it’s here");
  });

  it("places a written section body under its heading", () => {
    const lesson = assembleLesson("simple", { "What to notice": "Notice the bars." }, outline);
    expect(lesson).toContain("## What to notice\n\nNotice the bars.");
  });

  it("keeps every mode on the same headings", () => {
    for (const mode of ["simple", "plain", "standard"] as ExplanationMode[]) {
      const lesson = assembleLesson(mode, {}, outline);
      for (const heading of LESSON_HEADINGS) expect(lesson).toContain(`## ${heading}`);
    }
  });
});
