import { describe, expect, it } from "vitest";
import { structureIssues } from "./structure";
import { makePackage } from "./test-helpers";

describe("structureIssues", () => {
  it("accepts a well-formed package", () => {
    expect(structureIssues(makePackage())).toEqual([]);
  });
  it("rejects mismatched step instructions", () => {
    const pkg = makePackage({ stepInstructions: ["only one"] });
    expect(structureIssues(pkg).map((i) => i.code)).toContain("structure/steps");
  });
  it("requires every objective to be covered by a checkpoint", () => {
    const pkg = makePackage({ objectives: ["a", "b", "c"], checkpoint: [
      { prompt: "q1", options: ["x", "y", "z"], answer: 0, explanation: "long enough explanation", objective: 0 },
      { prompt: "q2", options: ["x", "y", "z"], answer: 1, explanation: "long enough explanation", objective: 1 },
      { prompt: "q3", options: ["x", "y", "z"], answer: 2, explanation: "long enough explanation", objective: 1 },
    ] });
    expect(structureIssues(pkg).map((i) => i.code)).toContain("structure/objective-coverage");
  });
});
