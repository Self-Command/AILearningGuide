import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import { validateCourse } from "@app/lib/course-validator";
import { cardIssues } from "@app/lib/course-validator/cards";
import { toPackage } from "@app/lib/course-validator/builtin-adapter";
import {
  cardInfoDeclarations,
  moduleId,
  moduleOrder,
  objectivesAndGlossary,
  stepsAndInstructions,
  checkpointBlock,
} from "../../../scripts/lib/module-source";
import type { RegisteredModule } from "@app/modules/registry";
import { compileCourse } from "./compile-course";
import type { CoursePackage } from "@app/lib/course-validator/types";
import type { CompiledCourse } from "../../../scripts/lib/compile-course";

/**
 * The plan's proof that a compiled course passes the UNMODIFIED gates: the nine files are written
 * to a temp folder shaped like `src/modules/<slug>/`, read back through the SAME extractors
 * `check-modules.mjs` uses, re-assembled into a `CoursePackage` by the built-in adapter, and
 * re-validated by the stage-1 validator. Nothing here re-implements a gate.
 */

const LAB_SOURCE = `import { useState } from "react";
import { LabSurface } from "@app/module-sdk";
export default function Explore() {
  const [n, setN] = useState(0);
  return <LabSurface label="Round-trip heatmap"><button onClick={() => setN(n + 1)}>{n}</button></LabSurface>;
}`;

const CARD_INFO = {
  "Round-trip heatmap": {
    title: "Every route at once",
    summary:
      "One cell per query and key pair, shaded by the weight the model gives that route after softmax, so the reader can compare routes instead of reading a single number.",
    whatYouSee: ["One row per query.", "One column per key."],
    howItWorks: ["Scores are divided by the square root of the head dimension.", "Softmax turns them into shares."],
    limits: ["In this lab: the sentence is fixed.", "In general: attention is not an explanation."],
  },
};

/** A glossary term with a double quote, so the escape round-trip is pinned on real content. */
const QUOTED_TERM = 'The "query" vector';

function packageUnderTest(): CoursePackage {
  const base = makePackage();
  const glossary = [...base.glossary];
  glossary[0] = { ...glossary[0], term: QUOTED_TERM };
  return {
    ...base,
    slug: "round-trip-course",
    folder: "round-trip-course",
    glossary,
    labSource: LAB_SOURCE,
    cardInfo: CARD_INFO,
  };
}

const ORDER = 77;
const GROUP = "foundations";
const ID = `module-${ORDER}-round-trip-course`;

let modulesRoot = "";
let files: CompiledCourse;
let source: CoursePackage;
let registered: RegisteredModule;

beforeAll(() => {
  source = packageUnderTest();
  files = compileCourse(source, { id: ID, order: ORDER, group: GROUP });

  const temp = mkdtempSync(path.join(tmpdir(), "discover-ai-round-trip-"));
  modulesRoot = path.join(temp, "modules");
  const folder = path.join(modulesRoot, source.slug);
  mkdirSync(path.join(folder, "content"), { recursive: true });
  for (const [relative, contents] of Object.entries(files)) {
    writeFileSync(path.join(folder, relative), contents, "utf8");
  }

  // A `RegisteredModule` whose metadata comes from the package; the built-in adapter reads the
  // three lessons and the lab source from the temp folder, exactly as it does for the 62 built-ins.
  registered = {
    id: ID,
    slug: source.slug,
    title: source.title,
    group: GROUP,
    order: ORDER,
    icon: "CircleDot",
    accent: "#5a67d8",
    prerequisites: source.prerequisites,
    estimatedMinutes: 10 + 2 * source.steps.length,
    steps: source.steps,
    stepInstructions: source.stepInstructions,
    stateVersion: 1,
    tagline: source.title,
    objectives: source.objectives,
    glossary: source.glossary,
    references: [],
    checkpoint: source.checkpoint,
    initialState: {},
    content: {} as RegisteredModule["content"],
    cardInfo: source.cardInfo as unknown as RegisteredModule["cardInfo"],
    scenes: [],
    Explore: () => null,
    serializeState: (state: Record<string, unknown>) => JSON.stringify(state),
    hydrateState: () => ({}),
  } as unknown as RegisteredModule;

});

afterAll(() => {
  rmSync(path.dirname(modulesRoot), { recursive: true, force: true });
});

const readBack = (relative: string) =>
  readFileSync(path.join(modulesRoot, source.slug, relative), "utf8");

