/**
 * The pure half of `readability.mjs`: the Flesch-Kincaid measure and its helpers.
 *
 * It lives in its own file because the browser bundle imports it — the course validator's
 * `lesson.ts` and the studio's content step both call `measure`. `readability.mjs` also
 * walks the module folders with `node:fs`, which Vite must never hand to the browser. The
 * CLI re-exports everything from here so the two halves cannot drift.
 */
// Reading-level report for the Simple and Plain lessons (src/modules/<slug>/content/{simple,plain}.mdx).
//
//   node scripts/readability.mjs                 one line per lesson, hardest first, for each mode
//   node scripts/readability.mjs <slug> [...]    detail for those modules: grade, longest
//                                                sentences, and the long words used most
//   node scripts/readability.mjs --mode simple   limit either report to one mode (simple or plain)
//   node scripts/readability.mjs --check         exit 1 if a lesson is outside its mode's grade band
//                                                or has a sentence over its mode's sentenceMax words
//
// The grade is Flesch-Kincaid: 0.39 × words per sentence + 11.8 × syllables per word − 15.59.
// Syllables are counted with a spelling heuristic, so treat a grade as ±0.5. Headings,
// frontmatter and fenced code are skipped; each list item counts as its own sentence; a
// number counts as one two-syllable word.
/**
 * Each measured mode's band (CONTENT_STYLE_GUIDE.md). Plain is written at a grade 8 to 10 reading
 * level; Simple is written so an 8th grader can follow, in sentences of 12 to 16 words on average
 * and all under 20 (19 at most). A sentence longer than `sentenceLimit` is listed in the detail report; one
 * longer than `sentenceMax` fails --check, as does an average outside `wpsMin` to `wpsMax` (Simple
 * only: below it the lesson reads as chopped-up fragments). Standard is not measured.
 */
export const BANDS = {
  simple: { gradeMin: 0, gradeMax: 7, sentenceLimit: 17, sentenceMax: 19, wpsMin: 11, wpsMax: 17 },
  plain: { gradeMin: 8, gradeMax: 10, sentenceLimit: 30, sentenceMax: 35 },
};

function target({ gradeMin, gradeMax }) {
  return gradeMin > 0 ? `${gradeMin}–${gradeMax}` : `≤ ${gradeMax}`;
}

export function syllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return /\d/.test(word) ? 2 : 0;
  if (w.length <= 3) return 1;
  const trimmed = w
    .replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, (m) => m.slice(0, 1))
    .replace(/^y/, "");
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

/** Lesson prose as a list of sentences, with markdown removed. */
export function sentencesOf(source) {
  const body = source
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^#{1,6} .*$/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "\n\n")
    .replace(/^\s*\|.*\|\s*$/gm, (row) => (/^\s*\|[\s:|-]+\|\s*$/.test(row) ? "" : `\n\n${row.replace(/\|/g, ". ")}\n\n`))
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>]/g, "");
  return body
    .split(/\n\s*\n/)
    .flatMap((block) =>
      block
        .replace(/\s+/g, " ")
        .split(/(?<=[.!?])["”’)]?\s+(?=["“‘(]?[A-Z0-9])/)
        .map((s) => s.trim())
        .filter((s) => /[A-Za-z0-9]/.test(s)),
    );
}

export function wordsOf(sentence) {
  return sentence.split(/\s+/).map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "")).filter(Boolean);
}

export function measure(source, sentenceLimit = BANDS.plain.sentenceLimit) {
  const sentences = sentencesOf(source);
  let words = 0;
  let syl = 0;
  let complex = 0;
  const long = new Map();
  for (const sentence of sentences) {
    for (const word of wordsOf(sentence)) {
      const s = syllables(word);
      words += 1;
      syl += s;
      if (s >= 3) {
        complex += 1;
        const key = word.toLowerCase();
        long.set(key, (long.get(key) ?? 0) + 1);
      }
    }
  }
  const wps = words / Math.max(1, sentences.length);
  const spw = syl / Math.max(1, words);
  return {
    grade: 0.39 * wps + 11.8 * spw - 15.59,
    words,
    sentences: sentences.length,
    wordsPerSentence: wps,
    complexShare: complex / Math.max(1, words),
    longSentences: sentences
      .map((text) => ({ text, words: wordsOf(text).length }))
      .filter((s) => s.words > sentenceLimit)
      .sort((a, b) => b.words - a.words),
    longWords: [...long.entries()].sort((a, b) => b[1] - a[1]),
  };
}
