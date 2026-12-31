import { describe, expect, it } from "vitest";
import { cardIssues } from "./cards";
import { makePackage } from "./test-helpers";

const HEATMAP_SOURCE = `import { LabSurface } from "@app/module-sdk"; export default () => <LabSurface label="Heatmap"><div/></LabSurface>;`;

describe("cardIssues", () => {
  it("pairs every LabSurface label with a card-info entry", () => {
    const pkg = makePackage();
    pkg.labSource = HEATMAP_SOURCE;
    pkg.cardInfo = {};
    expect(cardIssues(pkg).map((i) => [i.code, i.message])).toContainEqual(["cards/missing", 'no explanation for the "Heatmap" card']);
    pkg.cardInfo = { Orphan: { title: "t", summary: "s", whatYouSee: ["a", "b"], howItWorks: ["a", "b"], limits: ["In this lab: x", "In general: y"] } };
    expect(cardIssues(pkg).map((i) => i.code)).toContain("cards/orphan");
  });

  it("requires both limits prefixes", () => {
    const pkg = makePackage();
    pkg.labSource = `<LabSurface label="Heatmap">`;
    pkg.cardInfo = { Heatmap: { title: "t", summary: "s", whatYouSee: ["a", "b"], howItWorks: ["a", "b"], limits: ["In this lab: only this one"] } };
    expect(cardIssues(pkg).map((i) => i.code)).toContain("cards/limits");
  });

  it("accepts a complete explanation", () => {
    const pkg = makePackage();
    pkg.labSource = HEATMAP_SOURCE;
    pkg.cardInfo = {
      Heatmap: {
        title: "Heat map",
        summary: "A summary long enough to clear the eighty-character floor the card-info test enforces on every built-in card.",
        whatYouSee: ["One axis", "Another axis"],
        howItWorks: ["It sums", "It normalises"],
        limits: ["In this lab: the values are fixed", "In general: real matrices are sparse"],
      },
    };
    expect(cardIssues(pkg)).toEqual([]);
  });

  it("requires the fields and two bullets each", () => {
    const pkg = makePackage();
    pkg.labSource = HEATMAP_SOURCE;
    pkg.cardInfo = {
      Heatmap: { title: "", summary: "s", whatYouSee: ["only one"], howItWorks: ["a", "b"], limits: ["In this lab: x", "In general: y"] },
    };
    const codes = cardIssues(pkg).map((i) => i.code);
    expect(codes).toContain("cards/fields");
    expect(codes).not.toContain("cards/limits");
  });

  it("flags a dynamic label", () => {
    const pkg = makePackage();
    pkg.labSource = `<LabSurface label={variable}>`;
    expect(cardIssues(pkg).map((i) => i.code)).toContain("cards/fields");
  });

  it("rejects unresolved placeholders in any bullet list", () => {
    const pkg = makePackage();
    pkg.labSource = HEATMAP_SOURCE;
    pkg.cardInfo = {
      Heatmap: { title: "t", summary: "s", whatYouSee: ["a", "TODO write this"], howItWorks: ["a", "b"], limits: ["In this lab: x", "In general: y"] },
    };
    const placeholder = cardIssues(pkg).find((i) => /TODO/.test(i.message));
    expect(placeholder?.code).toBe("cards/fields");
  });
});
