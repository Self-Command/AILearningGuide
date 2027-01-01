import type { ExplanationMode } from "@app/lib/course-validator/types";

/** The fields of an outline that lesson assembly reads. */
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

/**
 * The seven lesson headings every built-in course uses, in the order the module checker
 * enforces. A generated course keeps the default shape so `validateCourse`'s heading rule passes
 * without a custom `sections:` declaration.
 */
export const LESSON_HEADINGS = [
  "The big picture",
  "What it is",
  "Why it’s here",
  "How to play with it",
  "What to notice",
  "Where it breaks",
  "Going deeper",
] as const;

/**
 * Assemble one reading mode's full lesson from its section bodies.
 *
 * The frontmatter carries `objectives` and `terms` as one-line JSON arrays, with `terms` in the
 * glossary's order so the module checker's exact-match rule passes. A heading with no body yet
 * renders as an empty string under its heading; the course-level gate (the full validator) is
 * what catches a section that is still missing when the course is finished.
 */
export function assembleLesson(
  mode: ExplanationMode,
  sections: Record<string, string>,
  outline: OutlineLike,
): string {
  const frontmatter = [
    "---",
    `objectives: ${JSON.stringify(outline.objectives)}`,
    `terms: ${JSON.stringify(outline.glossary.map((item) => item.term))}`,
    "---",
    "",
  ];
  const body = LESSON_HEADINGS.map((heading) => {
    const text = (sections[heading] ?? "").trim();
    return text ? `## ${heading}\n\n${text}` : `## ${heading}`;
  });
  // `mode` is not read today: all three modes share the heading order. It stays in the signature
  // because the caller keys sections by mode and a future mode-specific shape would hang here.
  void mode;
  return `${frontmatter.join("\n")}${body.join("\n\n")}\n`;
}
