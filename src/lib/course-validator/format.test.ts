import { describe, expect, it } from "vitest";
import { formatIssues, type Issue } from "./index";

describe("formatIssues", () => {
  it("prints one line per issue as path: message", () => {
    const issues: Issue[] = [
      { code: "structure/steps", path: "my-lab", message: "stepInstructions must contain one entry per step" },
      { code: "cards/missing", path: "my-lab/card-info.ts", message: 'no explanation for the "Heatmap" card' },
    ];
    expect(formatIssues(issues)).toBe(
      'my-lab: stepInstructions must contain one entry per step\nmy-lab/card-info.ts: no explanation for the "Heatmap" card',
    );
  });
  it("returns an empty string for no issues", () => {
    expect(formatIssues([])).toBe("");
  });
});
