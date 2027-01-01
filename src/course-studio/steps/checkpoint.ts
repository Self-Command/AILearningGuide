import type { LanguageModelV4 } from "@ai-sdk/provider";
import { checkpointIssues } from "@app/lib/course-validator/checkpoint";
import type { CourseCheckpoint, CoursePackage, Issue } from "@app/lib/course-validator/types";
import { checkpointSchema, jsonSchemaFor } from "../schemas";
import { generateStructured, StructuredOutputError, type StructuredRung } from "../structured";
import { checkpointPrompt } from "../prompts";
import type { StepResult, StudioState } from "../types";

/** Repair rounds the checkpoint earns before it parks for a human. */
export const CHECKPOINT_REPAIR_ROUNDS = 2;

export interface CheckpointDeps {
  model: LanguageModelV4;
  rung: StructuredRung;
  signal: AbortSignal;
}

export interface CheckpointData {
  checkpoint: CourseCheckpoint[];
}

/** A `CoursePackage` carrying only what `checkpointIssues` reads. */
export function checkpointPackage(slug: string, checkpoint: CourseCheckpoint[], objectives: string[]): CoursePackage {
  return {
    id: `user-${slug}`,
    slug,
    folder: slug,
    title: slug,
    group: "mine" as CoursePackage["group"],
    order: 1000,
    icon: "CircleDot",
    prerequisites: [],
    objectives,
    glossary: [],
    steps: [],
    stepInstructions: [],
    stateVersion: 1,
    checkpoint,
    content: { simple: "", plain: "", standard: "" },
    cardInfo: {},
    labSource: "",
    source: "user",
  };
}

/** The prompt for one checkpoint repair: every rule issue, the schema, and the previous reply. */
export function checkpointRepairPrompt(
  previous: { checkpoint: CourseCheckpoint[] },
  issues: ReadonlyArray<Pick<Issue, "message">>,
  objectiveCount: number,
): string {
  return [
    "The checkpoint you wrote did not pass the checks. Fix every issue below and return the corrected checkpoint in the same JSON shape.",
    "",
    "Issues:",
    ...issues.map((issue) => `- ${issue.message}`),
    "",
    "JSON Schema:",
    JSON.stringify(jsonSchemaFor("checkpoint", objectiveCount)),
    "",
    "Previous reply:",
    JSON.stringify(previous),
    "",
    "Rules: every question needs at least two distinct options, no option may refer to another by position",
    '("all of the above", "both A and B"), the answer must index one of its options, every objective needs at least',
    "one question, and the correct option must not be the longest one in every question.",
  ].join("\n");
}

async function generateCheckpoint(
  deps: CheckpointDeps,
  system: string,
  prompt: string,
  objectiveCount: number,
  outlineSlug: string,
): Promise<StepResult<CheckpointData>> {
  try {
    const result = await generateStructured({
      model: deps.model,
      schema: checkpointSchema(objectiveCount),
      jsonSchema: JSON.stringify(jsonSchemaFor("checkpoint", objectiveCount)),
      system,
      prompt,
      rung: deps.rung,
      maxRepair: 0,
      signal: deps.signal,
    });
    return { ok: true, data: result.value };
  } catch (error) {
    if (error instanceof StructuredOutputError) {
      return {
        ok: false,
        issues: error.issues.map((issue) => ({
          code: "checkpoint/answer" as const,
          path: `${outlineSlug}#checkpoint`,
          message: `${issue.path}: ${issue.message}`,
        })),
      };
    }
    throw error;
  }
}

/**
 * Generates the checkpoint with the outline's REAL objective count, then gates it with the stage-1
 * `checkpointIssues` (distinct options, no positional references, answer in range, the
 * longest-option tell). Issues earn up to two repair rounds; a third failure parks the step.
 */
export async function runCheckpoint(state: StudioState, deps: CheckpointDeps): Promise<StepResult<CheckpointData>> {
  const outline = state.outline;
  if (!outline) {
    return { ok: false, issues: [{ code: "studio/outline", path: "outline", message: "The checkpoint step needs an outline first." }] };
  }
  const objectiveCount = outline.objectives.length;
  const { system, prompt } = checkpointPrompt(outline);
  const first = await generateCheckpoint(deps, system, prompt, objectiveCount, outline.slug);
  if (!first.ok) return first;
  let current = first.data;

  for (let round = 0; round <= CHECKPOINT_REPAIR_ROUNDS; round += 1) {
    const issues = checkpointIssues(checkpointPackage(outline.slug, current.checkpoint, outline.objectives));
    if (issues.length === 0) {
      return { ok: true, data: { checkpoint: current.checkpoint } };
    }
    if (round === CHECKPOINT_REPAIR_ROUNDS) {
      return { ok: false, issues };
    }
    const next = await generateCheckpoint(
      deps,
      system,
      checkpointRepairPrompt(current, issues, objectiveCount),
      objectiveCount,
      outline.slug,
    );
    if (!next.ok) return next;
    current = next.data;
  }
  throw new Error("runCheckpoint: unreachable");
}
