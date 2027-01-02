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
//
// The measure itself lives in ./lib/readability-core.mjs (imported by the browser bundle);
// this file is the command-line report and the --check gate over every module.
export { BANDS, measure, sentencesOf, syllables, wordsOf } from "./lib/readability-core.mjs";

import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { BANDS, measure } from "./lib/readability-core.mjs";

/**
 * Each measured mode's band (CONTENT_STYLE_GUIDE.md). Plain is written at a grade 8 to 10 reading
 * level; Simple is written so an 8th grader can follow, in sentences of 12 to 16 words on average
 * and all under 20 (19 at most). A sentence longer than `sentenceLimit` is listed in the detail report; one
 * longer than `sentenceMax` fails --check, as does an average outside `wpsMin` to `wpsMax` (Simple
 * only: below it the lesson reads as chopped-up fragments). Standard is not measured.
 */
function target({ gradeMin, gradeMax }) {
  return gradeMin > 0 ? `${gradeMin}–${gradeMax}` : `≤ ${gradeMax}`;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modulesRoot = path.join(root, "src", "modules");

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const modeIndex = args.indexOf("--mode");
  const onlyMode = modeIndex >= 0 ? args[modeIndex + 1] : null;
  if (onlyMode !== null && !(onlyMode in BANDS)) {
    console.error(`--mode must be one of: ${Object.keys(BANDS).join(", ")}`);
    process.exit(2);
  }
  const picked = args.filter((a, index) => !a.startsWith("--") && index !== modeIndex + 1);
  const folders = picked.length
    ? picked
    : (await readdir(modulesRoot, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);

  let failed = false;
  for (const [mode, band] of Object.entries(BANDS)) {
    if (onlyMode && mode !== onlyMode) continue;
    const rows = [];
    for (const folder of folders) {
      let source;
      try {
        source = await readFile(path.join(modulesRoot, folder, "content", `${mode}.mdx`), "utf8");
      } catch {
        continue;
      }
      rows.push({ folder, ...measure(source, band.sentenceLimit) });
    }
    rows.sort((a, b) => b.grade - a.grade);

    if (picked.length) {
      for (const r of rows) {
        console.log(`\n${r.folder}/${mode}.mdx: grade ${r.grade.toFixed(1)} (target ${target(band)}), ${r.words} words, ${r.sentences} sentences, ${r.wordsPerSentence.toFixed(1)} words/sentence, ${(r.complexShare * 100).toFixed(1)}% words of 3+ syllables`);
        console.log(`  sentences over ${band.sentenceLimit} words: ${r.longSentences.length}`);
        for (const s of r.longSentences.slice(0, 15)) console.log(`   [${s.words}] ${s.text}`);
        console.log(`  most-used 3+ syllable words: ${r.longWords.slice(0, 40).map(([w, n]) => `${w}×${n}`).join(", ")}`);
      }
    } else if (rows.length) {
      const wpsNote = band.wpsMin ? `, ${band.wpsMin}–${band.wpsMax} words per sentence` : "";
      console.log(`${mode} (target grade ${target(band)}${wpsNote}, no sentence over ${band.sentenceMax} words)`);
      for (const r of rows) {
        console.log(`${r.grade.toFixed(1).padStart(5)}  ${r.wordsPerSentence.toFixed(1).padStart(5)} w/s  ${String(r.longSentences.length).padStart(3)} long  ${String(r.words).padStart(5)} words  ${r.folder}`);
      }
      const mean = rows.reduce((a, r) => a + r.grade, 0) / rows.length;
      console.log(`mean grade ${mean.toFixed(2)} across ${rows.length} ${mode} lessons\n`);
    }

    if (check) {
      for (const r of rows) {
        if (r.grade < band.gradeMin || r.grade > band.gradeMax) {
          failed = true;
          console.error(`${r.folder}/${mode}.mdx: reading grade ${r.grade.toFixed(1)} is outside ${target(band)}`);
        }
        if (band.wpsMin && (r.wordsPerSentence < band.wpsMin || r.wordsPerSentence > band.wpsMax)) {
          failed = true;
          console.error(`${r.folder}/${mode}.mdx: ${r.wordsPerSentence.toFixed(1)} words per sentence is outside ${band.wpsMin}–${band.wpsMax}`);
        }
        for (const s of r.longSentences.filter((s) => s.words > band.sentenceMax)) {
          failed = true;
          console.error(`${r.folder}/${mode}.mdx: ${s.words}-word sentence: ${s.text}`);
        }
      }
    }
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
