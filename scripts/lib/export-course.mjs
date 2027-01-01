// The pieces of "export a course as source" that the Node CLI and the Settings button share:
// the compiled-file list, the human checklist written beside the files, and the zip builder.
// `compileCourse` itself lives in `compile-course.mjs` (Stage 6 Task 2).
import JSZip from "jszip";

/** The nine files a built-in module is made of, in the order a dry run lists them. */
export const MODULE_FILES = Object.freeze([
  "module.ts",
  "Explore.tsx",
  "card-info.ts",
  "scenes.ts",
  "assets.json",
  "lab.source.ts",
  "content/simple.mdx",
  "content/plain.mdx",
  "content/standard.mdx",
]);

/**
 * The checklist written beside the exported files. It names the assigned id/order/group and
 * spells out that a learner's progress on the user course does not move to the built-in one.
 */
export function nextSteps(pkg, opts) {
  return `# Next steps for "${pkg.title}"

This folder was exported from a course built in the studio. It is a built-in module now, so it has
to pass the same checks as every other module.

- \`id\`: \`${opts.id}\`
- \`order\`: ${opts.order} (must stay unique across \`src/modules/\`)
- \`group\`: \`${opts.group}\`
- \`slug\`: \`${pkg.slug}\` (the folder name; keep it)

1. Run \`npm run check\`. It runs the module checks, the readability bands, the search index, the
   licence list and the unit tests. Nothing in this export relaxes them.
2. Review the lesson in all three reading modes and the lab in the sandbox before committing.
3. Run \`npm run index:search\` if the check reports a stale search index.

**Progress does not migrate**: a learner's progress, bookmarks and reading positions for the user
course (\`user-${pkg.slug}\`) stay on that id; the exported course starts fresh.
`;
}

/**
 * Packs the compiled files plus the checklist. `createFolders: false` keeps jszip from adding a
 * bare `content/` directory entry, and a fixed entry date keeps two exports of the same course
 * byte-comparable (jszip otherwise stamps "now").
 */
export async function exportZip(files, readme, type = "nodebuffer") {
  const zip = new JSZip();
  const fixed = new Date("2027-01-01T00:00:00Z");
  for (const [name, content] of [...Object.entries(files), ["NEXT_STEPS.md", readme]]) {
    zip.file(name, content, { date: fixed, createFolders: false });
  }
  return zip.generateAsync({ type, compression: "DEFLATE", createFolders: false });
}
