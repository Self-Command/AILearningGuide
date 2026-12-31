import { describe, expect, it } from "vitest";
import { lessonIssues } from "./lesson";
import { makePackage } from "./test-helpers";

describe("lessonIssues", () => {
  it("accepts the helper's lessons", () => {
    expect(lessonIssues(makePackage())).toEqual([]);
  });

  it("flags a Simple sentence over 19 words", () => {
    const long = "This is a sentence that keeps going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and still it does not stop here.";
    const pkg = makePackage();
    pkg.content.simple = pkg.content.simple.replace("## What to notice", `## What to notice\n\n${long}`);
    const issues = lessonIssues(pkg);
    expect(issues.some((i) => i.code === "lesson/readability" && i.path === "content/simple.mdx")).toBe(true);
  });

  it("requires Try this and A common mix-up in plain", () => {
    const pkg = makePackage();
    pkg.content.plain = pkg.content.plain.replace("**Try this:**", "Try this:");
    expect(lessonIssues(pkg).map((i) => i.code)).toContain("lesson/markers");
  });

  it("accepts a custom sections shape shared by all modes", () => {
    const pkg = makePackage();
    const sections = '{"Start here":"overview","How it works":"mechanism+lab","Limits":"limits","Next":"next"}';
    for (const mode of ["simple", "plain", "standard"] as const) {
      pkg.content[mode] = pkg.content[mode].replace(/^---\n/, `---\nsections: ${sections}\n`);
      pkg.content[mode] = reshape(pkg.content[mode], ["Start here", "How it works", "Limits", "Next"]);
    }
    expect(lessonIssues(pkg).filter((i) => i.code === "lesson/headings")).toEqual([]);
  });

  it("rejects a sections shape only one mode declares", () => {
    const pkg = makePackage();
    const sections = '{"Start here":"overview","How it works":"mechanism+lab","Limits":"limits","Next":"next"}';
    pkg.content.plain = pkg.content.plain
      .replace(/^---\n/, `---\nsections: ${sections}\n`)
      .replace(/^## .*$/gm, (line, i) => ["## Start here","## How it works","## Limits","## Next"][i] ?? line);
    expect(lessonIssues(pkg).map((i) => i.code)).toContain("lesson/headings");
  });

  it("rejects the seven headings out of order", () => {
    const pkg = makePackage();
    pkg.content.standard = pkg.content.standard.replace("## What it is", "## TEMP").replace("## Why it’s here", "## What it is").replace("## TEMP", "## Why it’s here");
    expect(lessonIssues(pkg).map((i) => i.code)).toContain("lesson/headings");
  });

  it("rejects terms frontmatter that differs from the glossary", () => {
    const pkg = makePackage();
    pkg.content.standard = pkg.content.standard.replace('"Alpha"', '"Not a term"');
    expect(lessonIssues(pkg).map((i) => i.code)).toContain("lesson/terms");
  });

  it("still checks markers and readability when frontmatter is missing", () => {
    const pkg = makePackage();
    // Strip frontmatter and both markers from plain, and add an over-long sentence so the
    // readability rule has something to report: all three rules must still run.
    const long = "This is a sentence that keeps going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and going and still it does not stop here.";
    pkg.content.plain = pkg.content.plain
      .replace(/^---\n[\s\S]*?\n---\n/, "")
      .replace(/\*\*Try this:\*\* /g, "")
      .replace(/\*\*A common mix-up:\*\* /g, "")
      .replace("## What to notice", `## What to notice\n\n${long}`);
    const codes = lessonIssues(pkg).map((i) => i.code);
    expect(codes).toContain("lesson/headings");
    expect(codes).toContain("lesson/markers");
    expect(codes).toContain("lesson/readability");
  });

  it("treats a non-object sections value as not declaring a shape", () => {
    const pkg = makePackage();
    for (const mode of ["simple", "plain", "standard"] as const) {
      pkg.content[mode] = pkg.content[mode]
        .replace(/^---\n/, '---\nsections: ["a", "b"]\n')
        .replace("## What it is\n", "");
    }
    const issues = lessonIssues(pkg);
    const headingMessages = issues.filter((i) => i.code === "lesson/headings").map((i) => i.message);
    expect(headingMessages.some((m) => m === 'missing "What it is" section')).toBe(true);
    expect(headingMessages.some((m) => m.includes("JSON"))).toBe(false);
  });
});

/**
 * Rewrites a lesson so its `##` headings are exactly `names`, in order: the first N−1 headings are
 * renamed and the remaining headings are folded into the last one (their text is kept).
 */
function reshape(source: string, names: string[]): string {
  let index = 0;
  return source.replace(/^## .*$/gm, (line) => {
    if (index < names.length - 1) return `## ${names[index++]}`;
    return index++ === names.length - 1 ? `## ${names[names.length - 1]}` : "";
  });
}
