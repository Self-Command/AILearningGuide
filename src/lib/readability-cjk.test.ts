import { describe, expect, it } from "vitest";
// @ts-expect-error — untyped ESM script shared with `npm run check:readability`
import { isChinese, measure, readabilityIssues } from "../../scripts/lib/readability-core.mjs";

describe("Chinese readability", () => {
  it("detects a Chinese lesson and an English one", () => {
    expect(isChinese("导数描述函数在某一点的瞬时变化率。")).toBe(true);
    expect(isChinese("The derivative measures instantaneous change.")).toBe(false);
    // A Chinese lesson may quote an English term; it is still Chinese.
    expect(isChinese("我们把 softmax 的输出称为注意力权重。")).toBe(true);
  });

  it("measures Chinese by characters per sentence, never by Flesch-Kincaid", () => {
    const result = measure("导数描述变化率。它是增量之比的极限。", 50);
    expect(result.chinese).toBe(true);
    expect(result.sentences).toBe(2);
    expect(result.charsPerSentence).toBe(8);
    expect(result.grade).toBeUndefined();
  });

  it("passes short Chinese sentences in Simple and flags a long one", () => {
    const short = "导数描述变化率。它是增量之比的极限。极限存在才有导数。".repeat(3);
    expect(readabilityIssues(short, "simple")).toEqual([]);

    const long = "导数是函数在某一点处因变量的增量与自变量的增量之比当自变量的增量趋于零时的极限，它描述了函数在这一点的瞬时变化率而不是平均变化率。";
    const issues = readabilityIssues(long, "simple");
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0].message).toMatch(/长句|每句平均/);
  });

  it("keeps the English band for English lessons and skips Standard", () => {
    // Plain is written at grade 8–10; this sentence is far below it, so the band flags it.
    expect(readabilityIssues("This is a short sentence. It is easy to read.", "plain")[0]?.message).toMatch(/reading grade/);
    expect(readabilityIssues("导数描述变化率。", "standard")).toEqual([]);
  });
});
