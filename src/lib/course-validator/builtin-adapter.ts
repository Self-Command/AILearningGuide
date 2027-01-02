import { readFileSync } from "node:fs";
import path from "node:path";
import { checkpointQuestions } from "@app/module-sdk";
import type { RegisteredModule } from "@app/modules/registry";
import type { CourseCardInfo, CoursePackage, ExplanationMode } from "./types";
// @ts-expect-error — untyped ESM script shared with `npm run check:modules`
import { labSurfaceLabels } from "../../../scripts/lib/lab-surface-labels.mjs";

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
 * `scripts/lib/lab-surface-labels.mjs` (`collectModuleLabels`) does not scan a module's own
 * `Explore.tsx` when the module delegates its lab elsewhere: it substitutes the source that is
 * actually rendered. Two delegations exist, resolved in this order:
 *
 * 1. `lab.source.ts?raw` — a course exported by Stage 6 wraps its lab this way. `Explore.tsx` only
 *    imports the AI-authored TSX as a string and renders it through the sandbox, so the
 *    `LabSurface` labels live in `lab.source.ts`, beside `Explore.tsx`.
 * 2. `PlannedLab` — a freshly scaffolded module renders the placeholder's one `Planned interactive`
 *    card, whose source lives under `src/module-sdk`.
 *
 * The same rules apply here so `cardIssues` sees exactly the labels `check-modules.mjs` sees.
 *
 * `modulesRoot` is the `src/modules` folder; the placeholder lives beside it under
 * `src/module-sdk`, hence the `..` before `module-sdk`. `slug` is the module's folder name and is
 * required only for the `lab.source.ts` delegation.
 */
export function effectiveLabSource(exploreSource: string, modulesRoot: string, slug?: string): string {
  // Same precedence as `collectModuleLabels`: a module with labels of its own is scanned as is.
  if (labSurfaceLabels(exploreSource).labels.length !== 0) return exploreSource;
  if (/\blab\.source\.ts\?raw\b/.test(exploreSource)) {
    if (!slug) return exploreSource;
    return readText(path.join(modulesRoot, slug, "lab.source.ts"));
  }
  if (/\bPlannedLab\b/.test(exploreSource)) {
    return readText(path.join(modulesRoot, "..", ...PLANNED_LAB_PATH));
  }
  return exploreSource;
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
    labSource: effectiveLabSource(readText(path.join(folder, "Explore.tsx")), modulesRoot, module.slug),
    source: "builtin",
  };
}
