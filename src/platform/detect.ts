/**
 * The one place in `src/` that may read the Tauri runtime global.
 *
 * Every other module learns which platform it is on through this function or through
 * the adapters in `src/platform/`; `invariants.test.ts` enforces that boundary with a
 * source scan. The result is read once and cached: the runtime cannot appear or
 * disappear while the window is open.
 */

let cached: boolean | undefined;

/** True inside the Tauri desktop shell, false in a plain browser (and under jsdom). */
export function isDesktop(): boolean {
  if (cached === undefined) {
    cached = typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
  }
  return cached;
}
