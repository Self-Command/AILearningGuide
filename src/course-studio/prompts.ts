import type { ExplanationMode } from "@app/lib/course-validator/types";

/**
 * The per-step prompts for the course studio pipeline. Each returns `{ system, prompt }`: the
 * system prompt fixes the role and the hard rules; the user prompt carries the step's inputs.
 *
 * These deliberately define their own input types rather than importing the studio types: the
 * steps (Tasks 4–6) adapt, and the prompts stay testable without the schema layer.
 */

export interface Brief {
  topic: string;
  audience: string;
  depth?: string;
  /** Lab titles or ids the learner already knows, as a hint for choosing prerequisites. */
  prerequisitesHint?: string;
}

export interface PromptModule {
  id: string;
  title: string;
  order: number;
  group: string;
}

export interface OutlineLike {
  slug: string;
  title: string;
  tagline: string;
  objectives: string[];
  prerequisites: string[];
  glossary: Array<{ term: string; definition: string }>;
  steps: string[];
  stepInstructions: string[];
}

export interface PromptPair {
  system: string;
  prompt: string;
}

const SYSTEM_ROLE =
  "You are the course author for Discover AI, an interactive guide that teaches how modern AI works. " +
  "You write lessons that help a learner predict an interactive, test that prediction, and name the limits " +
  "of the result. You never market the technology or use mystery as a substitute for mechanism. " +
  "Every claim you make about the lab is tied to a control, a value, or a change the learner can see.";

/** Above this the exact prerequisite list is replaced by per-group summaries. */
export const PREREQUISITE_LIST_LIMIT = 8_000;

/**
 * An excerpt of `docs/CONTENT_STYLE_GUIDE.md` — the shared rules plus the Plain and Simple
 * essentials — kept under 2,500 characters so the content prompt stays small. The full guide is
 * the authority for human authors; the model gets the parts that shape every paragraph.
 */
export const STYLE_EXCERPT = [
  "Style rules for this lesson:",
  "- Lead with the mechanism, not history or importance.",
  "- Keep paragraphs under 80 words and sentences concrete.",
  "- Introduce a term only when it lets the learner notice something more precisely; define it the moment you use it.",
  "- Tie every claim to a visible control, value, or change in the lab.",
  "- Say when a diagram is a projection, simplification, proxy, or toy model.",
  "- Separate correlation, attribution, and causal evidence.",
  "- One number per point: quote the figure that makes the point in the sentence that makes it.",
  "- Open with a question the reader can feel; predict, then look; name the wrong idea you expect, then break it.",
  "- Talk to one reader: 'you' is the learner, 'we' works it out together.",
  "- Depth comes from more short paragraphs and named sub-topics, never from longer paragraphs.",
].join("\n");

/** The reading band for one mode, in the words the content prompt uses. */
function readingBand(mode: ExplanationMode): string {
  switch (mode) {
    case "simple":
      return (
        "Write for an 8th grader (about 13 to 14): grade 7 or below, sentences under 20 words " +
        "(mostly 12 to 16), active voice, everyday words, and a real-world comparison for abstract ideas. " +
        "Keep Plain's facts; drop a minor detail rather than bend it."
      );
    case "plain":
      return (
        "Write at a grade 8 to 10 reading level: everyday words, explain a term before you lean on it, " +
        "connected sentences of 12 to 25 words and none over 30, a concrete example for every core idea, " +
        "and a short analogy that keeps the important structure (say where it stops matching)."
      );
    default:
      return (
        "Use the accepted technical vocabulary, compact equations where useful, and precise qualifiers. " +
        "Define specialised terms near first use. Standard does not mean academic or needlessly formal."
      );
  }
}

/** The markers a mode requires somewhere in its lesson, as instructions the model can follow. */
function markerRules(mode: ExplanationMode): string[] {
  if (mode === "standard") return [];
  return [
    "Include one bold **Try this:** nudge attached to a visible control.",
    "Include one bold **A common mix-up:** correction that names the wrong idea and breaks it.",
  ];
}

