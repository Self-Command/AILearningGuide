import { describe, expect, it } from "vitest";
// @ts-expect-error — untyped ESM script
import { BANDS, measure } from "../../../scripts/lib/readability-core.mjs";
import { makePackage } from "./test-helpers";

describe("makePackage", () => {
  it("produces lessons inside every mode's readability band", () => {
    const pkg = makePackage();
    for (const mode of ["simple", "plain"] as const) {
      const band = BANDS[mode];
      const result = measure(pkg.content[mode], band.sentenceLimit);
      expect(result.grade, `${mode} grade`).toBeGreaterThanOrEqual(band.gradeMin);
      expect(result.grade, `${mode} grade`).toBeLessThanOrEqual(band.gradeMax);
      expect(result.longSentences.filter((s: { words: number }) => s.words > band.sentenceMax), `${mode} long sentences`).toEqual([]);
      if (band.wpsMin) {
        expect(result.wordsPerSentence, `${mode} words per sentence`).toBeGreaterThanOrEqual(band.wpsMin);
        expect(result.wordsPerSentence, `${mode} words per sentence`).toBeLessThanOrEqual(band.wpsMax);
      }
    }
  });
});
