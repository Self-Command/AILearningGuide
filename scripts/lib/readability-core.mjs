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

/**
 * Chinese has no spaces to split words on and no vowels to count syllables from, so the
 * Flesch-Kincaid grade is meaningless for it (a correct Chinese paragraph measures about −2).
 * For a Chinese lesson the difficulty is the sentence length in characters: the bands below
 * mirror the English ones (Simple: short sentences, none very long; Plain: a little longer).
 */
export const CJK_BANDS = {
  simple: { charsPerSentenceMax: 35, sentenceLimit: 45, sentenceMax: 55 },
  plain: { charsPerSentenceMax: 50, sentenceLimit: 65, sentenceMax: 80 },
};

const CJK = /[\u3400-\u9fff]/;
const CJK_SENTENCE_END = /[。！？；]/;

/** True when the text is written in Chinese (a CJK letter in most of its characters). */
export function isChinese(source) {
  const letters = source.replace(/[\s\p{P}\p{S}\d]/gu, "");
  const cjk = letters.replace(/[^\u3400-\u9fff]/g, "");
  return letters.length > 0 && cjk.length / letters.length > 0.3;
}

/** Chinese sentences: split on 。！？； and newlines; each list item and heading is its own sentence. */
export function chineseSentencesOf(source) {
  const body = source
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^#{1,6} .*$/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>]/g, "");
  return body
    .split(/\n\s*\n/)
    .flatMap((block) => block.replace(/\s+/g, " ").split(/(?<=[。！？；])/))
    .map((s) => s.trim())
    .filter((s) => CJK.test(s));
}

/** The Chinese counterpart of `measure`: sentence lengths in characters (CJK letters only). */
export function measureChinese(source) {
  const sentences = chineseSentencesOf(source).map((text) => ({
    text,
    chars: text.replace(/[^\u3400-\u9fff]/g, "").length,
  }));
  const chars = sentences.reduce((sum, s) => sum + s.chars, 0);
  return {
    chinese: true,
    chars,
    sentences: sentences.length,
    charsPerSentence: chars / Math.max(1, sentences.length),
    longSentences: sentences.filter((s) => s.chars > 0).sort((a, b) => b.chars - a.chars),
  };
}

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
  if (isChinese(source)) {
    const result = measureChinese(source);
    result.longSentences = result.longSentences.filter((s) => s.chars > sentenceLimit);
    return result;
  }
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

/**
 * The readability issues of one lesson text for one measured mode, in either language: the
 * English Flesch-Kincaid band, or the Chinese characters-per-sentence band. Standard and an
 * unknown mode have no band and yield no issues. Each issue is `{ message }`; the caller adds
 * the code and path.
 */
export function readabilityIssues(source, mode) {
  const band = BANDS[mode];
  if (!band) return [];
  if (isChinese(source)) {
    const cjk = CJK_BANDS[mode];
    const result = measureChinese(source);
    const issues = [];
    if (result.charsPerSentence > cjk.charsPerSentenceMax) {
      issues.push({ message: `每句平均 ${result.charsPerSentence.toFixed(0)} 个字，超过本模式的上限 ${cjk.charsPerSentenceMax} 字` });
    }
    for (const sentence of result.longSentences) {
      if (sentence.chars > cjk.sentenceMax) issues.push({ message: `${sentence.chars} 字的长句：${sentence.text}` });
    }
    return issues;
  }
  const result = measure(source, band.sentenceLimit);
  const issues = [];
  if (result.grade < band.gradeMin || result.grade > band.gradeMax) {
    issues.push({ message: `reading grade ${result.grade.toFixed(1)} is outside ${band.gradeMin}–${band.gradeMax}` });
  }
  if (band.wpsMin !== undefined && (result.wordsPerSentence < band.wpsMin || result.wordsPerSentence > band.wpsMax)) {
    issues.push({ message: `${result.wordsPerSentence.toFixed(1)} words per sentence is outside ${band.wpsMin}–${band.wpsMax}` });
  }
  for (const sentence of result.longSentences) {
    if (sentence.words > band.sentenceMax) issues.push({ message: `${sentence.words}-word sentence: ${sentence.text}` });
  }
  return issues;
}