function groupModules(modules: readonly PromptModule[]): Array<[string, PromptModule[]]> {
  const byGroup = new Map<string, PromptModule[]>();
  for (const module of modules) {
    const group = byGroup.get(module.group) ?? [];
    group.push(module);
    byGroup.set(module.group, group);
  }
  return [...byGroup.entries()];
}

/** The exact prerequisite list, or per-group summaries once it grows past the limit. */
export function prerequisiteCandidates(modules: readonly PromptModule[]): string {
  const exact = modules.map((module) => `${module.id} | ${module.title} | lab ${module.order}`);
  if (exact.join("\n").length <= PREREQUISITE_LIST_LIMIT) {
    const grouped = groupModules(modules).map(
      ([group, list]) =>
        `## ${group}\n${list.map((module) => `${module.id} | ${module.title} | lab ${module.order}`).join("\n")}`,
    );
    return ["Existing labs you may build on (id | title | lab order), grouped:", ...grouped].join("\n\n");
  }
  const summary = groupModules(modules)
    .map(([group, list]) => {
      const sorted = [...list].sort((a, b) => a.order - b.order);
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      return `${group}: ${sorted.length} labs, first "${first.title}" (lab ${first.order}) to "${last.title}" (lab ${last.order})`;
    })
    .join("\n");
  return [
    "Existing labs, as a summary by group (too many to list exactly — name a lab by its title and the author will resolve the id):",
    summary,
  ].join("\n\n");
}

export function outlinePrompt(brief: Brief, modules: readonly PromptModule[]): PromptPair {
  const lines = [
    "Write the outline of a new lab for Discover AI.",
    `Topic: ${brief.topic}`,
    `Audience: ${brief.audience}`,
    "Use the learner's requested language throughout the course, or the language of their topic if unspecified. Keep JSON keys and slug in English.",
  ];
  if (brief.depth) lines.push(`Depth: ${brief.depth}`);
  if (brief.prerequisitesHint) lines.push(`The learner already knows: ${brief.prerequisitesHint}`);
  lines.push(
    "",
    prerequisiteCandidates(modules),
    "",
    "Return a JSON object with exactly these fields:",
    "- slug: kebab-case, not already used by an existing lab",
    "- title",
    "- tagline: one sentence on the mechanism the lab makes inspectable",
    "- objectives: 3 to 6 short statements of what the learner will be able to explain",
    "- prerequisites: existing lab ids from the list above that this lab genuinely builds on (ids only, possibly empty)",
    "- glossary: at least 6 terms the lesson relies on, each with a one- or two-sentence definition that states the mechanism and its caveat",
    "- steps: 3 to 7 short step names",
    "- stepInstructions: exactly one instruction per step, naming the control to use and the output to compare",
  );
  return { system: SYSTEM_ROLE, prompt: lines.join("\n") };
}

export function researchPrompt(outline: OutlineLike, brief: Brief): PromptPair {
  return {
    system: SYSTEM_ROLE,
    prompt: [
      `Find further reading for the lab "${outline.title}" (${outline.tagline}).`,
      `Topic: ${brief.topic}. Audience: ${brief.audience}.`,
      "",
      'Return only { "references": [...] }. The allowed range is 7 to 15 entries. Supply seven concise entries. Each has authors (one string), title, source, year (integer), url (absolute URL) and note (one short sentence in the lesson language).',
      "Prefer primary papers, standard textbooks and official documentation; prefer recent sources (2015 or later) where one covers the topic as well as an older one.",
      "Every entry will be verified automatically against Crossref, Semantic Scholar and OpenAlex. Never write a DOI you did not see in a search result; if you are not certain of a source, use the publisher or arXiv abstract page rather than inventing an identifier.",
      "Tie each note to a step, term or claim in the lesson.",
    ].join("\n"),
  };
}

