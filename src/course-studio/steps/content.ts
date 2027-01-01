import type { LanguageModelV4 } from "@ai-sdk/provider";
// @ts-expect-error — untyped ESM script shared with `npm run check:readability`
import { BANDS, measure } from "../../../scripts/lib/readability-core.mjs";
import type { ExplanationMode, Issue } from "@app/lib/course-validator/types";
import { SectionSchema } from "../schemas";
import { generateStructured } from "../structured";
import type { StructuredRung } from "../types";
import { contentPrompt, repairPrompt } from "../prompts";
import { LESSON_HEADINGS, type OutlineLike } from "../lesson";

/** A section-level failure: the lesson rule it breaks, plus the measured numbers a repair can act on. */
export type SectionIssue = Pick<Issue, "code" | "message"> & { path: string };

export type StepResult<T> = { ok: true; data: T; repairRounds: number } | { ok: false; issues: SectionIssue[] };

export interface ContentDeps {
  model: LanguageModelV4;
  rung: StructuredRung;
  /** `jsonSchemaFor("section")` — injected so this module does not import the schema registry's closure. */
  jsonSchemaFor: () => string;
  signal?: AbortSignal;
  /** Test-only: stop after N sections so the suite does not script 21 model replies. */
  maxSectionsForTest?: number;
}

/** The slice of StudioState the content step reads and writes. */
export interface ContentState {
  outline?: OutlineLike;
  sections: Record<ExplanationMode, Record<string, string>>;
  /** Written as `"<mode>/<heading>" -> status` so the UI can mark one section without touching its siblings. */
  statuses?: Record<string, string>;
}

type Band = { gradeMin: number; gradeMax: number; sentenceLimit: number; sentenceMax: number; wpsMin?: number; wpsMax?: number };

function bandFor(mode: ExplanationMode): Band {
  const band = (BANDS as Record<string, Band>)[mode];
  // Standard has no measured band in `readability.mjs`; it is never readability-gated.
  return band ?? { gradeMin: -Infinity, gradeMax: Infinity, sentenceLimit: Infinity, sentenceMax: Infinity };
}

/**
 * The section-level gate: the readability of THIS section's text alone.
 *
 * The lesson-level `lessonIssues` is deliberately not used here. It measures the whole assembled
 * lesson, and an unfinished lesson has empty sections whose `measure("")` grade is far below every
 * band, so every section would fail while the course is still being written. The full lesson
 * rules run once, on the finished course, in the pipeline's course-level gate.
 */
export function sectionReadabilityIssues(text: string, mode: ExplanationMode, path = `content/${mode}.mdx`): SectionIssue[] {
  const band = bandFor(mode);
  if (!Number.isFinite(band.gradeMin)) return [];
  const result = measure(text, band.sentenceLimit);
  const issues: SectionIssue[] = [];
  if (result.grade < band.gradeMin || result.grade > band.gradeMax) {
    issues.push({
      code: "lesson/readability",
      path,
      message: `reading grade ${result.grade.toFixed(1)} is outside ${band.gradeMin}–${band.gradeMax}`,
    });
  }
  if (band.wpsMin !== undefined && band.wpsMax !== undefined) {
    if (result.wordsPerSentence < band.wpsMin || result.wordsPerSentence > band.wpsMax) {
      issues.push({
        code: "lesson/readability",
        path,
        message: `${result.wordsPerSentence.toFixed(1)} words per sentence is outside ${band.wpsMin}–${band.wpsMax}`,
      });
    }
  }
  for (const sentence of result.longSentences) {
    if (sentence.words > band.sentenceMax) {
      issues.push({ code: "lesson/readability", path, message: `${sentence.words}-word sentence: ${sentence.text}` });
    }
  }
  return issues;
}

/**
 * Write one section of one reading mode.
 *
 * The model is asked for the section through `generateStructured` (which repairs Zod failures on
 * its own). The reply is then run through the section-level readability gate; a failure gets up
 * to TWO repair rounds that quote the measured numbers, and a failure after those parks the
 * section as `needs-human` with the issues. Nothing is written to `state.sections` until a reply
 * passes.
 */
export async function runContent(
  state: ContentState,
  deps: ContentDeps,
  { mode, sectionHeading }: { mode: ExplanationMode; sectionHeading: string },
): Promise<StepResult<string>> {
  if (!state.outline) return { ok: false, issues: [{ code: "lesson/headings", path: "content", message: "No outline to write from." }] };
  const { system, prompt } = contentPrompt(state.outline, mode, sectionHeading);
  const key = `${mode}/${sectionHeading}`;
  let markdown: string;
  let repairRounds = 0;
  try {
    const first = await generateStructured({
      model: deps.model,
      schema: SectionSchema,
      jsonSchema: deps.jsonSchemaFor(),
      system,
      prompt,
      rung: deps.rung,
      signal: deps.signal,
    });
    markdown = first.value.markdown;
    repairRounds += first.repairRounds;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    const issues = (error as { issues?: Array<{ path: string; message: string }> }).issues ?? [];
    return {
      ok: false,
      issues: issues.map((issue) => ({ code: "lesson/headings", path: `content/${mode}.mdx`, message: `${issue.path}: ${issue.message}` })),
    };
  }

  // Two repair rounds: the first reply from a model often misses the band by a wide margin,
  // and one correction that quotes the measured numbers usually lands close but not inside it.
  // Each round re-measures; a pass stops early. A third failure parks the section.
  let issues = sectionReadabilityIssues(markdown, mode);
  for (let round = 0; round < 2 && issues.length > 0; round += 1) {
    repairRounds += 1;
    const repair = repairPrompt(markdown, issues.map((issue) => issue.message));
    try {
      const second = await generateStructured({
        model: deps.model,
        schema: SectionSchema,
        jsonSchema: deps.jsonSchemaFor(),
        system: repair.system,
        prompt: repair.prompt,
        rung: deps.rung,
        signal: deps.signal,
        maxRepair: 0,
      });
      markdown = second.value.markdown;
      issues = sectionReadabilityIssues(markdown, mode);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      const failed = (error as { issues?: Array<{ path: string; message: string }> }).issues ?? [];
      issues = [...issues, ...failed.map((issue) => ({ code: "lesson/headings" as const, path: `content/${mode}.mdx`, message: `${issue.path}: ${issue.message}` }))];
    }
  }

  if (issues.length > 0) {
    if (state.statuses) state.statuses[key] = "needs-human";
    return { ok: false, issues };
  }
  state.sections[mode][sectionHeading] = markdown;
  if (state.statuses) state.statuses[key] = "done";
  return { ok: true, data: markdown, repairRounds };
}

/**
 * Write every section of every mode. Standard goes first because it has no readability band;
 * plain and simple are then written with the standard text as the reference in the prompt.
 * A section that parks does not stop its siblings.
 */
export async function runAllContent(state: ContentState, deps: ContentDeps): Promise<void> {
  const limit = deps.maxSectionsForTest ?? Number.POSITIVE_INFINITY;
  let written = 0;
  for (const mode of ["standard", "plain", "simple"] as ExplanationMode[]) {
    for (const heading of LESSON_HEADINGS) {
      if (written >= limit) return;
      await runContent(state, deps, { mode, sectionHeading: heading });
      written += 1;
    }
  }
}
