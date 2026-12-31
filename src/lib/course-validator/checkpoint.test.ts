import { describe, expect, it } from "vitest";
import { checkpointIssues } from "./checkpoint";
import { makePackage } from "./test-helpers";

describe("checkpointIssues", () => {
  it("accepts the default package", () => {
    expect(checkpointIssues(makePackage())).toEqual([]);
  });

  it("rejects positional options", () => {
    const pkg = makePackage({
      checkpoint: [
        { prompt: "q", options: ["both A and B", "x", "y"], answer: 1, explanation: "long enough explanation", objective: 0 },
        ...makePackage().checkpoint.slice(1),
      ],
    });
    const issue = checkpointIssues(pkg).find((i) => i.code === "checkpoint/positional");
    expect(issue?.path).toBe("my-lab#question-0");
  });

  it("flags the correct option being longest in every question", () => {
    const q = (n: number) => ({ prompt: `q${n}`, options: ["short", "a much longer correct answer than the rest"], answer: 1, explanation: "long enough explanation", objective: n % 3 });
    const issues = checkpointIssues(makePackage({ checkpoint: [q(0), q(1), q(2)] }));
    expect(issues.map((i) => i.code)).toContain("checkpoint/longest");
    expect(issues.filter((i) => i.code === "checkpoint/longest")).toHaveLength(1);
  });

  it("leaves the cross-module half-share rule to the aggregate gate", () => {
    // 2 of 3 longest is fine per package (registry.test.ts caps only the all-questions case per
    // module); the <= 50% share is asserted across every course in equivalence.test.ts.
    const longest = { prompt: "q", options: ["short", "a much longer correct answer than the rest"], answer: 1, explanation: "long enough explanation", objective: 0 };
    const plain = { prompt: "q", options: ["short", "mid", "also mid"], answer: 1, explanation: "long enough explanation", objective: 1 };
    const issues = checkpointIssues(makePackage({ checkpoint: [longest, { ...longest, objective: 2 }, plain] }));
    expect(issues.map((i) => i.code)).not.toContain("checkpoint/longest");
  });

  it("requires at least two distinct options and a real answer index", () => {
    const pkg = makePackage({
      checkpoint: [
        { prompt: "q", options: ["same", "same"], answer: 0, explanation: "long enough explanation", objective: 0 },
        { prompt: "q", options: ["only one"], answer: 0, explanation: "long enough explanation", objective: 1 },
        { prompt: "q", options: ["a", "b"], answer: 5, explanation: "long enough explanation", objective: 2 },
      ],
    });
    const issues = checkpointIssues(pkg);
    expect(issues.filter((i) => i.code === "checkpoint/options")).toHaveLength(2);
    expect(issues.filter((i) => i.code === "checkpoint/answer")).toHaveLength(1);
  });

  it("requires an explanation over twenty characters", () => {
    const pkg = makePackage({
      checkpoint: [
        { prompt: "q", options: ["a", "b"], answer: 0, explanation: "too short", objective: 0 },
        ...makePackage().checkpoint.slice(1),
      ],
    });
    expect(checkpointIssues(pkg).map((i) => i.code)).toContain("checkpoint/answer");
  });
});
