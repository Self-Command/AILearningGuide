import { readFileSync } from "node:fs";
import path from "node:path";
import { checkpointQuestions } from "@app/module-sdk";
import type { RegisteredModule } from "@app/modules/registry";
import type { CourseCardInfo, CoursePackage, ExplanationMode } from "./types";
// @ts-expect-error — untyped ESM script shared with `npm run check:modules`
import { labSurfaceLabels } from "../../../scripts/lib/lab-surfaces.mjs";

/**
 * Where a freshly scaffolded module's single placeholder surface is defined, relative to
 * `modulesRoot` (which is `src/modules`): the placeholder lives beside it under `src/module-sdk`.
 */
const PLANNED_LAB_PATH = ["module-sdk", "PlannedLab.tsx"];
const MODES: ReadonlyArray<ExplanationMode> = ["simple", "plain", "standard"];

function readText(file: string): string {
  return readFileSync(file, "utf8");
}

/**
 * The lab source the card scanner should read for a built-in module.
 *
 * `scripts/lib/lab-surfaces.mjs` (`collectModuleLabels`) does not scan a module's own
 * `Explore.tsx` when the module only delegates to `PlannedLab`: it substitutes the placeholder's
 * source, because that is what the module actually renders (one `Planned interactive` card). The
 * same rule applies here so `cardIssues` sees exactly the labels `check-modules.mjs` sees.
 *
 * `modulesRoot` is the `src/modules` folder; the placeholder lives beside it under
 * `src/module-sdk`, hence the `..` before `module-sdk`.
 */
export function effectiveLabSource(exploreSource: string, modulesRoot: string): string {
  // Same condition as `collectModuleLabels`: no literal label of its own, and it delegates.
  if (labSurfaceLabels(exploreSource).labels.length !== 0 || !/\bPlannedLab\b/.test(exploreSource)) {
    return exploreSource;
  }
  return readText(path.join(modulesRoot, "..", ...PLANNED_LAB_PATH));
}

/**
 * Adapts a registered built-in module into the `CoursePackage` the validator rules consume, reading
 * the three lessons and the lab source from `modulesRoot/<slug>/`. Node-only: it touches the disk.
 */
export function toPackage(module: RegisteredModule, modulesRoot: string): CoursePackage {
  const folder = path.join(modulesRoot, module.slug);
  const content = Object.fromEntries(
    MODES.map((mode) => [mode, readText(path.join(folder, "content", `${mode}.mdx`))]),
  ) as Record<ExplanationMode, string>;

  return {
    id: module.id,
    slug: module.slug,
    folder: module.slug,
    title: module.title,
    group: module.group,
    order: module.order,
    icon: module.icon,
    prerequisites: [...module.prerequisites],
    objectives: [...module.objectives],
    glossary: module.glossary.map((term) => ({ ...term })),
    steps: [...module.steps],
    stepInstructions: [...module.stepInstructions],
    stateVersion: module.stateVersion,
    checkpoint: checkpointQuestions(module).map((question) => ({
      prompt: question.prompt,
      options: [...question.options],
      answer: question.answer,
      explanation: question.explanation,
      ...(question.objective !== undefined ? { objective: question.objective } : {}),
    })),
    content,
    // `ModuleCardInfo` and `CourseCardInfo` are structurally identical; the registry already parsed it.
    cardInfo: module.cardInfo as unknown as Record<string, CourseCardInfo>,
    labSource: effectiveLabSource(readText(path.join(folder, "Explore.tsx")), modulesRoot),
    source: "builtin",
  };
}
