import type { LanguageModelV4 } from "@ai-sdk/provider";
// @ts-expect-error — untyped ESM script shared with `npm run check:readability`
import { readabilityIssues } from "../../../scripts/lib/readability-core.mjs";
import type { ExplanationMode, Issue } from "@app/lib/course-validator/types";
import { GeneratedSectionSchema } from "../schemas";
import { generateStructured, StructuredOutputError } from "../structured";
import type { StructuredRung } from "../types";
import { contentPrompt, repairPrompt, type SectionPromptContext } from "../prompts";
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

export interface ContentTarget {
  mode: ExplanationMode;
  sectionHeading: string;
  /** Optional learner steer for this generation; stored by the Studio after the call succeeds. */
  note?: string;
}

/**
 * Assemble the bounded context for one section. Plain and simple are grounded in the finished
 * standard section for the same heading; every mode receives already-written neighbours for
 * continuity. Unwritten neighbours are omitted, so a section can always be generated alone.
 */
export function sectionPromptContext(
  state: Pick<ContentState, "sections">,
  mode: ExplanationMode,
  sectionHeading: string,
  note?: string,
): SectionPromptContext {
  const index = LESSON_HEADINGS.indexOf(sectionHeading as (typeof LESSON_HEADINGS)[number]);
  if (index < 0) return { note };
  const neighbourHeadings = [LESSON_HEADINGS[index - 1], LESSON_HEADINGS[index + 1]].filter(Boolean);
  const neighbours = neighbourHeadings.flatMap((heading) => {
    const markdown = state.sections[mode]?.[heading] || state.sections.standard?.[heading];
    return markdown ? [{ heading, markdown }] : [];
  });
  return {
    ...(note?.trim() ? { note } : {}),
    ...(mode !== "standard" && state.sections.standard?.[sectionHeading]
      ? { reference: state.sections.standard[sectionHeading] }
      : {}),
    ...(neighbours.length > 0 ? { neighbours } : {}),
  };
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
  // Standard has no measured band; it is never readability-gated.
  return (readabilityIssues(text, mode) as { message: string }[]).map((issue) => ({ code: "lesson/readability", path, message: issue.message }));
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
  { mode, sectionHeading, note }: ContentTarget,
): Promise<StepResult<string>> {
  if (!state.outline) return { ok: false, issues: [{ code: "lesson/headings", path: "content", message: "No outline to write from." }] };
  if (!LESSON_HEADINGS.includes(sectionHeading as (typeof LESSON_HEADINGS)[number])) {
    return {
      ok: false,
      issues: [{ code: "lesson/headings", path: `content/${mode}.mdx`, message: `"${sectionHeading}" is not a lesson heading.` }],
    };
  }
  const context = sectionPromptContext(state, mode, sectionHeading, note);
  const { system, prompt } = contentPrompt(state.outline, mode, sectionHeading, context);
  const key = `${mode}/${sectionHeading}`;
  let markdown: string;
  let repairRounds = 0;
  try {
    const first = await generateStructured({
      model: deps.model,
      schema: GeneratedSectionSchema,
      jsonSchema: deps.jsonSchemaFor(),
      system,
      prompt,
      rung: deps.rung,
      signal: deps.signal,
    });
    markdown = first.value.markdown;
    repairRounds += first.repairRounds;
  } catch (error) {
    if (!(error instanceof StructuredOutputError)) throw error;
    if (state.statuses) state.statuses[key] = "needs-human";
    const issues = error.issues;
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
        schema: GeneratedSectionSchema,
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
      if (!(error instanceof StructuredOutputError)) throw error;
      const failed = error.issues;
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
