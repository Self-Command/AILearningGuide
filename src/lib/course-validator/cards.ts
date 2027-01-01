import type { CourseCardInfo, CoursePackage, Issue } from "./types";
// @ts-expect-error — untyped ESM script shared with `npm run check:modules`
import { labSurfaceLabels } from "../../../scripts/lib/lab-surface-labels.mjs";

/**
 * The lab-card rules `scripts/check-modules.mjs` and `src/modules/card-info.test.ts` enforce on
 * `card-info.ts`, expressed over a `CoursePackage`. Labels are read statically from the lab
 * source, exactly as the script reads them, so a dynamic `label=` is reported rather than guessed.
 */
export function cardIssues(pkg: CoursePackage): Issue[] {
  const issues: Issue[] = [];
  const at = (code: Issue["code"], message: string) =>
    issues.push({ code, path: `${pkg.slug}/card-info.ts`, message });

  const { labels, dynamic } = labSurfaceLabels(pkg.labSource);
  for (const attributes of dynamic) {
    at("cards/fields", `LabSurface label must be a string literal, found "${attributes}"`);
  }
  for (const label of labels) {
    if (!(label in pkg.cardInfo)) at("cards/missing", `no explanation for the "${label}" card`);
  }
  for (const label of Object.keys(pkg.cardInfo)) {
    if (!labels.includes(label)) at("cards/orphan", `"${label}" matches no LabSurface label`);
  }

  for (const [label, info] of Object.entries(pkg.cardInfo)) {
    fieldsIssues(label, info, at);
  }
  return issues;
}

const PLACEHOLDER = /\bTODO\b|\bTBD\b|\bLorem\b|\bundefined\b|\bNaN\b/;

/** `title`/`summary` floors come from `card-info.test.ts`; the bullet counts from `check-modules.mjs`. */
function fieldsIssues(label: string, info: CourseCardInfo, at: (code: Issue["code"], message: string) => void) {
  if (!info.title.trim() || info.title.length <= 3) at("cards/fields", `"${label}" needs a title longer than 3 characters`);
  if (!info.summary.trim() || info.summary.length <= 80) at("cards/fields", `"${label}" needs a summary longer than 80 characters`);
  for (const field of ["whatYouSee", "howItWorks", "limits"] as const) {
    if (info[field].length < 2) {
      at("cards/fields", `"${label}" needs at least 2 ${field} bullets, found ${info[field].length}`);
    }
  }
  if (!info.limits.some((limit) => limit.startsWith("In this lab: "))) {
    at("cards/limits", `"${label}" limits must include a "In this lab: " bullet`);
  }
  if (!info.limits.some((limit) => limit.startsWith("In general: "))) {
    at("cards/limits", `"${label}" limits must include a "In general: " bullet`);
  }
  const bullets = [...info.whatYouSee, ...info.howItWorks, ...(info.controls ?? []), ...(info.notice ?? []), ...info.limits];
  for (const bullet of bullets) {
    if (!bullet.trim()) at("cards/fields", `"${label}" has an empty bullet`);
    else if (PLACEHOLDER.test(bullet)) at("cards/fields", `"${label}" has an unresolved placeholder in "${bullet}"`);
  }
}
