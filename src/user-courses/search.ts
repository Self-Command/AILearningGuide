import type { ExplanationMode } from "@app/lib/course-validator";
import type { SearchDocument } from "@app/search/types";
import { userCourses } from "./registry-merge";
import type { StoredCourse } from "./types";

/**
 * Search documents for an installed user course, built to the SAME shape as the packaged index
 * (`scripts/lib/search-documents.mjs`) so the palette, the focus mapping and the rank ordering
 * treat a user course exactly like a built-in one.
 *
 * Every id is prefixed `user:<slug>:` so a user document can never collide with a packaged id,
 * and every document carries `groupId: "mine"` so the palette can label it "My courses".
 *
 * The helper functions below are ports of the script's, not imports: the script is a Node
 * build-time module and this file runs in the browser. Keep them in step by hand — the test
 * pins the counts, kinds and rank boosts the script produces.
 */

const MODE_LABELS: Record<ExplanationMode, string> = {
  simple: "Simple",
  plain: "Plain",
  standard: "Standard",
};

/** The packaged index prefixes a user course's documents this way; the palette keys on it. */
export const USER_DOCUMENT_PREFIX = "user:";

export function isUserSearchDocument(document: Pick<SearchDocument, "id">): boolean {
  return document.id.startsWith(USER_DOCUMENT_PREFIX);
}

function slugify(value: string): string {
  return String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘ʻʼ`']/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Strips the markdown the lessons use so the index stores readable prose. */
function markdownToPlain(source: string): string {
  return collapseWhitespace(
    source
      .replace(/^---[\s\S]*?---\n/, "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/^[-*]\s+/gm, "")
      .replace(/^\d+\.\s+/gm, ""),
  );
}

/** Splits a lesson on its `##` headings the way the packaged index does. */
function splitLearnSections(source: string): { title: string; body: string }[] {
  const body = source.replace(/^---[\s\S]*?---\n/, "");
  const sections: { title: string; body: string }[] = [];
  const matches = [...body.matchAll(/^## (.+)$/gm)];
  matches.forEach((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[index + 1]?.index ?? body.length;
    sections.push({ title: collapseWhitespace(match[1]), body: markdownToPlain(body.slice(start, end)) });
  });
  return sections;
}

function documentRecord(partial: Partial<SearchDocument> & Pick<SearchDocument, "id" | "kind" | "title">): SearchDocument {
  return {
    subtitle: "",
    body: "",
    moduleId: null,
    moduleTitle: null,
    moduleSlug: null,
    groupId: null,
    mode: null,
    section: null,
    stepIndex: null,
    term: null,
    cardLabel: null,
    screen: null,
    settingsTab: null,
    rankBoost: 1,
    ...partial,
  };
}

/** Every searchable document of one installed course. */
export function userSearchDocuments(stored: StoredCourse): SearchDocument[] {
  const pkg = stored.package;
  const prefix = `${USER_DOCUMENT_PREFIX}${pkg.slug}:`;
  const meta = {
    moduleId: pkg.id,
    moduleTitle: pkg.title,
    moduleSlug: pkg.slug,
    groupId: "mine",
  };
  const documents: SearchDocument[] = [];

  documents.push(
    documentRecord({
      id: `${prefix}module`,
      kind: "module",
      title: pkg.title,
      subtitle: "",
      body: collapseWhitespace(pkg.objectives.join(" ")),
      ...meta,
      rankBoost: 3,
    }),
  );

  pkg.steps.forEach((step, index) => {
    documents.push(
      documentRecord({
        id: `${prefix}step:${index}`,
        kind: "step",
        title: step,
        subtitle: `Step ${index + 1} · ${pkg.title}`,
        body: pkg.stepInstructions[index] ?? "",
        ...meta,
        stepIndex: index,
        rankBoost: 1.8,
      }),
    );
  });

  pkg.glossary.forEach((item) => {
    documents.push(
      documentRecord({
        id: `${prefix}glossary:${slugify(item.term)}`,
        kind: "glossary",
        title: item.term,
        subtitle: `Glossary · ${pkg.title}`,
        body: item.definition,
        ...meta,
        term: item.term,
        rankBoost: 2.2,
      }),
    );
  });

  pkg.checkpoint.forEach((checkpoint, index) => {
    const many = pkg.checkpoint.length > 1;
    documents.push(
      documentRecord({
        id: many ? `${prefix}checkpoint:${index}` : `${prefix}checkpoint`,
        kind: "checkpoint",
        title: checkpoint.prompt || `Checkpoint · ${pkg.title}`,
        subtitle: many ? `Checkpoint · ${pkg.title} · question ${index + 1}` : `Checkpoint · ${pkg.title}`,
        body: collapseWhitespace([checkpoint.prompt, ...checkpoint.options, checkpoint.explanation].join(" ")),
        ...meta,
        rankBoost: 1.4,
      }),
    );
  });

  for (const mode of Object.keys(MODE_LABELS) as ExplanationMode[]) {
    for (const section of splitLearnSections(pkg.content[mode])) {
      documents.push(
        documentRecord({
          id: `${prefix}learn:${mode}:${slugify(section.title)}`,
          kind: "learn",
          title: section.title,
          subtitle: `${MODE_LABELS[mode]} · ${pkg.title}`,
          body: section.body,
          ...meta,
          mode,
          section: section.title,
          rankBoost: 1.15,
        }),
      );
    }
  }

  for (const [label, info] of Object.entries(pkg.cardInfo)) {
    documents.push(
      documentRecord({
        id: `${prefix}card:${slugify(label)}`,
        kind: "card",
        title: info.title || label,
        subtitle: `${label} · ${pkg.title}`,
        body: collapseWhitespace(
          [info.title, info.summary, ...info.whatYouSee, ...info.howItWorks, ...(info.controls ?? []), ...(info.notice ?? []), ...info.limits].join(" "),
        ),
        ...meta,
        cardLabel: label,
        rankBoost: 1.55,
      }),
    );
  }

  return documents;
}

/** Every document of every installed course, for the in-memory (web) search path. */
export function allUserSearchDocuments(): SearchDocument[] {
  return userCourses().flatMap(userSearchDocuments);
}
