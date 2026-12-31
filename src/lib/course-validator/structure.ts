import type { CoursePackage, Issue } from "./types";

/**
 * The module-definition rules `scripts/check-modules.mjs` enforces on `module.ts`, expressed
 * over a `CoursePackage` instead of source text. Id/order uniqueness across the registry is
 * checked where the registry is assembled, not here: this function sees one course at a time.
 */
export function structureIssues(pkg: CoursePackage): Issue[] {
  const issues: Issue[] = [];
  const at = (code: Issue["code"], message: string) => issues.push({ code, path: pkg.slug, message });

  if (!pkg.id.trim()) at("structure/id", "module.ts has no literal id");
  if (pkg.slug !== pkg.folder) at("structure/id", "slug must match its folder name");
  if (!Number.isInteger(pkg.order) || pkg.order < 1) at("structure/order", "order must be a positive integer");
  if (!Number.isInteger(pkg.stateVersion) || pkg.stateVersion < 1) {
    at("structure/order", "stateVersion must be a positive integer");
  }

  if (pkg.steps.length === 0) {
    at("structure/steps", "steps must be a non-empty list");
  } else if (pkg.stepInstructions.length !== pkg.steps.length) {
    at("structure/steps", "stepInstructions must contain one entry per step");
  } else if (pkg.stepInstructions.some((instruction) => !instruction.trim())) {
    at("structure/steps", "every step needs a non-empty instruction");
  }

  if (pkg.glossary.length < 6) {
    at("structure/glossary", `glossary needs at least 6 terms, found ${pkg.glossary.length}`);
  }

  if (pkg.checkpoint.length < 3) {
    at("structure/checkpoint-shape", `checkpoint must be a list of at least 3 questions, found ${pkg.checkpoint.length}`);
  }
  const covered = new Set<number>();
  pkg.checkpoint.forEach((question, index) => {
    if (question.objective === undefined) return;
    if (question.objective >= pkg.objectives.length) {
      issues.push({
        code: "structure/objective-coverage",
        path: `${pkg.slug}/checkpoint/${index}`,
        message: `objective ${question.objective} is not one of the module's ${pkg.objectives.length} objectives`,
      });
      return;
    }
    covered.add(question.objective);
  });
  for (let objective = 0; objective < pkg.objectives.length; objective += 1) {
    if (!covered.has(objective)) {
      at("structure/objective-coverage", `no checkpoint question tests objective ${objective + 1}`);
    }
  }

  return issues;
}
