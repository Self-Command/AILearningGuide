import { describe, expect, it } from "vitest";
import type { StudioState } from "./types";
import { makePackage } from "@app/lib/course-validator/test-helpers";
import { validateCourse } from "@app/lib/course-validator";
import { LESSON_HEADINGS } from "./lesson";
import { toPackage, toPartialPackage } from "./to-package";

/**
 * A finished studio state whose section texts are copied from the validator's own passing
 * fixture, so `toPackage` is proven to assemble a package the full validator accepts — the
 * assembly is under test, not the model's prose.
 */
function finishedState(): StudioState {
  const pkg = makePackage({ slug: "my-lab", folder: "my-lab" });
  const sections = { simple: {}, plain: {}, standard: {} } as Record<
    "simple" | "plain" | "standard",
    Record<string, string>
  >;
  for (const mode of ["simple", "plain", "standard"] as const) {
    const body = pkg.content[mode];
    for (const heading of LESSON_HEADINGS) {
      const start = body.indexOf(`## ${heading}`);
      const nextStart = body.indexOf("\n## ", start + 1);
      sections[mode][heading] = body.slice(start + `## ${heading}`.length, nextStart === -1 ? undefined : nextStart).trim();
    }
  }
  return {
    id: "user-my-lab",
    slug: "my-lab",
    title: pkg.title,
    step: "checkpoint",
    statuses: { outline: "done", research: "done", content: "done", lab: "done", checkpoint: "done" },
    outline: {
      slug: "my-lab",
      title: pkg.title,
      tagline: "A lab about the core mechanism.",
      objectives: pkg.objectives,
      prerequisites: [],
      glossary: pkg.glossary,
      steps: pkg.steps,
      stepInstructions: pkg.stepInstructions,
    },
    references: [],
    sections,
    lab: { source: "export default () => <p>lab</p>;", cardInfo: {} },
    checkpoint: pkg.checkpoint,
    issues: [],
    provenance: {
      model: "m",
      provider: "p",
      structuredRung: "schema",
      startedAt: "2027-01-02T00:00:00Z",
      updatedAt: "2027-01-02T00:00:00Z",
      repairRounds: { outline: 0, research: 0, content: 0, lab: 0, checkpoint: 0 },
    },
    confirmedA: true,
    confirmedB: false,
  };
}

describe("toPackage", () => {
  it("assembles a package the full validator accepts", () => {
    const pkg = toPackage(finishedState(), 0);
    expect(validateCourse(pkg)).toEqual([]);
  });

  it("uses the user-course identity, order and folder", () => {
    const pkg = toPackage(finishedState(), 3);
    expect(pkg.source).toBe("user");
    expect(pkg.id).toBe("user-my-lab");
    expect(pkg.group).toBe("mine");
    expect(pkg.order).toBe(1003);
    expect(pkg.folder).toBe("my-lab");
    expect(pkg.slug).toBe("my-lab");
  });

  it("assembles each mode's lesson with its own sections and the shared frontmatter", () => {
    const state = finishedState();
    const pkg = toPackage(state, 0);
    expect(pkg.content.simple).toContain("**Try this:**");
    expect(pkg.content.standard).not.toContain("**Try this:**");
    expect(pkg.content.plain).toContain(`objectives: ${JSON.stringify(state.outline!.objectives)}`);
  });

  it("flags an incomplete state through the validator", () => {
    const state = finishedState();
    state.sections.simple = {};
    state.checkpoint = undefined;
    const issues = validateCourse(toPackage(state, 0));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.map((issue) => issue.code)).toContain("structure/checkpoint-shape");
  });
});

describe("toPartialPackage", () => {
  it("fills whatever exists and defaults the rest without throwing", () => {
    const state = finishedState();
    state.lab = undefined;
    state.checkpoint = undefined;
    const pkg = toPartialPackage(state);
    expect(pkg.labSource).toBe("");
    expect(pkg.checkpoint).toEqual([]);
    expect(pkg.slug).toBe("my-lab");
    expect(pkg.content.simple.length).toBeGreaterThan(0);
  });
});
