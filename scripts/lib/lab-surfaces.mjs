import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

/**
 * Static discovery of the `LabSurface` cards each module renders.
 *
 * Card explanations are keyed by surface label, so both `check:modules` and the
 * card-info test need the same list of labels per module. A module renders its own
 * `Explore.tsx`, or delegates its lab elsewhere; both delegations are resolved here, in
 * the same order as `effectiveLabSource` in the validator's built-in adapter:
 *
 * 1. `lab.source.ts?raw` — a course exported by Stage 6 wraps its lab this way, so the
 *    `LabSurface` labels live in `lab.source.ts` beside `Explore.tsx`.
 * 2. `PlannedLab` — a freshly scaffolded module renders the placeholder's one card.
 */

/** The wrapper a Stage 6 export emits for `Explore.tsx`; the lab is imported as a raw string. */
const LAB_SOURCE_IMPORT = /\blab\.source\.ts\?raw\b/;

/** Finds the `>` that closes an opening JSX tag, ignoring braces and arrows. */
function openingTagEnd(source, from) {
  let depth = 0;
  for (let index = from; index < source.length; index += 1) {
    const character = source[index];
    if (character === "{") depth += 1;
    else if (character === "}") depth -= 1;
    else if (character === ">" && depth === 0 && source[index - 1] !== "=") return index;
  }
  return source.length;
}

/** Collects the literal `label` of every `<LabSurface>` in a source string. */
export function labSurfaceLabels(source) {
  const labels = [];
  const dynamic = [];
  const tag = "<LabSurface";

  for (let index = source.indexOf(tag); index !== -1; index = source.indexOf(tag, index + tag.length)) {
    const attributes = source.slice(index, openingTagEnd(source, index + tag.length));
    const literal = attributes.match(/\blabel="((?:[^"\\]|\\.)*)"/)?.[1];
    if (literal) labels.push(literal);
    else if (/\blabel=/.test(attributes)) dynamic.push(attributes.slice(0, 80));
  }

  return { labels, dynamic };
}

/**
 * Resolves every module's card labels.
 *
 * @param root absolute path to the repository root
 * @returns Map of module slug to `{ labels, dynamic }`
 */
export async function collectModuleLabels(root) {
  const modulesRoot = path.join(root, "src", "modules");
  const folders = (await readdir(modulesRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const plannedSource = await readFile(
    path.join(root, "src", "module-sdk", "PlannedLab.tsx"),
    "utf8",
  );
  const plannedLabels = labSurfaceLabels(plannedSource);
  const byModule = new Map();

  for (const slug of folders) {
    let explore = "";
    try {
      explore = await readFile(path.join(modulesRoot, slug, "Explore.tsx"), "utf8");
    } catch {
      continue;
    }

    const own = labSurfaceLabels(explore);
    // A module with labels of its own is scanned as is.
    if (own.labels.length !== 0) {
      byModule.set(slug, own);
      continue;
    }
    // A Stage 6 export renders its lab from `lab.source.ts`; scan that file for the wrapper.
    if (LAB_SOURCE_IMPORT.test(explore)) {
      try {
        byModule.set(slug, labSurfaceLabels(await readFile(path.join(modulesRoot, slug, "lab.source.ts"), "utf8")));
      } catch {
        byModule.set(slug, own);
      }
      continue;
    }
    // A module that only delegates to PlannedLab renders that placeholder's surface.
    if (/\bPlannedLab\b/.test(explore)) {
      byModule.set(slug, plannedLabels);
    } else {
      byModule.set(slug, own);
    }
  }

  return byModule;
}
