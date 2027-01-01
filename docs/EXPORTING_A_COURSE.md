# Exporting a course as source

A course built in the studio and installed under "My courses" can become a **built-in** module —
one of the labs that ship with the app — by exporting it as source. The export writes the nine
files a module is made of, in the exact shapes `check-modules.mjs` and `registry.ts` accept, so the
result goes through the same `npm run check` as a hand-written lab. Nothing about the export
relaxes those checks.

## From Settings (any platform)

1. Open **Settings → My courses** and press **Export as source** on the course's row.
2. Enter an **order** — a unique positive integer across every module in `src/modules/` — and pick
   the **group** the course belongs to (one of the seven built-in groups; "My courses" is not a
   destination).
3. Press **Download**. You get a zip with the nine files and a `NEXT_STEPS.md`.
4. Unpack it into `src/modules/<slug>/` and follow `NEXT_STEPS.md`.

## From the command line

```sh
# Dry run (default): lists what would be written and the id/order/group it would carry.
npm run export:course -- --json course.json --order 77 --group foundations

# Write the folder. Refuses to overwrite an existing module unless --force is given.
npm run export:course -- --json course.json --order 77 --group foundations --write --out src/modules

# Or pack the same files instead of writing them.
npm run export:course -- --json course.json --order 77 --group foundations --zip export.zip
```

`--json` takes a `course.json` — the file inside a Stage 5C export zip. On a developer machine the
course can also be read straight from the desktop app's data directory:

```sh
DISCOVER_AI_DATA_DIR="$HOME/Library/Application Support/com.theaiguide.desktop" \
  npm run export:course -- --course user-my-lab --order 77 --group foundations
```

`--order` is required. The exported `id` is derived from it (`module-<order>-<slug>`), and
`check-modules.mjs` rejects a module whose order is missing or duplicated.

## What the export produces

| File | What it is |
| --- | --- |
| `module.ts` | The module definition, in the canonical field order the checker's regexes read |
| `content/simple.mdx`, `plain.mdx`, `standard.mdx` | The three reading modes, frontmatter rebuilt to match the glossary |
| `card-info.ts` | The per-card explanations, one entry per `LabSurface` label |
| `scenes.ts` | Empty — user courses carry no lab scenes |
| `Explore.tsx` | A thin wrapper that renders the lab through the sandbox |
| `lab.source.ts` | The lab's TSX, imported by `Explore.tsx` as a string (`?raw`) |
| `assets.json` | `{"assets": []}` |
| `NEXT_STEPS.md` | The checklist below |

The lab is never executed at build time: `Explore.tsx` keeps the authored TSX as a string and
compiles it in the browser, inside the same sandbox every installed course uses.

## Then

1. Run `npm run check`. Fix anything it reports in the exported files by hand.
2. Read the lesson in all three modes and play the lab in the sandbox.
3. Commit the folder.

**Progress does not migrate.** A learner's progress, bookmarks and reading positions for the user
course stay on its `user-<slug>` id; the exported built-in course starts fresh. If the course is
later removed from "My courses", that progress goes with it.
