// Usage: npm run export:course -- --json <course.json> --order <n> --group <groupId> [--out <dir>] [--write] [--force] [--zip <path>]
//
// Compiles an installed user course (Stage 5C) into the nine files a built-in module is made of,
// in the exact shapes `check-modules.mjs` and `registry.ts` accept. The default is a dry run that
// lists what would be written; `--write` materialises the folder and `--zip` packs the same files.
// The course comes from a `course.json` (the entry a Stage 5C export zip carries) or, on a
// developer machine, from the desktop data directory via `DISCOVER_AI_DATA_DIR`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compileCourse } from "./lib/compile-course.mjs";
import { exportZip, nextSteps, MODULE_FILES } from "./lib/export-course.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The seven built-in group ids, read from `groups.ts` the same way the search indexer does. */
function builtInGroupIds() {
  const source = readFileSync(path.join(root, "src", "modules", "groups.ts"), "utf8");
  const block = source.match(/export const moduleGroups[^=]*=\s*\[([\s\S]*)\];/)?.[1] ?? "";
  return [...block.matchAll(/\{\s*id:\s*"([^"]+)"/g)].map((match) => match[1]);
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith("--")) {
      args[key] = next;
      index += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function fail(message) {
  console.error(`export-course: ${message}`);
  process.exit(1);
}

function readCourse(args) {
  if (args.json) {
    const text = readFileSync(args.json, "utf8");
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || !parsed.package) {
      fail(`${args.json} is not a course.json: expected a { package, installedAt, provenance } record.`);
    }
    return parsed;
  }
  if (args.course) {
    const dataDir = process.env.DISCOVER_AI_DATA_DIR;
    if (!dataDir) {
      fail("--course needs DISCOVER_AI_DATA_DIR pointing at the desktop app's data directory (or pass --json).");
    }
    const file = path.join(dataDir, "courses", args.course, "course.json");
    if (!existsSync(file)) fail(`No course "${args.course}" under ${dataDir}.`);
    return JSON.parse(readFileSync(file, "utf8"));
  }
  fail("Pass --json <course.json> or --course <id>.");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const record = readCourse(args);
  const pkg = record.package;
  const order = Number(args.order);
  if (!Number.isInteger(order) || order < 1) {
    fail("--order is required: a unique positive integer (check-modules.mjs rejects anything else).");
  }
  const groupIds = builtInGroupIds().filter((id) => id !== "mine");
  if (!args.group || !groupIds.includes(args.group)) {
    fail(`--group must be one of the seven built-in groups: ${groupIds.join(", ")}.`);
  }
  const opts = {
    id: `module-${order}-${pkg.slug}`,
    order,
    group: args.group,
    icon: args.icon,
    accent: args.accent,
  };
  const files = compileCourse(pkg, opts);
  const readme = nextSteps(pkg, opts);
  const outRoot = path.resolve(args.out ?? "src/modules");
  const target = path.join(outRoot, pkg.slug);

  if (args.zip) {
    writeFileSync(path.resolve(args.zip), await exportZip(files, readme));
    console.log(`Wrote ${path.resolve(args.zip)} (${MODULE_FILES.length} files + NEXT_STEPS.md).`);
    return;
  }

  if (!args.write) {
    console.log(`Dry run — would write ${target} as ${opts.id} (order ${order}, group ${opts.group}):`);
    for (const name of MODULE_FILES) {
      const firstLine = files[name].split("\n")[0] ?? "";
      console.log(`  ${name.padEnd(22)} ${firstLine.slice(0, 70)}`);
    }
    console.log("  NEXT_STEPS.md          # Next steps for the exported course");
    console.log("Pass --write to write it, or --zip <path> to pack it.");
    return;
  }

  if (existsSync(target) && !args.force) {
    fail(`${target} already exists. Pass --force to overwrite it.`);
  }
  for (const name of MODULE_FILES) {
    const file = path.join(target, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, files[name]);
  }
  writeFileSync(path.join(target, "NEXT_STEPS.md"), readme);
  console.log(`Wrote ${target} (${MODULE_FILES.length} files + NEXT_STEPS.md) as ${opts.id}.`);
  console.log("Run `npm run check` before committing.");
}

await main();
