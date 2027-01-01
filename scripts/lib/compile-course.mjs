import { jsonLine, tsArray, tsString } from "./format.mjs";

/**
 * Compiles a validated `CoursePackage` into the nine files a built-in module is made of.
 *
 * The output is read back by `check-modules.mjs`'s regexes (`module-source.mjs`), so every
 * literal here follows the canonical shape: the field order in `module.ts` is the order the
 * extractors expect (`steps` → `stepInstructions` → `stateVersion`, `objectives` → `glossary` →
 * `checkpoint`), `prompt` is the first key of every checkpoint question, and a card-info entry
 * opens with two spaces, a quoted label, and a brace. `Explore.tsx` imports the lab as a `?raw`
 * string and renders it through the Stage 5B sandbox, so nothing the model wrote is evaluated
 * when the module is built.
 */

/** The `module.ts` of an exported course, in the field order the extractors rely on. */
export function moduleSource(pkg, opts) {
  const lines = [
    'import type { ModuleDefinition, ModuleState } from "@app/module-sdk";',
    'import Explore from "./Explore";',
    "",
    "const initialState: ModuleState = {};",
    "",
    "const definition: ModuleDefinition = {",
    `  id: ${tsString(opts.id)},`,
    `  slug: ${tsString(pkg.slug)},`,
    `  title: ${tsString(pkg.title)},`,
    `  group: ${tsString(opts.group)},`,
    `  order: ${opts.order},`,
    `  icon: ${tsString(opts.icon ?? "CircleDot")},`,
    `  accent: ${tsString(opts.accent ?? "#5a67d8")},`,
    `  prerequisites: ${tsArray(pkg.prerequisites)},`,
    `  estimatedMinutes: ${10 + 2 * pkg.steps.length},`,
    `  steps: ${tsArray(pkg.steps)},`,
    `  stepInstructions: ${tsArray(pkg.stepInstructions)},`,
    "  stateVersion: 1,",
    `  tagline: ${tsString(pkg.title)},`,
    `  objectives: ${tsArray(pkg.objectives)},`,
    `  glossary: ${glossarySource(pkg.glossary)},`,
    `  checkpoint: ${checkpointSource(pkg.checkpoint)},`,
    "  initialState,",
    "  Explore,",
    "  serializeState: (state) => JSON.stringify(state),",
    "  hydrateState: (value) => {",
    "    try {",
    "      return { ...JSON.parse(value) };",
    "    } catch {",
    "      return {};",
    "    }",
    "  },",
    "};",
    "",
    "export default definition;",
    "",
  ];
  return lines.join("\n");
}

/** The `glossary` array; `term` precedes `definition` inside every entry, as the extractors read. */
export function glossarySource(glossary) {
  if (glossary.length === 0) return "[]";
  const entries = glossary.map(
    (entry) => `  {\n    term: ${tsString(entry.term)},\n    definition: ${tsString(entry.definition)},\n  },`,
  );
  return `[\n${entries.join("\n")}\n  ]`;
}

/** The `checkpoint` array; `prompt` is the first key so the parser can split on it. */
export function checkpointSource(checkpoint) {
  if (checkpoint.length === 0) return "[]";
  const questions = checkpoint.map((question) => {
    const fields = [
      `      prompt: ${tsString(question.prompt)},`,
      `      options: ${tsArray(question.options, 8)},`,
      `      answer: ${question.answer},`,
      `      explanation: ${tsString(question.explanation)},`,
    ];
    if (question.objective !== undefined) fields.push(`      objective: ${question.objective},`);
    return `    {\n${fields.join("\n")}\n    },`;
  });
  return `[\n${questions.join("\n")}\n  ]`;
}

/** The `card-info.ts`; every entry opens with `  "<label>": {` and every bullet sits at six spaces. */
export function cardInfoSource(cardInfo) {
  const entries = Object.entries(cardInfo).map(([label, info]) => {
    // `check-modules.mjs` counts bullets with `^ {6}"`, so items sit at six spaces and the
    // closing bracket at four — the same shape as the hand-written `attention/card-info.ts`.
    const list = (items) => (items === undefined ? null : tsArray(items, 6));
    const fields = [
      `    title: ${tsString(info.title)},`,
      `    summary: ${tsString(info.summary)},`,
      `    whatYouSee: ${list(info.whatYouSee)},`,
      `    howItWorks: ${list(info.howItWorks)},`,
    ];
    if (info.controls !== undefined) fields.push(`    controls: ${list(info.controls)},`);
    if (info.notice !== undefined) fields.push(`    notice: ${list(info.notice)},`);
    fields.push(`    limits: ${list(info.limits)},`);
    return `  ${tsString(label)}: {\n${fields.join("\n")}\n  },`;
  });
  return [
    'import type { ModuleCardInfo } from "@app/module-sdk";',
    "",
    "const cardInfo: ModuleCardInfo = {",
    ...entries,
    "};",
    "",
    "export default cardInfo;",
    "",
  ].join("\n");
}

/** A lesson with its frontmatter rebuilt; the body is the package's body, byte for byte. */
export function lessonSource(markdown, objectives, terms) {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, "");
  return `---\nobjectives: ${jsonLine(objectives)}\nterms: ${jsonLine(terms)}\n---\n${body}`;
}

/** `Explore.tsx`: the lab is a `?raw` string rendered through the sandbox, never a static import. */
const EXPLORE_SOURCE = `import labSource from "./lab.source.ts?raw";
import { UserExplore } from "@app/user-courses/UserExplore";
import type { ModuleContext } from "@app/module-sdk";

export default function Explore(props: ModuleContext) {
  return <UserExplore source={labSource} {...props} />;
}
`;

const SCENES_SOURCE = `import type { LabScene } from "@app/module-sdk";

const scenes: LabScene[] = [];

export default scenes;
`;

const ASSETS_SOURCE = `{
  "assets": []
}
`;

/** Compiles the package into the nine files a module folder holds. */
export function compileCourse(pkg, opts) {
  const terms = pkg.glossary.map((entry) => entry.term);
  return {
    "module.ts": moduleSource(pkg, opts),
    "Explore.tsx": EXPLORE_SOURCE,
    "card-info.ts": cardInfoSource(pkg.cardInfo),
    "scenes.ts": SCENES_SOURCE,
    "assets.json": ASSETS_SOURCE,
    "lab.source.ts": pkg.labSource,
    "content/simple.mdx": lessonSource(pkg.content.simple, pkg.objectives, terms),
    "content/plain.mdx": lessonSource(pkg.content.plain, pkg.objectives, terms),
    "content/standard.mdx": lessonSource(pkg.content.standard, pkg.objectives, terms),
  };
}
