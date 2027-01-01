/**
 * String helpers for the course compiler (`compile-course.mjs`).
 *
 * `check-modules.mjs` reads a module's source with regexes, not a parser, so the compiler must
 * emit exactly the literal shapes those regexes accept: double-quoted strings, arrays laid out
 * one item per line, and a trailing comma on every item (the `countStrings` helper counts the
 * quoted literals, so a trailing comma never reads as an extra step).
 */

/** A TypeScript string literal. `JSON.stringify` gives the double quotes and the escapes. */
export function tsString(value) {
  return JSON.stringify(value);
}

/**
 * A TypeScript array of string literals, one per line, every item followed by a comma, and the
 * closing bracket two indent levels in from the items.
 */
export function tsArray(items, indent = 4) {
  const pad = " ".repeat(indent);
  const closing = " ".repeat(Math.max(0, indent - 2));
  if (items.length === 0) return "[]";
  return `[\n${items.map((item) => `${pad}${tsString(item)},`).join("\n")}\n${closing}]`;
}

/** A value serialised onto a single line, for the one-line `objectives:` / `terms:` frontmatter. */
export function jsonLine(value) {
  return JSON.stringify(value);
}
