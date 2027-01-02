/**
 * The pure half of `lab-surfaces.mjs`: scanning one source string for `LabSurface` labels.
 *
 * It lives in its own file because the browser bundle imports it (`cards.ts` in the course
 * validator and `LabPreview.tsx` in the studio). `lab-surfaces.mjs` also reads the module
 * folders with `node:fs`, which Vite must never hand to the browser — keeping the pure
 * scanner here lets the app import only what runs in a browser, and the Node side re-export
 * it so every caller shares one implementation.
 */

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
