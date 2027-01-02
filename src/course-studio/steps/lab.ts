import type { LanguageModelV4 } from "@ai-sdk/provider";
import { bundleJsx, initBundler } from "@app/sandbox/bundler";
import { cardIssues } from "@app/lib/course-validator/cards";
import type { CourseCardInfo, CoursePackage, Issue } from "@app/lib/course-validator/types";
import { jsonSchemaFor, LabSchema } from "../schemas";
import { generateStructured, StructuredOutputError, type StructuredRung } from "../structured";
import { labPrompt } from "../prompts";
import type { StepResult, StudioState } from "../types";

/** One repair round for a rule or bundler failure; a second failure parks the step for a human. */
export const LAB_REPAIR_ROUNDS = 1;

export interface LabDeps {
  model: LanguageModelV4;
  rung: StructuredRung;
  signal: AbortSignal;
}

export interface LabData {
  source: string;
  cardInfo: Record<string, CourseCardInfo>;
  /** The bundled, self-contained IIFE the sandbox frame runs. */
  code: string;
}

/**
 * A `CoursePackage` carrying only what `cardIssues` reads; every other field is an empty default.
 * `"mine"` is the user-course group stage 5C adds to `ModuleGroupId`; the validator never reads `group`.
 */
export function labPackage(slug: string, source: string, cardInfo: Record<string, CourseCardInfo>): CoursePackage {
  return {
    id: `user-${slug}`,
    slug,
    folder: slug,
    title: slug,
    group: "mine" as CoursePackage["group"],
    order: 1000,
    icon: "CircleDot",
    prerequisites: [],
    objectives: [],
    glossary: [],
    steps: [],
    stepInstructions: [],
    stateVersion: 1,
    checkpoint: [],
    content: { simple: "", plain: "", standard: "" },
    cardInfo,
    labSource: source,
    source: "user",
  };
}

/**
 * The prompt for the single lab repair. It quotes every rule issue and the bundler's own message
 * (which already carries `line:column`), shows the schema, and repeats the card-info contract, so
 * the model knows exactly what to change.
 */
export function labRepairPrompt(
  lab: { source: string; cardInfo: Record<string, CourseCardInfo> },
  issues: ReadonlyArray<Pick<Issue, "message">>,
  bundlerError: string | null,
): string {
  const lines = [
    "The lab you wrote did not pass the checks. Fix every issue below and return the corrected lab in the same JSON shape.",
    "",
    "Issues:",
    ...issues.map((issue) => `- ${issue.message}`),
  ];
  if (bundlerError) {
    lines.push(`- The JSX did not compile (a syntax error at line:column): ${bundlerError}`);
  }
  lines.push(
    "",
    "JSON Schema:",
    JSON.stringify(jsonSchemaFor("lab")),
    "",
    "Previous reply:",
    JSON.stringify(lab),
    "",
    "Every <LabSurface label=\"…\"> must have a card-info entry with a title, a summary, two whatYouSee bullets,",
    "two howItWorks bullets, and limits that carry one \"In this lab: \" and one \"In general: \" bullet.",
  );
  return lines.join("\n");
}

async function generateLab(
  deps: LabDeps,
  system: string,
  prompt: string,
  outlineSlug: string,
): Promise<StepResult<{ source: string; cardInfo: Record<string, CourseCardInfo> }>> {
  try {
    const result = await generateStructured({
      model: deps.model,
      schema: LabSchema,
      jsonSchema: JSON.stringify(jsonSchemaFor("lab")),
      system,
      prompt,
      rung: deps.rung,
      // One schema repair inside the call: a model often writes a one-item list as a bare
      // string (cardInfo.<card>.notice), which the schema repair fixes with the issue text.
      // Rule and bundler failures are handled by the loop in `runLab`.
      maxRepair: 1,
      signal: deps.signal,
    });
    return { ok: true, data: result.value };
  } catch (error) {
    if (error instanceof StructuredOutputError) {
      return {
        ok: false,
        issues: error.issues.map((issue) => ({
          code: "cards/fields" as const,
          path: `${outlineSlug}/Explore.tsx`,
          message: `${issue.path}: ${issue.message}`,
        })),
      };
    }
    throw error;
  }
}

/**
 * Generates the lab (React/JSX + card explanations), then gates it twice: the stage-1 card rules on
 * a minimal package, and the real `bundleJsx`. Each failure earns one repair round; a second failure
 * parks the step as `needs-human` with the issue text (the bundler's includes `line:column`).
 * `initBundler` is awaited up front so the ~14 MB engine load is not counted against the model call.
 */
export async function runLab(state: StudioState, deps: LabDeps): Promise<StepResult<LabData>> {
  const outline = state.outline;
  if (!outline) {
    return { ok: false, issues: [{ code: "studio/outline", path: "outline", message: "The lab step needs an outline first." }] };
  }
  await initBundler();

  const { system, prompt } = labPrompt(outline);
  const first = await generateLab(deps, system, prompt, outline.slug);
  if (!first.ok) return first;
  let lab = first.data;

  for (let round = 0; round <= LAB_REPAIR_ROUNDS; round += 1) {
    const issues = cardIssues(labPackage(outline.slug, lab.source, lab.cardInfo));
    if (!Object.keys(lab.cardInfo).length) {
      issues.push({ code: "cards/missing", path: `${outline.slug}/Explore.tsx`, message: "Include at least one labelled LabSurface and its cardInfo entry." });
    }
    const bundled = await bundleJsx(lab.source, true);
    const bundlerError = "error" in bundled ? bundled.error : null;
    const code = "code" in bundled ? bundled.code : null;

    if (issues.length === 0 && !bundlerError && code !== null) {
      return { ok: true, data: { source: lab.source, cardInfo: lab.cardInfo, code } };
    }
    if (round === LAB_REPAIR_ROUNDS) {
      const all: Issue[] = [...issues];
      if (bundlerError) {
        all.push({ code: "cards/fields", path: `${outline.slug}/Explore.tsx`, message: `The JSX did not compile: ${bundlerError}` });
      }
      return { ok: false, issues: all };
    }

    const next = await generateLab(deps, system, labRepairPrompt(lab, issues, bundlerError), outline.slug);
    if (!next.ok) return next;
    lab = next.data;
  }
  throw new Error("runLab: unreachable");
}
