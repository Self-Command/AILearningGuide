import { describe, expect, it } from "vitest";
import type { CoursePackage } from "@app/lib/course-validator/types";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import {
  cardInfoDeclarations,
  checkpointBlock,
  moduleId,
  moduleOrder,
  moduleSlug,
  moduleStateVersion,
  objectivesAndGlossary,
  stepsAndInstructions,
  unescapeQuoted,
} from "../../../scripts/lib/module-source";
import { compileCourse } from "./compile-course";
import { jsonLine, tsArray, tsString } from "../../../scripts/lib/format";

const LAB_SOURCE = `import { useState } from "react";
import { LabSurface } from "@app/module-sdk";
export default function Explore() {
  const [n, setN] = useState(0);
  return <LabSurface label="Attention heatmap"><button onClick={() => setN(n + 1)}>{n}</button></LabSurface>;
}`;

const CARD_INFO = {
  "Attention heatmap": {
    title: "Every query–key route at once",
    summary: "One cell per query and key pair, shaded by the weight the model gives that route after softmax.",
    whatYouSee: ["One row per query.", "One column per key."],
    howItWorks: ["Scores are divided by the square root of the head dimension.", "Softmax turns them into shares."],
    limits: ["In this lab: the sentence is fixed.", "In general: attention is not an explanation."],
  },
};

/** A course the studio would hand over: the validator's valid package plus a lab and its card-info. */
function studioPackage(): CoursePackage {
  const base = makePackage();
  return { ...base, labSource: LAB_SOURCE, cardInfo: CARD_INFO };
}

const OPTS = { id: "module-63-my-lab", order: 63, group: "frontiers" as const };

describe("format helpers", () => {
  it("escapes double quotes and backslashes the way the extractors decode them", () => {
    expect(tsString('a "quoted" term')).toBe('"a \\"quoted\\" term"');
    expect(JSON.parse(tsString("back\\slash"))).toBe("back\\slash");
  });

  it("lays an array out one item per line with a trailing comma", () => {
    expect(tsArray(["a", "b"])).toBe('[\n    "a",\n    "b",\n  ]');
  });

  it("serialises a value onto one line for frontmatter", () => {
    expect(jsonLine(["a", "b"])).toBe('["a","b"]');
  });
});

describe("compileCourse", () => {
  const files = compileCourse(studioPackage(), OPTS);

  it("emits exactly the nine files a module needs", () => {
    expect(Object.keys(files).sort()).toEqual(
      [
        "Explore.tsx",
        "assets.json",
        "card-info.ts",
        "content/plain.mdx",
        "content/simple.mdx",
        "content/standard.mdx",
        "lab.source.ts",
        "module.ts",
        "scenes.ts",
      ].sort(),
    );
  });

  it("emits module.ts so every extractor reads back the package's values", () => {
    const source = files["module.ts"];
    const pkg = studioPackage();
    expect(moduleId(source)).toBe("module-63-my-lab");
    expect(moduleSlug(source)).toBe(pkg.slug);
    expect(moduleOrder(source)).toBe(63);
    expect(moduleStateVersion(source)).toBe(1);

    expect(stepsAndInstructions(source)).toEqual({ steps: pkg.steps, instructions: pkg.stepInstructions });
    expect(objectivesAndGlossary(source)).toEqual({
      objectives: pkg.objectives,
      // The extractor returns the term with its source escapes still encoded; decode before comparing.
      glossaryTerms: pkg.glossary.map((entry) => tsString(entry.term).slice(1, -1)),
    });

    const questions = checkpointBlock(source).questions;
    expect(questions.length).toBeGreaterThanOrEqual(3);
    // `prompt` must be the first key of every question object: the checkpoint parser splits on
    // `(?=\{\s*prompt:)`, so a question whose first key were anything else would be mis-split.
    // Reading every prompt back through the real parser proves the shape, not just the count.
    expect(questions.map((question) => question.prompt)).toEqual(pkg.checkpoint.map((question) => question.prompt));
  });

  it("keeps the lab source byte-identical", () => {
    expect(files["lab.source.ts"]).toBe(LAB_SOURCE);
  });

  it("writes one card-info entry per label, in the shape the checker slices", () => {
    const pkg = studioPackage();
    const declarations = cardInfoDeclarations(files["card-info.ts"]);
    expect(declarations.map((entry) => entry.label)).toEqual(Object.keys(pkg.cardInfo));
    for (const bullet of ["whatYouSee", "howItWorks", "limits"]) {
      const count = files["card-info.ts"].match(new RegExp(`^ {6}"`, "gm"))?.length ?? 0;
      expect(count).toBeGreaterThan(0);
    }
  });

  it("rebuilds identical frontmatter on all three lessons and keeps each body byte-identical", () => {
    const pkg = studioPackage();
    const termsLines = new Set<string>();
    for (const mode of ["simple", "plain", "standard"] as const) {
      const mdx = files[`content/${mode}.mdx`];
      expect(mdx.startsWith("---\n")).toBe(true);
      const [frontmatter, ...rest] = mdx.slice(4).split("\n---\n");
      expect(frontmatter).toContain(`objectives: ${jsonLine(pkg.objectives)}`);
      termsLines.add(frontmatter.split("\n").find((line) => line.startsWith("terms:"))!);
      // The body after the rebuilt frontmatter is exactly the package's body after its own.
      const packageBody = pkg.content[mode].replace(/^---\n[\s\S]*?\n---\n/, "");
      expect(rest.join("\n---\n")).toBe(packageBody);
    }
    expect(termsLines.size).toBe(1);
    expect([...termsLines][0]).toBe(`terms: ${jsonLine(pkg.glossary.map((entry) => entry.term))}`);
  });

  it("round-trips a glossary term that contains a double quote", () => {
    const pkg = studioPackage();
    pkg.glossary[0] = { term: 'the "query" vector', definition: pkg.glossary[0].definition };
    const source = compileCourse(pkg, OPTS)["module.ts"];
    expect(unescapeQuoted(objectivesAndGlossary(source).glossaryTerms[0])).toBe('the "query" vector');
  });
});
