import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { Brief, PromptModule } from "../prompts";
import { outlinePrompt } from "../prompts";
import { OutlineSchema, jsonSchemaFor } from "../schemas";
import { generateStructured, StructuredOutputError, type StructuredRung } from "../structured";
import type { OutlineData, StepResult, StudioIssue, StudioState } from "../types";

/** `instanceof` fails across some module boundaries (duplicated test bundles, mock wrappers), so the class is also recognised by name and shape. */
function isStructuredOutputError(error: unknown): error is StructuredOutputError {
  return (
    error instanceof StructuredOutputError ||
    (error instanceof Error &&
      error.name === "StructuredOutputError" &&
      Array.isArray((error as { issues?: unknown }).issues))
  );
}

/** A lab the outline may build on. `slug` is optional because the prompt's module shape omits it. */
export interface PrerequisiteCandidate extends PromptModule {
  slug?: string;
}

export interface OutlineDeps {
  model: LanguageModelV4;
  rung: StructuredRung;
  brief: Brief;
  modules: readonly PrerequisiteCandidate[];
  signal?: AbortSignal;
  /** Test seam: replaces the model call. Production code leaves it undefined. */
  generate?: typeof generateStructured;
}

const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/**
 * A prerequisite may arrive as a lab id (the prompt's exact form) or as a lab title (its fallback
 * form above 8k characters). Both resolve to the id the registry keys on; anything else is an
 * issue the learner has to fix before research runs.
 */
export function resolvePrerequisite(value: string, modules: readonly PrerequisiteCandidate[]): string | null {
  const trimmed = value.trim();
  const byId = modules.find((module) => module.id === trimmed);
  if (byId) return byId.order < 1000 ? byId.id : null;
  const bySlug = modules.find((module) => module.slug === trimmed);
  if (bySlug) return bySlug.order < 1000 ? bySlug.id : null;
  const byTitle = modules.find((module) => module.title.toLowerCase() === trimmed.toLowerCase());
  if (byTitle) return byTitle.order < 1000 ? byTitle.id : null;
  return null;
}

/**
 * Generates the outline, then checks the two things the validator cannot: that every
 * prerequisite names a real earlier lab, and that the slug is kebab-case and not already taken.
 */
export async function runOutline(state: StudioState, deps: OutlineDeps): Promise<StepResult<{ outline: OutlineData }>> {
  const { system, prompt } = outlinePrompt(deps.brief, deps.modules);
  const generate = deps.generate ?? generateStructured;
  let outline: OutlineData;
  try {
    const result = await generate<OutlineData>({
      model: deps.model,
      schema: OutlineSchema,
      jsonSchema: JSON.stringify(jsonSchemaFor("outline")),
      system,
      prompt,
      rung: deps.rung,
      signal: deps.signal,
    });
    outline = result.value;
  } catch (error) {
    if (isStructuredOutputError(error)) {
      return {
        ok: false,
        issues: error.issues.map((issue) => ({ code: "studio/outline", path: issue.path, message: issue.message })),
      };
    }
    throw error;
  }

  const issues: StudioIssue[] = [];
  const prerequisites: string[] = [];
  for (const value of outline.prerequisites) {
    const id = resolvePrerequisite(value, deps.modules);
    if (id) prerequisites.push(id);
    else {
      issues.push({
        code: "studio/prerequisite",
        path: "outline.prerequisites",
        message: `"${value}" is not a lab in this guide. Choose an earlier lab by its id or title, or remove it.`,
      });
    }
  }

  if (!KEBAB.test(outline.slug)) {
    issues.push({
      code: "studio/slug",
      path: "outline.slug",
      message: `"${outline.slug}" is not kebab-case (lower-case words joined by hyphens).`,
    });
  } else if (deps.modules.some((module) => module.slug === outline.slug)) {
    issues.push({
      code: "studio/slug",
      path: "outline.slug",
      message: `"${outline.slug}" is already the slug of an existing lab. Choose another.`,
    });
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, data: { outline: { ...outline, prerequisites } } };
}
