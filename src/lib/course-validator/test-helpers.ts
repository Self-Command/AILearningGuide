import type { CoursePackage, ExplanationMode } from "./types";

/** A minimal course that satisfies every rule in structure.ts and lesson.ts. */
export function makePackage(overrides: Partial<CoursePackage> = {}): CoursePackage {
  const glossary = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"].map((term) => ({
    term,
    definition: `${term} is a term the lesson defines in one short sentence.`,
  }));
  const content = {
    simple: lesson("simple", glossary.map((item) => item.term)),
    plain: lesson("plain", glossary.map((item) => item.term)),
    standard: lesson("standard", glossary.map((item) => item.term)),
  };
  return {
    id: "module-90-my-lab",
    slug: "my-lab",
    folder: "my-lab",
    title: "My lab",
    group: "foundations",
    order: 90,
    icon: "CircleDot",
    prerequisites: [],
    objectives: ["Explain the core mechanism", "Identify one important limitation", "Predict what a control does"],
    glossary,
    steps: ["Explore", "Notice", "Test"],
    stepInstructions: [
      "Change the primary control and predict what the output will do.",
      "Compare the important readouts and explain the relationship you observe.",
      "Push one control to an extreme and identify where the explanation stops working.",
    ],
    stateVersion: 1,
    checkpoint: [
      { prompt: "What happens when the control rises?", options: ["The output rises", "The output falls", "Nothing changes at all"], answer: 0, explanation: "The output tracks the control because the lab computes it directly.", objective: 0 },
      { prompt: "Where does the lab stop matching real models?", options: ["It never stops matching them", "It uses a fixed toy dataset", "It runs too fast"], answer: 1, explanation: "The lab reads a small fixed dataset, so it cannot show what larger data does.", objective: 1 },
      { prompt: "Which control changes the readout most?", options: ["The reset button", "The primary slider", "The theme switch"], answer: 1, explanation: "The primary slider feeds the value the readout prints.", objective: 2 },
    ],
    content,
    cardInfo: {},
    labSource: "",
    source: "user",
    ...overrides,
  };
}

const SECTIONS = [
  "The big picture",
  "What it is",
  "Why it’s here",
  "How to play with it",
  "What to notice",
  "Where it breaks",
  "Going deeper",
];

/** Short sentences in simple words: inside Simple's grade band and its 11–17 words-per-sentence band. */
const SIMPLE_TEXT =
  "The small model reads every word in the line and then predicts the next word after it. A larger model can notice longer patterns and make a better guess. ";
/** Longer words lift the grade into Plain's 8–10 band. */
const PLAIN_TEXT =
  "The model compares every word with the words before it and produces a numerical similarity score. The scores are converted into attention weights that add up to one. ";

/**
 * Short common-word sentences keep every mode inside its readability band; the markers the
 * style guide requires sit in the sections the checker looks for them in.
 */
function lesson(mode: ExplanationMode, terms: string[]): string {
  const body = SECTIONS.map((section) => {
    const filler = (mode === "simple" ? SIMPLE_TEXT : PLAIN_TEXT).repeat(6).trim();
    let text = filler;
    if (mode !== "standard" && section === "How to play with it") {
      text = "**Try this:** Move the slider to the right and watch the line. " + text;
    }
    if (mode !== "standard" && section === "Where it breaks") {
      text = "**A common mix-up:** The line is not the real model. " + text;
    }
    return `## ${section}\n\n${text}\n`;
  }).join("\n");
  const frontmatter = [
    "---",
    `objectives: ${JSON.stringify(["Explain the core mechanism", "Identify one important limitation", "Predict what a control does"])}`,
    `terms: ${JSON.stringify(terms)}`,
    "---",
    "",
  ].join("\n");
  return `${frontmatter}${body}`;
}
