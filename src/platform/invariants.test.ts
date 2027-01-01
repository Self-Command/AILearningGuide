// The adapter boundary, enforced by grep: the Tauri global is read in exactly one module, and
// the Tauri `invoke` bridge is imported only under src/platform/ — except for files that still
// carry stage-3 debt (chat transport / provider config). Those are allow-listed here and MUST
// keep an in-source `// stage 3` marker so the debt stays visible rather than silently exempt.
// ESM: no __dirname; resolve from import.meta.url as the stage-1 adapter test does.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const globalAllowed = new Set([path.join(src, "platform", "detect.ts"), path.join(src, "vite-env.d.ts")]);
// Stage-3 debt: provider config (get_provider_config / test_provider_connection) still calls invoke
// directly until the provider-config store covers those two reads. ModuleWorkspace was removed from
// this list when its GuidePanel was retired (stage 3, Task 10).
const invokeAllowed = new Set([
  path.join(src, "components", "CloudProviderSettings.tsx"),
]);
const TAURI_CORE_IMPORT = /from\s+["']@tauri-apps\/api\/core["']/;

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return tsFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("platform boundary", () => {
  it("only detect.ts reads the Tauri global", () => {
    const offenders = tsFiles(src).filter((file) => !globalAllowed.has(file) && readFileSync(file, "utf8").includes("__TAURI_INTERNALS__"));
    expect(offenders).toEqual([]);
  });

  it("invoke is imported only under src/platform, or in a file marked as stage-3 debt", () => {
    const offenders = tsFiles(src).filter((file) => {
      if (file.startsWith(path.join(src, "platform"))) return false;
      if (invokeAllowed.has(file)) return !/stage 3/.test(readFileSync(file, "utf8"));
      return TAURI_CORE_IMPORT.test(readFileSync(file, "utf8"));
    });
    expect(offenders).toEqual([]);
  });

  it("every allow-listed stage-3 file really imports invoke (the list has no stale entries)", () => {
    const stale = [...invokeAllowed].filter((file) => !TAURI_CORE_IMPORT.test(readFileSync(file, "utf8")));
    expect(stale).toEqual([]);
  });
});
