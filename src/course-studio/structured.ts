import { generateText, NoObjectGeneratedError, Output } from "ai";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { ZodError, ZodType } from "zod";

/**
 * Which structured-output form the model honours, as `probeCapabilities` (stage 3) recorded it.
 `strict` and `schema` send a JSON Schema through `Output.object` and let the SDK validate the reply;
 `json-object` asks for any JSON and validates here; `none` asks for a fenced block in plain text
 because the endpoint refused every JSON mode.
 */
export type StructuredRung = "strict" | "schema" | "json-object" | "none";

/** Enough for a full lab (JSX + card info) with room for a repair's re-statement. */
export const MAX_OUTPUT_TOKENS = 8_000;

/** One Zod issue reduced to the form a repair prompt can quote: `path: message`. */
export interface StructuredIssue {
  path: string;
  message: string;
}

/**
 * GLM-5.x forces thinking on and defaults `reasoning_effort` to `max`, which burns output
 * tokens and latency before a short section JSON is written. Structured course generation is a
 * bounded writing task, so ask the vendor for the lowest supported effort on that model family.
 */
function reasoningOptions(model: LanguageModelV4): { reasoning?: "low" } {
  return /^glm-5(?:[.-]|$)/i.test(model.modelId ?? "") ? { reasoning: "low" } : {};
}

export class StructuredOutputError extends Error {
  readonly issues: StructuredIssue[];
  /** Every round's issues, oldest first — the last entry equals `issues`. */
  readonly history: StructuredIssue[][];
  constructor(history: StructuredIssue[][]) {
    super(`The model could not produce a valid object after repair:\n${formatIssues(history.at(-1) ?? [])}`);
    this.name = "StructuredOutputError";
    this.history = history;
    this.issues = history.at(-1) ?? [];
  }
}

export interface GenerateStructuredOptions<T> {
  model: LanguageModelV4;
  schema: ZodType<T>;
  /** The schema as JSON Schema text, embedded in the `none` rung's prompt. */
  jsonSchema: string;
  system: string;
  prompt: string;
  rung: StructuredRung;
  maxRepair?: number;
  signal?: AbortSignal;
}

export interface GenerateStructuredResult<T> {
  value: T;
  repairRounds: number;
  rungUsed: StructuredRung;
}

function formatIssues(issues: StructuredIssue[]): string {
  return issues.map((issue) => `- ${issue.path}: ${issue.message}`).join("\n");
}

function toIssues(error: ZodError): StructuredIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join(".") || "(root)",
    message: issue.message,
  }));
}

/**
 * The first balanced JSON object in `text`. A ```json fence wins when present; otherwise the first
 * `{` whose matching `}` exists is returned. Braces inside strings are respected. `null` when nothing
 * parses as an object.
 */
export function extractJsonBlock(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : balancedObject(text);
  if (!candidate) return null;
  return candidate;
}

/** Scans for the first `{` and returns the substring through its matching `}`, skipping strings. */
function balancedObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (character === "\\") index += 1;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

function parseJson(text: string): unknown {
  const block = extractJsonBlock(text);
  if (block === null) throw new SyntaxError("No JSON object in the reply");
  return JSON.parse(block);
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/**
 * Ask the model for an object that matches `schema`, repairing at most `maxRepair` times.
 *
 * On the `strict` and `schema` rungs the SDK validates the reply itself and throws
 * `NoObjectGeneratedError` on a miss; that error carries the raw text, which is fed back. On the
 * `json-object` and `none` rungs the raw text is validated here with `safeParse`. Every failure
 * is turned into a `path: message` list the next prompt quotes, so the model sees exactly what
 * was wrong. Aborts are rethrown untouched.
 */
export async function generateStructured<T>({
  model,
  schema,
  jsonSchema,
  system,
  prompt,
  rung,
  maxRepair = 2,
  signal,
}: GenerateStructuredOptions<T>): Promise<GenerateStructuredResult<T>> {
  const truncated = {
    issues: [{ path: "(root)", message: `The reply reached the ${MAX_OUTPUT_TOKENS} token limit. Return a shorter, complete JSON object with all required fields.` }],
    truncated: true as const,
  };
  const parseReply = (text: string) => {
    try {
      return validate(parseJson(text), schema);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return { issues: [{ path: "(root)", message: "Return a single valid JSON object. Escape line breaks and quotes inside strings." }] };
    }
  };
  // The `none` rung has no schema channel, so the JSON Schema travels inside the prompt. Compute
  // the base ONCE so the first attempt and every repair prompt both carry it; for the other rungs
  // the base is the prompt unchanged.
  const base = rung === "none" ? withEmbeddedSchema(prompt, jsonSchema) : prompt;
  const attempt = async (repairPrompt: string | null): Promise<{ value: T } | { issues: StructuredIssue[]; truncated?: true }> => {
    if (signal?.aborted) {
      signal.throwIfAborted();
    }
    try {
      if (rung === "strict" || rung === "schema") {
        const result = await generateText({
          model,
          system,
          prompt: repairPrompt ?? base,
          output: Output.object({ schema }),
          ...(rung === "strict" ? { providerOptions: { openai: { strictJsonSchema: true } } } : {}),
          // A lab's JSX plus its card info runs to several thousand tokens; a vendor's default
          // output cap truncates the JSON, which then fails to parse and burns the repair round.
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          maxRetries: 0,
          abortSignal: signal,
          ...reasoningOptions(model),
        });
        if (result.finishReason === "length") return truncated;
        return { value: result.output as T };
      }
      const result = await generateText({
        model,
        system,
        prompt: repairPrompt ?? base,
        ...(rung === "json-object" ? { output: Output.json() } : {}),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        maxRetries: 0,
        abortSignal: signal,
        ...reasoningOptions(model),
      });
      if (result.finishReason === "length") return truncated;
      return rung === "json-object" ? validate(result.output, schema) : parseReply(result.text);
    } catch (error) {
      if (isAbort(error)) throw error;
      if (NoObjectGeneratedError.isInstance(error)) {
        return error.finishReason === "length" ? truncated : parseReply(error.text ?? "");
      }
      throw error;
    }
  };

  const first = await attempt(null);
  if ("value" in first) return { value: first.value, repairRounds: 0, rungUsed: rung };

  let issues = first.issues;
  const history: StructuredIssue[][] = [issues];
  // A length cut means the same prompt is still too large; one shorter retry is useful, while
  // repeating it again just burns another full model call.
  const repairLimit = first.truncated ? Math.min(maxRepair, 1) : maxRepair;
  let rounds = 0;
  while (rounds < repairLimit) {
    rounds += 1;
    const next = await attempt(repairPromptFor(base, issues));
    if ("value" in next) return { value: next.value, repairRounds: rounds, rungUsed: rung };
    issues = next.issues;
    history.push(issues);
    if (next.truncated) break;
  }
  throw new StructuredOutputError(history);
}

function validate<T>(parsed: unknown, schema: ZodType<T>): { value: T } | { issues: StructuredIssue[] } {
  const result = schema.safeParse(parsed);
  if (result.success) return { value: result.data };
  return { issues: toIssues(result.error) };
}

function repairPromptFor(original: string, issues: StructuredIssue[]): string {
  return [
    original,
    "",
    "Your previous reply did not match the required shape. Fix exactly these problems and reply again with the whole object:",
    formatIssues(issues),
  ].join("\n");
}

function withEmbeddedSchema(prompt: string, jsonSchema: string): string {
  return [
    prompt,
    "",
    "Reply with a single ```json fenced block containing ONE object that validates against this JSON Schema and nothing else:",
    "```json",
    jsonSchema,
    "```",
  ].join("\n");
}
