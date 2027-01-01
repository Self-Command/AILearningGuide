import { describe, expect, it } from "vitest";
import { explanationStyle, contextSystemPrompt } from "./prompt";

/**
 * The fixtures are the exact strings the Rust side produces from
 * `cloud_providers.rs::DEFAULT_SYSTEM_PROMPT` + `explanation_style(mode)` (verified 2027-01-01).
 * Web and Desktop must send byte-identical system prompts so the same question gets the same
 * kind of answer on either platform.
 */
describe("contextSystemPrompt", () => {
  const context = {
    moduleTitle: "Attention",
    mode: "plain" as const,
    objectives: ["Distinguish queries, keys, and values", "Read an attention pattern"],
    currentStep: "Compare keys",
    stateJson: '{"head":3}',
  };

  it("renders the Rust template for plain mode", () => {
    expect(contextSystemPrompt(context)).toBe(
      [
        'You are the topic guide for the learning module "Attention".',
        "Stay within this module. If the learner asks about another subject, briefly redirect them.",
        "Explain at a grade 8 to 10 reading level: everyday words, describe any technical term before using it, and give a concrete example or a short everyday comparison when it helps. Be concise, accurate, and distinguish the toy visualization from real models.",
        "Learning objectives:",
        "- Distinguish queries, keys, and values",
        "- Read an attention pattern",
        "Current step: Compare keys",
        'Current live interactive state: {"head":3}',
        "Refer to the live state when it helps. Do not reveal hidden chain-of-thought; provide only the useful answer.",
      ].join("\n"),
    );
  });

  it("switches the explanation style for simple and standard", () => {
    expect(contextSystemPrompt({ ...context, mode: "simple" })).toContain(
      "Explain so an 8th grader (about 13 to 14 years old) can easily follow.",
    );
    expect(contextSystemPrompt({ ...context, mode: "standard" })).toContain(
      "Explain in standard language: use the accepted technical vocabulary and define specialized terms near first use.",
    );
    expect(explanationStyle("unknown-mode")).toBe(explanationStyle("standard"));
  });

  it("fills each placeholder once so a value containing braces is not re-expanded", () => {
    const rendered = contextSystemPrompt({ ...context, moduleTitle: "{current_step}" });
    expect(rendered).toContain('learning module "{current_step}".');
    expect(rendered).not.toContain('learning module "Compare keys".');
  });
});
