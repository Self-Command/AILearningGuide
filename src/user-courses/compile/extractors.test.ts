import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error — untyped ESM script shared with `npm run check:modules` (the cards.ts precedent)
import { cardInfoDeclarations, checkpointBlock, moduleId, moduleOrder, moduleSlug, moduleStateVersion, objectivesAndGlossary, quotedStringsOf, stepsAndInstructions, unescapeQuoted } from "../../../scripts/lib/module-source.mjs";

/** The shape `cardInfoDeclarations` returns, narrowed for the test's assertions. */
interface Declaration {
  label: string;
  index: number;
}
const declarationsOf = (source: string): Declaration[] => cardInfoDeclarations(source) as Declaration[];

// This file is src/user-courses/compile/; three levels up is the project root, then src/modules.
const modulesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "src", "modules");
const attention = readFileSync(path.join(modulesRoot, "attention", "module.ts"), "utf8");
const attentionCards = readFileSync(path.join(modulesRoot, "attention", "card-info.ts"), "utf8");

describe("module-source extractors on a real module", () => {
  it("read the literal id, slug, order and stateVersion", () => {
    expect(moduleId(attention)).toBe("module-08-attention");
    expect(moduleSlug(attention)).toBe("attention");
    expect(moduleOrder(attention)).toBe(19);
    expect(moduleStateVersion(attention)).toBe(3);
  });

  it("return undefined and NaN when a field is absent rather than throwing", () => {
    expect(moduleId("export default {}")).toBeUndefined();
    expect(moduleSlug("")).toBeUndefined();
    expect(moduleOrder("")).toBeNaN();
    expect(moduleStateVersion("")).toBeNaN();
  });

  it("split steps from stepInstructions with one entry per step", () => {
    const { steps, instructions } = stepsAndInstructions(attention);
    expect(steps).toHaveLength(6);
    expect(instructions).toHaveLength(6);
    expect(steps[0]).toBe("Choose a query");
    expect(instructions[0]).toMatch(/^Click a word chip/);
  });

  it("count a steps block the same whether or not its last item has a trailing comma", () => {
    const plain = `const x = { steps: ["One", "Two"], stepInstructions: ["a", "b"], stateVersion: 1 };`;
    const trailing = `const x = { steps: ["One", "Two",], stepInstructions: ["a", "b",], stateVersion: 1 };`;
    expect(stepsAndInstructions(plain)).toEqual({ steps: ["One", "Two"], instructions: ["a", "b"] });
    expect(stepsAndInstructions(trailing)).toEqual({ steps: ["One", "Two"], instructions: ["a", "b"] });
  });

  it("return empty lists when the arrays are not literal", () => {
    expect(stepsAndInstructions("const steps = makeSteps();")).toEqual({ steps: [], instructions: [] });
  });

  it("read the objectives and the glossary terms in order", () => {
    const { objectives, glossaryTerms } = objectivesAndGlossary(attention);
    expect(objectives).toHaveLength(5);
    expect(objectives[0]).toBe("Distinguish queries, keys, and values");
    expect(glossaryTerms.length).toBeGreaterThanOrEqual(6);
    expect(glossaryTerms[0]).toBe("Query");
    expect(glossaryTerms).toContain("Causal mask");
  });

  it("parse the checkpoint list with prompt first in every question", () => {
    const { isList, questions } = checkpointBlock(attention);
    expect(isList).toBe(true);
    expect(questions.length).toBeGreaterThanOrEqual(3);
    for (const question of questions) {
      expect(question.prompt.length).toBeGreaterThan(0);
      expect(question.options.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("list every card-info declaration with its label and offset", () => {
    const declarations = declarationsOf(attentionCards);
    // The attention lab renders three cards; each has exactly one explanation.
    expect(declarations.map((item) => item.label)).toEqual([
      "Model attention routing diagram",
      "Attention matrix",
      "Query key value inspector",
    ]);
    for (const declaration of declarations) {
      expect(declaration.label.length).toBeGreaterThan(0);
      expect(declaration.index).toBeGreaterThanOrEqual(0);
      expect(attentionCards.slice(declaration.index)).toMatch(/^ {2}"/);
    }
  });
});

describe("quoted helpers", () => {
  it("unescape a quoted literal the way the script always has", () => {
    expect(unescapeQuoted("plain")).toBe("plain");
    expect(unescapeQuoted(String.raw`with \"quotes\"`)).toBe('with "quotes"');
    expect(unescapeQuoted(String.raw`line\nbreak`)).toBe("line\nbreak");
  });

  it("return each quoted literal with its quotes, so a count is a length and unquoteList strips them", () => {
    const block = String.raw`"a", "b \"c\"", "d"`;
    expect(quotedStringsOf(block)).toEqual([`"a"`, String.raw`"b \"c\""`, `"d"`]);
    expect(quotedStringsOf("")).toEqual([]);
    expect(quotedStringsOf(undefined)).toEqual([]);
  });
});
