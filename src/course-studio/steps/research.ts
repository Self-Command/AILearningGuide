import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { Brief } from "../prompts";
import { researchPrompt } from "../prompts";
import { ReferencesSchema, jsonSchemaFor } from "../schemas";
import { generateStructured, StructuredOutputError, type StructuredRung } from "../structured";
import type { StepResult, StudioIssue, StudioReference, StudioState } from "../types";
import { verifyReferences } from "../verify-references";

/** `instanceof` fails across some module boundaries (duplicated test bundles, mock wrappers), so the class is also recognised by name and shape. */
function isStructuredOutputError(error: unknown): error is StructuredOutputError {
  return (
    error instanceof StructuredOutputError ||
    (error instanceof Error &&
      error.name === "StructuredOutputError" &&
      Array.isArray((error as { issues?: unknown }).issues))
  );
}

export interface ResearchDeps {
  model: LanguageModelV4;
  rung: StructuredRung;
  brief: Brief;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  now?: () => string;
  /** Test seam: replaces the model call. Production code leaves it undefined. */
  generate?: typeof generateStructured;
}

/**
 * Asks the model for seven to fifteen references, then verifies every one. The prompt tells the
 * model its entries are checked automatically; the cascade then marks each `verified`,
 * `mismatch` or `unverified` and keeps all of them, so the learner sees the truth in the review
 * panel instead of a silently shortened list.
 */
export async function runResearch(
  state: StudioState,
  deps: ResearchDeps,
): Promise<StepResult<{ references: StudioReference[] }>> {
  const outline = state.outline ?? {
    slug: state.slug,
    title: state.title,
    tagline: "",
    objectives: [],
    prerequisites: [],
    glossary: [],
    steps: [],
    stepInstructions: [],
  };
  const { system, prompt } = researchPrompt(outline, deps.brief);
  const generate = deps.generate ?? generateStructured;
  let references: StudioReference[];
  try {
    const result = await generate<{ references: StudioReference[] }>({
      model: deps.model,
      schema: ReferencesSchema,
      jsonSchema: JSON.stringify(jsonSchemaFor("research")),
      system,
      prompt,
      rung: deps.rung,
      signal: deps.signal,
    });
    references = result.value.references;
  } catch (error) {
    if (isStructuredOutputError(error)) {
      const issues: StudioIssue[] = error.issues.map((issue) => ({
        code: "studio/reference",
        path: issue.path,
        message: issue.message,
      }));
      return { ok: false, issues };
    }
    throw error;
  }

  const verified = await verifyReferences(references, deps.fetchFn ?? fetch, deps.now);
  return { ok: true, data: { references: verified } };
}
