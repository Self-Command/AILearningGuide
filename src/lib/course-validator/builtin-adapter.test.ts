import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { modules } from "@app/modules/registry";
// @ts-expect-error — untyped ESM script shared with `npm run check:modules`
import { labSurfaceLabels } from "../../../scripts/lib/lab-surfaces.mjs";
import { effectiveLabSource, toPackage } from "./builtin-adapter";

// The brief wrote `__dirname`; an ESM Vitest file has none, so the folder is derived from the
// module URL instead. Same path, same meaning.
const modulesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../modules");

describe("toPackage", () => {
  it("adapts every built-in module without throwing", () => {
    for (const module of modules) {
      expect(() => toPackage(module, modulesRoot)).not.toThrow();
    }
    expect(readdirSync(modulesRoot).filter((n) => !n.includes("."))).toHaveLength(modules.length);
  });

  it("reads the three lessons and the lab source from disk under the module's slug", () => {
    const pkg = toPackage(modules[0], modulesRoot);
    expect(pkg.source).toBe("builtin");
    expect(pkg.folder).toBe(modules[0].slug);
    for (const mode of ["simple", "plain", "standard"] as const) {
      expect(pkg.content[mode]).toMatch(/^---\n/);
    }
    expect(pkg.labSource).toContain("LabSurface");
    expect(pkg.checkpoint.length).toBeGreaterThanOrEqual(3);
    expect(pkg.cardInfo).toBe(modules[0].cardInfo);
  });

  it("gives a PlannedLab module the placeholder's lab source so the card scan sees its one label", () => {
    const pkg = toPackage(modules[0], modulesRoot);
    const scaffold = { ...pkg, labSource: 'import { PlannedLab } from "@app/module-sdk";\nexport default () => <PlannedLab />;' };
    // The effective lab source must be the placeholder's, whose single surface is "Planned interactive".
    const effective = effectiveLabSource(scaffold.labSource, modulesRoot);
    expect(labSurfaceLabels(effective).labels).toEqual(["Planned interactive"]);
  });

  // A course exported by Stage 6 wraps its lab: `Explore.tsx` only imports `./lab.source.ts?raw` and
  // renders it through the sandbox, so the `LabSurface` labels live in `lab.source.ts`. Both scanners
  // must read that file for the wrapper, exactly as they read `PlannedLab.tsx` for a scaffold.
  describe("a lab.source.ts wrapper", () => {
    const wrapper = 'import labSource from "./lab.source.ts?raw";\nexport default function Explore(props) {\n  return <UserExplore source={labSource} {...props} />;\n}\n';
    let root: string;

    beforeEach(() => {
      root = mkdtempSync(path.join(tmpdir(), "lab-source-scanner-"));
    });
    afterEach(() => {
      rmSync(root, { recursive: true, force: true });
    });

    it("scans lab.source.ts when Explore.tsx only wraps it", () => {
      const wrapperRoot = path.join(root, "modules");
      const modulesDir = path.join(wrapperRoot, "wrapped-lab");
      mkdirSync(modulesDir, { recursive: true });
      writeFileSync(path.join(modulesDir, "Explore.tsx"), wrapper);
      writeFileSync(path.join(modulesDir, "lab.source.ts"), 'export default () => <LabSurface label="Heatmap"><div /></LabSurface>;');
      const effective = effectiveLabSource(wrapper, wrapperRoot, "wrapped-lab");
      expect(labSurfaceLabels(effective).labels).toEqual(["Heatmap"]);
    });

    it("leaves the wrapper's source in place when no slug is given", () => {
      expect(effectiveLabSource(wrapper, path.join(root, "modules"))).toBe(wrapper);
    });

    it("keeps a module's own labels when Explore.tsx renders them directly", () => {
      const own = 'export default () => <LabSurface label="Own card"><div /></LabSurface>;';
      expect(labSurfaceLabels(effectiveLabSource(own, modulesRoot)).labels).toEqual(["Own card"]);
    });
  });
});
