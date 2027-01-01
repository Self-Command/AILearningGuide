import type { CoursePackage, ExplanationMode, Issue } from "./types";
// @ts-expect-error — untyped ESM script shared with `npm run check:readability`
import { BANDS, measure } from "../../../scripts/lib/readability-core.mjs";

const MODES: ReadonlyArray<ExplanationMode> = ["standard", "plain", "simple"];
const LESSON_ROLES = ["overview", "mechanism", "lab", "limits", "next"];
const REQUIRED_SECTIONS = [
  "What it is",
  "Why it’s here",
  "How to play with it",
  "What to notice",
  "Where it breaks",
  "Going deeper",
];
const DEFAULT_HEADINGS = ["The big picture", ...REQUIRED_SECTIONS];

/** `##` heading text exactly as the script reads it: trimmed, apostrophes untouched. */
const rawHeadingsOf = (source: string) =>
  [...source.matchAll(/^## (.+)$/gm)].map((match) => match[1].trim());

function frontmatterOf(source: string): string | null {
  if (!source.startsWith("---\n")) return null;
  const end = source.indexOf("\n---", 4);
  return end === -1 ? null : source.slice(4, end);
}

function frontmatterField(frontmatter: string, name: string): string | undefined {
  return frontmatter.match(new RegExp(`^${name}:\\s*(.*)$`, "m"))?.[1];
}

function headingIssues(pkg: CoursePackage, mode: ExplanationMode, frontmatter: string, shapes: Map<ExplanationMode, string>): Issue[] {
  const path = `content/${mode}.mdx`;
  const source = pkg.content[mode];
  const rawHeadings = rawHeadingsOf(source);
  // The script only treats a one-line `{...}` as a declared shape; anything else falls through
  // to the default seven-heading branch (check-modules.mjs:140).
  const sectionsField = frontmatterField(frontmatter, "sections");
  const sectionsSource = sectionsField && /^\{.*\}$/.test(sectionsField) ? sectionsField : undefined;
  const push = (message: string): Issue => ({ code: "lesson/headings", path, message });

  if (sectionsSource === undefined) {
    for (const section of REQUIRED_SECTIONS) {
      if (!rawHeadings.includes(section)) return [push(`missing "${section}" section`)];
    }
    if (rawHeadings.join("\n") !== DEFAULT_HEADINGS.join("\n")) {
      return [push(`sections must be exactly, in order: ${DEFAULT_HEADINGS.join(" / ")}`)];
    }
    return [];
  }

  shapes.set(mode, sectionsSource);
  let declared: Record<string, string>;
  try {
    declared = JSON.parse(sectionsSource);
  } catch {
    return [push('"sections" frontmatter must be a JSON object on one line')];
  }
  const issues: Issue[] = [];
  const keys = Object.keys(declared);
  // Raw text comparison, as the script does (check-modules.mjs:152).
  if (rawHeadings.join("\n") !== keys.join("\n")) {
    issues.push(push('"##" headings must be exactly, in order, the "sections" keys'));
  }
  const roles = Object.values(declared).map((value) => String(value).split("+"));
  for (const role of roles.flat()) {
    if (!LESSON_ROLES.includes(role)) issues.push(push(`unknown section role "${role}"`));
  }
  if (!roles[0]?.includes("overview")) issues.push(push("the first section must be the overview"));
  for (const role of LESSON_ROLES) {
    if (!roles.some((list) => list.includes(role))) issues.push(push(`no section has the "${role}" role`));
  }
  return issues;
}

function markerIssues(pkg: CoursePackage, mode: ExplanationMode): Issue[] {
  if (mode === "standard") return [];
  const path = `content/${mode}.mdx`;
  const issues: Issue[] = [];
  if (!pkg.content[mode].includes("**Try this:**")) {
    issues.push({ code: "lesson/markers", path, message: 'needs a "Try this" nudge' });
  }
  if (!pkg.content[mode].includes("**A common mix-up:**")) {
    issues.push({ code: "lesson/markers", path, message: "needs a corrected misconception" });
  }
  return issues;
}

function termIssues(pkg: CoursePackage, mode: ExplanationMode, frontmatter: string): Issue[] {
  const path = `content/${mode}.mdx`;
  const source = frontmatterField(frontmatter, "terms");
  if (source === undefined) {
    return [{ code: "lesson/terms", path, message: '"terms" frontmatter must be a JSON array on one line' }];
  }
  let terms: unknown;
  try {
    terms = JSON.parse(source);
  } catch {
    return [{ code: "lesson/terms", path, message: '"terms" frontmatter must be a JSON array on one line' }];
  }
  const expected = pkg.glossary.map((item) => item.term);
  if (JSON.stringify(terms) !== JSON.stringify(expected)) {
    return [{ code: "lesson/terms", path, message: '"terms" frontmatter must match the module glossary exactly' }];
  }
  return [];
}

function readabilityIssues(pkg: CoursePackage, mode: ExplanationMode): Issue[] {
  const band = (BANDS as Record<string, typeof BANDS.plain & { wpsMin?: number; wpsMax?: number }>)[mode];
  if (!band) return [];
  const path = `content/${mode}.mdx`;
  const result = measure(pkg.content[mode], band.sentenceLimit);
  const issues: Issue[] = [];
  if (result.grade < band.gradeMin || result.grade > band.gradeMax) {
    issues.push({
      code: "lesson/readability",
      path,
      message: `reading grade ${result.grade.toFixed(1)} is outside ${band.gradeMin}–${band.gradeMax}`,
    });
  }
  if (band.wpsMin !== undefined && (result.wordsPerSentence < band.wpsMin || result.wordsPerSentence > band.wpsMax!)) {
    issues.push({
      code: "lesson/readability",
      path,
      message: `${result.wordsPerSentence.toFixed(1)} words per sentence is outside ${band.wpsMin}–${band.wpsMax}`,
    });
  }
  for (const sentence of result.longSentences) {
    if (sentence.words > band.sentenceMax) {
      issues.push({ code: "lesson/readability", path, message: `${sentence.words}-word sentence: ${sentence.text}` });
    }
  }
  return issues;
}

/**
 * The lesson rules `scripts/check-modules.mjs` enforces per reading mode, plus the readability
 * bands `scripts/lib/readability-core.mjs --check` enforces for Simple and Plain.
 */
export function lessonIssues(pkg: CoursePackage): Issue[] {
  const issues: Issue[] = [];
  const shapes = new Map<ExplanationMode, string>();
  for (const mode of MODES) {
    const frontmatter = frontmatterOf(pkg.content[mode]);
    if (frontmatter === null) {
      issues.push({ code: "lesson/headings", path: `content/${mode}.mdx`, message: "frontmatter is required" });
      // The script records the missing frontmatter and keeps going (check-modules.mjs:138): the
      // marker and readability rules read the body, not the frontmatter.
      issues.push(...markerIssues(pkg, mode));
      issues.push(...readabilityIssues(pkg, mode));
      continue;
    }
    issues.push(...headingIssues(pkg, mode, frontmatter, shapes));
    issues.push(...markerIssues(pkg, mode));
    issues.push(...termIssues(pkg, mode, frontmatter));
    issues.push(...readabilityIssues(pkg, mode));
  }
  if (shapes.size > 0 && (shapes.size !== MODES.length || new Set(shapes.values()).size !== 1)) {
    issues.push({ code: "lesson/headings", path: pkg.slug, message: 'all three modes must declare the same "sections" frontmatter' });
  }
  return issues;
}