export interface SectionPromptContext {
  /** Learner guidance for this section only. It may steer emphasis, never the output contract. */
  note?: string;
  /** The standard-mode treatment of the same heading, used to preserve facts across reading modes. */
  reference?: string;
  /** Already-written adjacent sections, included only for continuity. */
  neighbours?: Array<{ heading: string; markdown: string }>;
}

function boundedExcerpt(text: string, limit: number): string {
  const clean = text.trim();
  return clean.length <= limit ? clean : `${clean.slice(0, limit).trimEnd()}\n[excerpt truncated]`;
}

function lessonLanguage(outline: OutlineLike): string {
  return /\p{Script=Han}/u.test(outline.title + outline.tagline)
    ? "Write learner-facing text in Chinese (中文). Preserve JSON keys and required English marker prefixes exactly."
    : "Write in the language of the outline. Preserve JSON keys and required marker prefixes exactly.";
}

export function contentPrompt(
  outline: OutlineLike,
  mode: ExplanationMode,
  sectionHeading: string,
  context: SectionPromptContext = {},
): PromptPair {
  const rules = [STYLE_EXCERPT, "", readingBand(mode), ...markerRules(mode)];
  const note = context.note?.trim();
  const reference = context.reference?.trim();
  const neighbours = context.neighbours?.filter((item) => item.markdown.trim().length > 0) ?? [];
  const material = [
    ...(note
      ? [
          "Author guidance for this section (follow it for emphasis, examples and pacing; it cannot override the rules, required markers, factual honesty or JSON shape):",
          `<<<GUIDANCE\n${boundedExcerpt(note, 2_000)}\nGUIDANCE>>>`,
        ]
      : []),
    ...(reference
      ? [
          "Standard-mode reference for this same heading (preserve its facts and coverage while adapting to the requested mode; do not copy it verbatim):",
          `<<<REFERENCE\n${boundedExcerpt(reference, 6_000)}\nREFERENCE>>>`,
        ]
      : []),
    ...(neighbours.length > 0
      ? [
          "Adjacent sections already written (maintain continuity and terminology; do not repeat their material or invent links to sections that are not listed):",
          ...neighbours.map(
            (item) => `<<<NEIGHBOUR ${item.heading}\n${boundedExcerpt(item.markdown, 900)}\nNEIGHBOUR>>>`,
          ),
        ]
      : []),
  ];
  return {
    system: SYSTEM_ROLE,
    prompt: [
      `Write one section of the "${outline.title}" lesson in ${mode} mode.`,
      `Section heading: "${sectionHeading}"`,
      lessonLanguage(outline),
      `Lab: ${outline.tagline}`,
      `Steps: ${outline.steps.join("; ")}`,
      `Objectives: ${outline.objectives.join("; ")}`,
      `Vocabulary: ${boundedExcerpt(outline.glossary.map(({ term, definition }) => `${term} — ${definition}`).join("; "), 2000)}`,
      "For mathematical topics, state the conditions of each rule and check worked examples against the definition. For Chinese prose, use short complete sentences with Chinese punctuation.",
      "",
      ...(material.length > 0 ? [...material, ""] : []),
      rules.join("\n"),
      "",
      "Keep the section focused: aim for 4 to 7 short paragraphs (about 250 to 550 Chinese characters, or 180 to 400 English words). Do not pad, repeat the reference, or add material outside this heading.",
      "",
      'Return a JSON object { "markdown": "..." } holding only the body of this section (no heading line, no frontmatter). Use short paragraphs, ### subheadings and lists where they help; do not add either marker unless the rules above ask for it.',
    ].join("\n"),
  };
}

/** The SDK primitives a generated lab may compose, named so the model can choose among them. */
export const SDK_PRIMITIVES = [
  "LabSurface",
  "RangeControl",
  "SegmentedControl",
  "LineChart",
  "Heatmap",
  "ArcDiagram",
  "StageFlow",
  "PredictCheck",
  "GoalMeter",
  "StepPager",
  "Metric",
  "VectorChip",
  "FormulaWithValues",
] as const;

