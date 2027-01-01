import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { StudioState } from "../types";
import { StructuredOutputError, type generateStructured } from "../structured";

import { runOutline } from "./outline";

const modules = [
  { id: "module-01-what-is-ai", title: "What AI is", order: 1, group: "groundwork" },
  { id: "module-08-attention", title: "Attention", order: 19, group: "inside-models" },
  { id: "user-some-lab", title: "A user lab", order: 1000, group: "mine" },
];

const state = (): StudioState => ({
  id: "studio-1",
  slug: "new-lab",
  title: "",
  step: "outline",
  statuses: { outline: "running", research: "idle", content: "idle", lab: "idle", checkpoint: "idle" },
  references: [],
  sections: { simple: {}, plain: {}, standard: {} },
  issues: [],
  provenance: {
    model: "m",
    provider: "p",
    structuredRung: "schema",
    startedAt: "now",
    updatedAt: "now",
    repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
  },
  confirmedA: false,
  confirmedB: false,
});

const outline = (overrides: Record<string, unknown> = {}) => ({
  slug: "my-new-lab",
  title: "My New Lab",
  tagline: "A lab about something.",
  objectives: ["a", "b", "c"],
  prerequisites: ["module-01-what-is-ai"],
  glossary: Array.from({ length: 6 }, (_, i) => ({ term: `t${i}`, definition: `d${i}` })),
  steps: ["One", "Two", "Three"],
  stepInstructions: ["i1", "i2", "i3"],
  ...overrides,
});

const model = {} as LanguageModelV4;
const generate = vi.fn();
const generateTyped = generate as unknown as typeof generateStructured;
const deps = () => ({ model, rung: "schema" as const, brief: { topic: "x", audience: "y" }, modules, generate: generateTyped });

describe("runOutline", () => {
  beforeEach(() => generate.mockReset());

  it("returns the outline when every prerequisite resolves to an earlier lab", async () => {
    generate.mockResolvedValue({ value: outline(), repairRounds: 0, rungUsed: "schema" });
    const result = await runOutline(state(), deps());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.outline.prerequisites).toEqual(["module-01-what-is-ai"]);
  });

  it("resolves a prerequisite given as a TITLE (the prompt's fallback form) to its id", async () => {
    generate.mockResolvedValue({
      value: outline({ prerequisites: ["Attention"] }),
      repairRounds: 0,
      rungUsed: "schema",
    });
    const result = await runOutline(state(), deps());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.outline.prerequisites).toEqual(["module-08-attention"]);
  });

  it("parks with an issue when a prerequisite matches no lab", async () => {
    generate.mockResolvedValue({
      value: outline({ prerequisites: ["module-01-what-is-ai", "No Such Lab"] }),
      repairRounds: 0,
      rungUsed: "schema",
    });
    const result = await runOutline(state(), deps());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0].code).toBe("studio/prerequisite");
      expect(result.issues[0].message).toContain("No Such Lab");
    }
  });

  it("parks with an issue when the slug collides with a built-in lab", async () => {
    generate.mockResolvedValue({
      value: outline({ slug: "attention" }),
      repairRounds: 0,
      rungUsed: "schema",
    });
    const result = await runOutline(state(), { ...deps(), modules: [...modules, { id: "module-08-attention", title: "Attention", order: 19, group: "inside-models", slug: "attention" }] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].code).toBe("studio/slug");
  });

  it("parks with an issue when the slug is not kebab-case", async () => {
    generate.mockResolvedValue({ value: outline({ slug: "Not Kebab" }), repairRounds: 0, rungUsed: "schema" });
    const result = await runOutline(state(), deps());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].code).toBe("studio/slug");
  });

  it("turns a StructuredOutputError into a parked result with the schema issues", async () => {
    const error = new StructuredOutputError([[{ path: "objectives", message: "too few" }]]);
    // A local mock so this case cannot inherit state from the resolved-value cases above.
    const rejecting = vi.fn().mockImplementation(() => Promise.reject(error)) as unknown as typeof generateStructured;
    const result = await runOutline(state(), { ...deps(), generate: rejecting });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0].message).toBe("too few");
  });
});

