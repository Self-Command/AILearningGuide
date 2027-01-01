/**
 * The regexes `check-modules.mjs` reads a module's source with, shared with the course
 * compiler (`src/user-courses/compile/`) so that generated `module.ts` / `card-info.ts` files
 * are read back by the SAME code that validates the hand-written ones.
 *
 * Every pattern here is moved verbatim from `check-modules.mjs`; the module checker's
 * behaviour must stay byte-identical. A `module.ts` must keep the canonical field order these
 * expressions rely on: `steps` immediately before `stepInstructions`, that before
 * `stateVersion`, `objectives` before `glossary`, and `glossary` before `checkpoint`.
 */

export function moduleId(source) {
  return source.match(/\bid:\s*"([^"]+)"/)?.[1];
}

export function moduleSlug(source) {
  return source.match(/\bslug:\s*"([^"]+)"/)?.[1];
}

export function moduleOrder(source) {
  return Number(source.match(/\border:\s*(\d+)/)?.[1]);
}

export function moduleStateVersion(source) {
  return Number(source.match(/\bstateVersion:\s*(\d+)/)?.[1]);
}

/** The raw text between the brackets of the `steps` and `stepInstructions` arrays, or undefined. */
export function stepsSource(source) {
  return source.match(/\bsteps:\s*\[([\s\S]*?)\],\s*stepInstructions:/)?.[1];
}

export function stepInstructionsSource(source) {
  return source.match(/\bstepInstructions:\s*\[([\s\S]*?)\],\s*stateVersion:/)?.[1];
}

/** Every double-quoted string literal in a block, with its escapes still encoded. */
export function quotedStringsOf(value) {
  return value?.match(/"(?:\\.|[^"\\])*"/g) ?? [];
}

/** The number of double-quoted string literals in a block — the checker's `countStrings`. */
export function countStrings(value) {
  return quotedStringsOf(value).length;
}

/** Resolve a quoted literal's escapes the way `JSON.parse` would, with a regex fallback. */
export function unescapeQuoted(value) {
  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return value
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function unquoteList(block) {
  return quotedStringsOf(block).map((item) => unescapeQuoted(item.slice(1, -1)));
}

/**
 * The module's step names and their instructions. Empty arrays when either is not a literal
 * array in the canonical position, so the caller reports it rather than counting a mismatch.
 */
export function stepsAndInstructions(source) {
  const steps = stepsSource(source);
  const instructions = stepInstructionsSource(source);
  if (steps === undefined || instructions === undefined) {
    return { steps: [], instructions: [] };
  }
  return { steps: unquoteList(steps), instructions: unquoteList(instructions) };
}

/** The raw text of the `objectives` array, or undefined. */
export function objectivesSource(source) {
  return source.match(/\bobjectives:\s*\[([\s\S]*?)\],\s*glossary:/)?.[1];
}

/** The raw text of the `glossary` array, or undefined. */
export function glossarySource(source) {
  return source.match(/\bglossary:\s*\[([\s\S]*?)\],\s*checkpoint:/)?.[1];
}

/** The objectives and the glossary terms, in source order. Empty when either block is missing. */
export function objectivesAndGlossary(source) {
  const objectives = objectivesSource(source);
  const glossary = glossarySource(source);
  const glossaryTerms = [
    ...(glossary ?? "").matchAll(/(?:"term"|term):\s*"((?:\\.|[^"\\])*)"/g),
  ].map((match) => match[1]);
  return {
    objectives: objectives === undefined ? [] : unquoteList(objectives),
    glossaryTerms,
  };
}

/**
 * Every card-info entry, as `{ label, index }` where `index` is the offset of the line that
 * opens it. The checker slices each entry's body from its `index` to the next one's.
 */
export function cardInfoDeclarations(source) {
  return [...source.matchAll(/^ {2}"((?:[^"\\]|\\.)*)":\s*\{$/gm)].map((match) => ({
    label: match[1],
    index: match.index,
  }));
}

// The checkpoint parser already lives with the search indexer; both read the same source shape.
export { parseModuleCheckpoints as checkpointBlock } from "./search-documents.mjs";