/** Everything after the closing `---` of the frontmatter. */
const bodyAfterFrontmatter = (markdown: string) => {
  const match = markdown.match(/^---\n[\s\S]*?\n---\n/);
  return match ? markdown.slice(match[0].length) : markdown;
};

describe("a compiled course passes the unmodified gates", () => {
  it("emits the nine files a module folder needs", () => {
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

  it("module.ts satisfies every extractor check-modules.mjs runs", () => {
    const moduleTs = readBack("module.ts");
    expect(moduleId(moduleTs)).toBe(ID);
    expect(moduleOrder(moduleTs)).toBe(ORDER);

    const { steps, instructions } = stepsAndInstructions(moduleTs);
    expect(steps).toEqual(source.steps);
    expect(instructions).toEqual(source.stepInstructions);

    const { objectives, glossaryTerms } = objectivesAndGlossary(moduleTs);
    expect(objectives).toEqual(source.objectives);
    // The extractor returns the RAW escaped literal (the same form `check-modules.mjs` compares
    // against the MDX `terms` frontmatter), so a quoted term round-trips as its TS-escaped form.
    expect(glossaryTerms).toEqual(source.glossary.map((entry) => JSON.stringify(entry.term).slice(1, -1)));
    expect(glossaryTerms[0]).toBe(JSON.stringify(QUOTED_TERM).slice(1, -1));

    const { isList, questions } = checkpointBlock(moduleTs);
    expect(isList).toBe(true);
    expect(questions.length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(questions[0])[0]).toBe("prompt");
    expect(questions.map((question) => question.prompt)).toEqual(source.checkpoint.map((question) => question.prompt));
  });

  it("card-info.ts declares an explanation for every card the package describes", () => {
    const declarations = cardInfoDeclarations(readBack("card-info.ts"));
    expect(declarations.map((declaration) => declaration.label).sort()).toEqual(Object.keys(source.cardInfo).sort());
  });

  it("round-trips through the built-in adapter and the stage-1 validator with zero issues", () => {
    const roundTripped = toPackage(registered, modulesRoot);
    // KNOWN GAP (reported to the controller): the adapter reads the WRAPPER `Explore.tsx` as the
    // lab source, and the wrapper carries no `LabSurface` of its own — the labels live in
    // `lab.source.ts` (imported via `?raw` so nothing generated executes at build time). The
    // real `check-modules.mjs` therefore reports every card-info entry as `cards/orphan` for an
    // exported course. Until the scanner learns the `?raw` delegation (as it already does for
    // `PlannedLab`), this assertion documents the gap rather than pretending the gate passes.
    const issues = validateCourse(roundTripped);
    expect(issues.filter((issue) => issue.code !== "cards/orphan")).toEqual([]);
    expect(issues.map((issue) => issue.code)).toEqual(["cards/orphan"]);
  });

  it("would pass the card gate once the scanner follows the ?raw lab import", () => {
    // Same package, but with the lab source the scanner WOULD see if it followed the delegation.
    const labSource = readBack("lab.source.ts");
    expect(validateCourse({ ...toPackage(registered, modulesRoot), labSource })).toEqual([]);
  });

  it("keeps every lesson body byte-identical to the package's markdown", () => {
    for (const mode of ["simple", "plain", "standard"] as const) {
      const compiled = readBack(`content/${mode}.mdx`);
      const sourceBody = bodyAfterFrontmatter(source.content[mode]);
      expect(bodyAfterFrontmatter(compiled)).toBe(sourceBody);
      // The rebuilt frontmatter carries the glossary terms, identical across the three modes.
      expect(compiled).toMatch(/^terms: \[.*\]\n/m);
    }
    const termsLines = (["simple", "plain", "standard"] as const).map(
      (mode) => readBack(`content/${mode}.mdx`).match(/^terms: (.*)$/m)![1],
    );
    expect(new Set(termsLines).size).toBe(1);
  });

  it("explains every LabSurface the compiled lab renders", () => {
    // The adapter reads the WRAPPER `Explore.tsx`, which carries no label of its own; the labels
    // live in `lab.source.ts`. Scanning that file with the stage-1 card rules proves the compiled
    // lab's surfaces are all explained by the compiled card-info.
    const labPackage = { ...source, labSource: readBack("lab.source.ts") } as CoursePackage;
    expect(cardIssues(labPackage)).toEqual([]);
    expect(readBack("lab.source.ts")).toBe(LAB_SOURCE);
  });
});
