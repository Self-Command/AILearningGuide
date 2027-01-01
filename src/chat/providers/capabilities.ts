import { generateText, NoObjectGeneratedError, Output, tool } from "ai";
import { APICallError, UnsupportedFunctionalityError } from "@ai-sdk/provider";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { z } from "zod";
import { providerConfigStore } from "@app/platform";
import { classifyTransportError } from "@app/chat/errors";
import type { ModelCapabilities, ProviderConfig } from "@app/chat/types";

/** Default per-probe budget. Every probe is cheap; eight seconds is generous for a cold endpoint. */
export const PROBE_TIMEOUT_MS = 8_000;

/**
 * Race a promise against a budget. A timeout RESOLVES with `fallback` rather than rejecting:
 * the capability report must always be produced, and "we did not learn" is recorded as the
 * capability being absent, never as a thrown error in the settings UI.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

const pingTool = () =>
  tool({
    description: "A no-op ping used only to ask the model whether it accepts tools.",
    inputSchema: z.object({}),
    execute: async () => "pong",
  });

const okSchema = z.object({ ok: z.boolean() });

/**
 * Why a probe failed. `rejected` means the provider (or the SDK's own schema validation) said
 * "not supported" — try the next rung. `unreachable` means we learned nothing (network, timeout,
 * server error) — stop the ladder and record `none` rather than misreport the capability.
 */
type ProbeFailure = "rejected" | "unreachable";

function classifyProbeFailure(error: unknown): ProbeFailure {
  // The SDK validated a reply against the schema and it did not conform: that is the rung
  // failing, not the endpoint being unreachable.
  if (NoObjectGeneratedError.isInstance(error)) return "rejected";
  if (UnsupportedFunctionalityError.isInstance(error)) return "rejected";
  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    if (typeof status === "number") return status >= 500 || status === 429 || status === 408 ? "unreachable" : "rejected";
  }
  const classified = classifyTransportError(error);
  return classified.kind === "network" || classified.kind === "server" ? "unreachable" : "rejected";
}

/**
 * Run a tools-style probe; an unreachable endpoint is recorded as "not supported", never as
 * supported. `forcePing` re-runs the same probe with `toolChoice` pinned to the ping tool, which
 * is how a provider that rejects forced choices is told apart from one that accepts tools at all.
 */
async function probeTools(model: LanguageModelV4, forcePing = false): Promise<boolean> {
  try {
    if (forcePing) {
      await generateText({
        model,
        prompt: "Call the ping tool.",
        tools: { ping: pingTool() },
        toolChoice: { type: "tool", toolName: "ping" },
        maxRetries: 0,
      });
    } else {
      await generateText({
        model,
        prompt: "Reply with the single word pong.",
        tools: { ping: pingTool() },
        maxRetries: 0,
      });
    }
    return true;
  } catch (error) {
    // Only a clear rejection counts as "the model answered: no". Anything else (network,
    // timeout, 5xx) is "we did not learn", and the safe report is that the capability is absent.
    return false;
  }
}

/**
 * One rung of the structured-output ladder. `Output.object` makes the SDK validate the reply
 * against the schema and throw `NoObjectGeneratedError` when it does not conform, so a 200 with
 * a non-conforming body is already a failure here — we only need to catch.
 */
/**
 * One rung of the structured-output ladder. Every rung uses an `Output` spec, so the SDK itself
 * validates the reply and throws `NoObjectGeneratedError` when it does not conform: `object`
 * against the schema, `json` against "is this a JSON value at all". A model that ignores JSON
 * mode and answers in prose therefore fails rung 3 instead of being recorded as supporting it.
 */
async function structuredRung(
  model: LanguageModelV4,
  rung: { strict?: boolean; schema: boolean },
): Promise<ProbeFailure | "accepted"> {
  try {
    await generateText({
      model,
      prompt: 'Return the JSON object {"ok": true} and nothing else.',
      output: rung.schema ? Output.object({ schema: okSchema }) : Output.json(),
      ...(rung.strict === undefined
        ? {}
        : { providerOptions: { openai: { strictJsonSchema: rung.strict } } }),
      maxRetries: 0,
    });
    return "accepted";
  } catch (error) {
    return classifyProbeFailure(error);
  }
}

/**
 * Ask a model two cheap questions and record the answers: does it accept `tools` (and a forced
 * `toolChoice`), and which structured-output form does it honour?
 *
 * Ladder, first success wins, each rung verified by the SDK's own schema validation:
 *   1. `strict`  — JSON schema with `providerOptions.openai.strictJsonSchema: true`.
 *   2. `schema`  — JSON schema with `strictJsonSchema: false` (providers that reject strict
 *                  schemas but still honour `response_format: json_schema`).
 *   3. `json-object` — `{ type: "json" }` with NO schema. The OpenAI and OpenAI-compatible
 *                  providers both downgrade this to `response_format: { type: "json_object" }`,
 *                  which is the loosest form a JSON-mode endpoint offers.
 *   4. `none`    — every form was refused.
 *
 * Never throws: a timeout or an unreadable error records the capability as absent.
 */
export async function probeCapabilities(
  model: LanguageModelV4,
  config: ProviderConfig,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<ModelCapabilities> {
  const tools = await withTimeout(probeTools(model), timeoutMs, false);
  const toolChoice = tools
    ? await withTimeout(probeTools(model, true), timeoutMs, false)
    : false;

  let structuredOutput: ModelCapabilities["structuredOutput"] = "none";
  const ladder: Array<{ rung: { strict?: boolean; schema: boolean }; label: ModelCapabilities["structuredOutput"] }> = [
    { rung: { strict: true, schema: true }, label: "strict" },
    { rung: { strict: false, schema: true }, label: "schema" },
    { rung: { schema: false }, label: "json-object" },
  ];
  for (const step of ladder) {
    const outcome = await withTimeout(structuredRung(model, step.rung), timeoutMs, "unreachable" as ProbeFailure);
    if (outcome === "accepted") {
      structuredOutput = step.label;
      break;
    }
    if (outcome === "unreachable") break;
  }

  const capabilities: ModelCapabilities = { tools, toolChoice, structuredOutput, checkedAt: new Date().toISOString() };
  await providerConfigStore().upsert({ ...config, capabilities });
  return capabilities;
}
