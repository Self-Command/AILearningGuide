import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { modules } from "@app/modules/registry";
import { toPackage } from "./builtin-adapter";
import { isAnswerStrictlyLongest } from "./checkpoint";
import { formatIssues, validateCourse } from "./index";

// ESM Vitest has no __dirname; resolve src/modules relative to this file.
const modulesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../modules");

describe("validateCourse equivalence", () => {
  it("accepts all 62 built-in courses", () => {
    const failures = modules
      .map((module) => [module.slug, validateCourse(toPackage(module, modulesRoot))] as const)
      .filter(([, issues]) => issues.length > 0)
      .map(([slug, issues]) => `${slug}\n${formatIssues(issues)}`);
    expect(failures, failures.join("\n\n")).toEqual([]);
  });

  // `registry.test.ts:151` caps the longest-correct-option share across ALL modules, not per
  // module; `checkpointIssues` can only see one package, so the aggregate lives here.
  it("keeps the longest-correct-option share at or below half across all courses", () => {
    let longest = 0;
    let total = 0;
    for (const module of modules) {
      for (const question of toPackage(module, modulesRoot).checkpoint) {
        if (isAnswerStrictlyLongest(question)) longest += 1;
        total += 1;
      }
    }
    expect(total).toBeGreaterThan(0);
    expect(longest / total).toBeLessThanOrEqual(0.5);
  });
});
