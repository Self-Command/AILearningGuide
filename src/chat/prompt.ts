/**
 * The topic-guide system prompt for the in-browser (Web) transport.
 *
 * This is a byte-for-byte port of `topic_guide_system_prompt` / `DEFAULT_SYSTEM_PROMPT` /
 * `explanation_style` in `src-tauri/src/cloud_providers.rs`. The Desktop transport lets Rust build
 * the prompt from the same inputs; the Web transport has no Rust, so it builds it here. The two
 * must stay identical or the same question would be answered differently per platform — the
 * fixture test in `prompt.test.ts` is pinned to the Rust output.
 */
import type { ExplanationMode } from "@app/module-sdk";

export interface ChatContext {
  moduleTitle: string;
  mode: ExplanationMode | string;
  objectives: string[];
  currentStep: string;
  stateJson: string;
}

/**
 * Exported so the Desktop transport can compose `TEMPLATE + toolPreamble` for Rust. Rust replaces
 * its own template with whatever `systemPrompt` it receives (then renders the `{…}` placeholders
 * into it), so the TS side must send the whole template, never a bare tool preamble.
 */
export const TEMPLATE = [
  'You are the topic guide for the learning module "{module_title}".',
  "Stay within this module. If the learner asks about another subject, briefly redirect them.",
  "{explanation_style} Be concise, accurate, and distinguish the toy visualization from real models.",
  "Learning objectives:",
  "{objectives}",
  "Current step: {current_step}",
  "Current live interactive state: {state_json}",
  "Refer to the live state when it helps. Do not reveal hidden chain-of-thought; provide only the useful answer.",
].join("\n");

/** Mirrors Rust's `explanation_style(mode)`: simple and plain match their lessons; anything else is Standard. */
export function explanationStyle(mode: string): string {
  switch (mode) {
    case "simple":
      return "Explain so an 8th grader (about 13 to 14 years old) can easily follow. Keep sentences short and direct, under 20 words. Use everyday words, and define any technical term the moment you use it. Use active voice. Use a relatable real-world comparison for abstract ideas. Stay clear and engaging without talking down to the learner.";
    case "plain":
      return "Explain at a grade 8 to 10 reading level: everyday words, describe any technical term before using it, and give a concrete example or a short everyday comparison when it helps.";
    default:
      return "Explain in standard language: use the accepted technical vocabulary and define specialized terms near first use.";
  }
}

/**
 * Replaces each `{name}` placeholder in one pass, so a value that itself contains braces is never
 * expanded a second time. Unknown placeholders are left as written. Same contract as Rust's
 * `render_template`.
 */
function renderTemplate(template: string, values: ReadonlyArray<readonly [string, string]>): string {
  let out = "";
  let rest = template;
  while (true) {
    const start = rest.indexOf("{");
    if (start === -1) break;
    out += rest.slice(0, start);
    const after = rest.slice(start);
    const match = values.find(([name]) => after.startsWith(`{${name}}`));
    if (match) {
      out += match[1];
      rest = after.slice(match[0].length + 2);
    } else {
      out += "{";
      rest = after.slice(1);
    }
  }
  return out + rest;
}

/** The system prompt for one question, identical to what the Desktop side sends to the provider. */
export function contextSystemPrompt(context: ChatContext): string {
  const objectives = context.objectives.map((objective) => `- ${objective}`).join("\n");
  return renderTemplate(TEMPLATE, [
    ["module_title", context.moduleTitle],
    ["explanation_style", explanationStyle(context.mode)],
    ["objectives", objectives],
    ["current_step", context.currentStep],
    ["state_json", context.stateJson],
  ]);
}
