import { describe, expect, it } from "vitest";
import {
  STYLE_EXCERPT,
  checkpointPrompt,
  contentPrompt,
  labPrompt,
  outlinePrompt,
  repairPrompt,
  researchPrompt,
} from "./prompts";

const brief = { topic: "attention", audience: "a curious student", depth: "intro", prerequisitesHint: "tokens" };

const outline = {
  slug: "attention",
  title: "Attention",
  tagline: "How each token chooses what to read.",
  objectives: ["Explain queries, keys and values", "Read an attention pattern"],
  prerequisites: ["module-07-next-token-prediction"],
  glossary: [{ term: "Query", definition: "The vector describing what a position is looking for." }],
  steps: ["Choose a query", "Compare keys"],
  stepInstructions: ["Click a word chip.", "Click a heatmap cell."],
};

const SDK_PRIMITIVES = [
  "LabSurface",
  "RangeControl",
  "SegmentedControl",
  "LineChart",
  "Heatmap",
  "ArcDiagram",
  "StageFlow",
  "PredictCheck",
  "GoalMeter",
  "StepPager",
  "Metric",
  "VectorChip",
  "FormulaWithValues",
];

const modules = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `module-${String(index).padStart(2, "0")}-lab-${index}`,
    title: `Lab ${index}`,
    order: index + 1,
    group: index % 2 === 0 ? "groundwork" : "foundations",
  }));

describe("every prompt", () => {
  it("returns a system prompt and a user prompt", () => {
    const prompts = [
      outlinePrompt(brief, modules(3)),
      researchPrompt(outline, brief),
      contentPrompt(outline, "plain", "What to notice"),
      labPrompt(outline),
      checkpointPrompt(outline),
      repairPrompt("previous reply", ["outline/steps: mismatch"]),
    ];
    for (const entry of prompts) {
      expect(entry.system.length).toBeGreaterThan(20);
      expect(entry.prompt.length).toBeGreaterThan(20);
    }
  });
});

describe("outlinePrompt", () => {
  it("renders every prerequisite candidate with its exact id, title and order, grouped", () => {
    const { prompt } = outlinePrompt(brief, modules(4));
    for (const module of modules(4)) {
      expect(prompt).toContain(`${module.id} | ${module.title} | lab ${module.order}`);
    }
    expect(prompt).toContain("## groundwork");
    expect(prompt).toContain("## foundations");
    expect(prompt.indexOf("## groundwork")).toBeLessThan(prompt.indexOf("## foundations"));
  });

  it("lists the brief and the outline fields the model must fill", () => {
    const { prompt } = outlinePrompt(brief, modules(1));
    expect(prompt).toContain(brief.topic);
    expect(prompt).toContain(brief.audience);
    expect(prompt).toContain("objectives");
    expect(prompt).toContain("glossary");
    expect(prompt).toContain("stepInstructions");
  });

  it("falls back to per-group summaries when the exact list exceeds 8k characters", () => {
    const many = modules(260);
    const { prompt } = outlinePrompt(brief, many);
    expect(prompt).toMatch(/summary/i);
    expect(prompt).toContain("groundwork: 130 labs");
    expect(prompt).toContain("foundations: 130 labs");
    // No single exact id survives the fallback.
    expect(prompt).not.toContain(many[259].id);
    expect(prompt.length).toBeLessThan(4000);
  });
});

describe("researchPrompt", () => {
  it("tells the model that every reference is verified and forbids invented DOIs", () => {
    const { prompt } = researchPrompt(outline, brief);
    expect(prompt).toMatch(/verified automatically/i);
    expect(prompt).toMatch(/never (write|invent) a DOI/i);
    expect(prompt).toContain("7 to 15");
    expect(prompt).toContain(outline.title);
  });
});

describe("contentPrompt", () => {
  it("keeps Chinese, per-section guidance, terminology and bounded context across modes", () => {
    const { prompt } = contentPrompt({ ...outline, title: "高等数学", glossary: [{ term: "导数", definition: "差商的极限" }] }, "plain", "What it is", {
      note: "以切线为例", reference: "标准正文", neighbours: [{ heading: "The big picture", markdown: "上文" + "长".repeat(920) + "末尾" }],
    });
    expect(prompt).toMatch(/Chinese|中文/);
    for (const text of ["以切线为例", "导数", "差商的极限", "标准正文", "上文"]) expect(prompt).toContain(text);
    expect(prompt).not.toContain("末尾");
  });

  it("requires both markers in simple and plain and neither in standard", () => {
    for (const mode of ["simple", "plain"] as const) {
      const { prompt } = contentPrompt(outline, mode, "How to play with it");
      expect(prompt).toContain("**Try this:**");
      expect(prompt).toContain("**A common mix-up:**");
    }
    const standard = contentPrompt(outline, "standard", "How to play with it").prompt;
    expect(standard).not.toContain("**Try this:**");
    expect(standard).not.toContain("**A common mix-up:**");
  });

  it("names the section and the reading band for the target mode", () => {
    const simple = contentPrompt(outline, "simple", "What to notice").prompt;
    expect(simple).toContain("What to notice");
    expect(simple).toMatch(/grade 7 or below/i);
    expect(simple).toMatch(/under 20 words/i);
    const plain = contentPrompt(outline, "plain", "What to notice").prompt;
    expect(plain).toMatch(/grade 8 to 10/i);
  });

  it("embeds a style excerpt under 2,500 characters, not the whole guide", () => {
    expect(STYLE_EXCERPT.length).toBeLessThan(2500);
    expect(STYLE_EXCERPT).toContain("under 80 words");
    expect(STYLE_EXCERPT).toContain("Introduce a term");
    const { prompt } = contentPrompt(outline, "plain", "What it is");
    expect(prompt).toContain(STYLE_EXCERPT);
  });

  it("gives every section call a bounded length budget", () => {
    const { prompt } = contentPrompt(outline, "simple", "What it is");
    expect(prompt).toMatch(/4 to 7 short paragraphs/i);
    expect(prompt).toMatch(/250 to 550 Chinese characters/i);
  });
});

describe("labPrompt", () => {
  it("names every SDK primitive and the card-info contract", () => {
    const { prompt } = labPrompt(outline);
    for (const primitive of SDK_PRIMITIVES) {
      expect(prompt, `missing ${primitive}`).toContain(primitive);
    }
    expect(prompt).toContain('LabSurface label="');
    expect(prompt).toContain("In this lab: ");
    expect(prompt).toContain("In general: ");
    expect(prompt).toContain("module-sdk");
    expect(prompt).toMatch(/controls.*notice.*arrays/i);
    expect(prompt).toMatch(/summary.*80 characters/i);
  });
});

describe("checkpointPrompt", () => {
  it("asks for at least three questions and ties each to an objective index", () => {
    const { prompt } = checkpointPrompt(outline);
    expect(prompt).toMatch(/at least three/i);
    expect(prompt).toContain("objective");
    expect(prompt).toContain("0 to 1");
    expect(prompt).toMatch(/no "all of the above"/i);
  });
});

describe("repairPrompt", () => {
  it("includes the previous reply and every issue string", () => {
    const issues = ["outline/steps: stepInstructions must match steps", "lesson/readability: 22-word sentence"];
    const { prompt } = repairPrompt("the earlier reply", issues);
    expect(prompt).toContain("the earlier reply");
    for (const issue of issues) expect(prompt).toContain(issue);
  });
});