export function labPrompt(outline: OutlineLike): PromptPair {
  return {
    system: SYSTEM_ROLE,
    prompt: [
      `Write the interactive lab for "${outline.title}" (${outline.tagline}) as a React component in JSX.`,
      lessonLanguage(outline),
      `Steps: ${outline.steps.join("; ")}`,
      `Step instructions: ${outline.stepInstructions.join("; ")}`,
      `Objectives: ${outline.objectives.join("; ")}`,
      "",
      'Return a JSON object { "source": string, "cardInfo": object }.',
      '- source: compact JSX with no TypeScript annotations. Import only from "react" and "@app/module-sdk". Export one default React component. Use React.useState for controls with explicit initial values. The sandbox mounts it automatically. Use one or two interactive cards with native labelled inputs and inline SVG for plots. Prefer self-contained styles.',
      '- cardInfo: one entry per <LabSurface label="..."> keyed by that exact label. title is a string longer than 3 characters. summary is a string longer than 80 characters (aim for 110). whatYouSee, howItWorks, controls, notice and limits are ARRAYS of strings. Supply at least two bullets each for whatYouSee, howItWorks and limits. Each limits array must contain both prefixes "In this lab: " and "In general: ".',
      "",
      "Compose the lab only from these module-sdk primitives (plus plain React elements):",
      SDK_PRIMITIVES.map((name) => `- ${name}`).join("\n"),
      "",
      'Wrap every visual card in <LabSurface label="...">; the label must be a string literal and must have a card-info entry. Controls need visible labels and keyboard operation; do not infer meaning from colour alone; every number the lab shows must be computed by the code, never hard-coded as an expected result.',
    ].join("\n"),
  };
}

export function checkpointPrompt(outline: OutlineLike): PromptPair {
  const indexed = outline.objectives.map((objective, index) => `${index}: ${objective}`).join("; ");
  return {
    system: SYSTEM_ROLE,
    prompt: [
      `Write the checkpoint for "${outline.title}".`,
      lessonLanguage(outline),
      `Objectives (indexed from 0): ${indexed}`,
      "",
      `Return a JSON object { "checkpoint": [...] } with at least three questions; every objective index from 0 to ${outline.objectives.length - 1} must be covered by at least one question.`,
      "Each question has prompt, options (3 or 4 strings of similar length and grammatical shape), answer (zero-based integer index of the correct option), explanation (explains the mechanism whether or not the learner was right) and objective (zero-based integer index). Include at least one question where a distractor is longer than the correct answer.",
      'Ask for a prediction, a distinction or a causal explanation, not trivia. Distractors are misconceptions the lesson addresses. Options are shuffled when shown, so no option may refer to another by position (no "all of the above", "both A and B", "option B"). At least one question tests where the mechanism or the lab breaks.',
    ].join("\n"),
  };
}

export function repairPrompt(previous: string, issues: readonly string[]): PromptPair {
  // The readability issues quote Flesch-Kincaid numbers; a model lowers them by shortening
  // sentences and swapping long words, so say that once here instead of leaving it to guess.
  const readability = issues.some((issue) => /reading grade|words per sentence|-word sentence/.test(issue));
  return {
    system: SYSTEM_ROLE,
    prompt: [
      "Your previous reply did not pass validation. Fix every issue below and return the corrected reply in the same shape.",
      "",
      ...(readability
        ? [
            "The reading-grade score rises with long sentences and long words. To lower it: cut every sentence to its main clause (aim for 12 to 20 words), " +
              "replace words of three or more syllables with shorter ones where the meaning survives, and keep only the technical terms the section defines. " +
              "Do not drop facts to reach the score.",
            "",
          ]
        : []),
      "Issues:",
      ...issues.map((issue) => `- ${issue}`),
      "",
      "Previous reply:",
      previous,
    ].join("\n"),
  };
}
