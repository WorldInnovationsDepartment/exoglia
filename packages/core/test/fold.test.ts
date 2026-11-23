import { describe, expect, test } from "bun:test";
import { canonicalEntityName, fold, hasLetterOrDigit, levenshtein, meetsCloseThreshold, similarity, similarityRatio } from "../src/fold.ts";

describe("fold", () => {
  test("lower-cases Latin and Cyrillic", () => {
    expect(fold("Bench PRESS")).toBe("bench press");
    expect(fold("Бокс")).toBe("бокс");
    expect(fold("ЖИМ ГАНТЕЛЕЙ")).toBe("жим гантелей");
  });

  test("strips diacritics from Latin letters", () => {
    expect(fold("Café")).toBe("cafe");
    expect(fold("crème brûlée")).toBe("creme brulee");
    expect(fold("Ångström")).toBe("angstrom");
    expect(fold("café")).toBe("cafe"); // decomposed input
  });

  test("keeps Cyrillic letters with marks (й, ї, ё)", () => {
    expect(fold("Бій")).toBe("бій");
    expect(fold("Бій")).not.toBe(fold("біи"));
    expect(fold("Їжа")).toBe("їжа");
    expect(fold("Ёлка")).toBe("ёлка");
    expect(fold("й")).not.toBe("и");
    // decomposed Cyrillic is recomposed, not stripped
    expect(fold("й")).toBe("й");
  });

  test("normalises typographic apostrophes", () => {
    for (const a of ["’", "‘", "ʼ", "`", "´", "'"]) expect(fold(`м${a}ясо`)).toBe("м'ясо");
    expect(fold("farmer’s walk")).toBe("farmer's walk");
  });

  test("normalises dashes", () => {
    for (const d of ["‐", "‑", "–", "—", "−", "-"]) expect(fold(`pull${d}ups`)).toBe("pull-ups");
  });

  test("collapses and trims whitespace", () => {
    expect(fold("  bench \t\n press  ")).toBe("bench press");
    expect(fold("bench press")).toBe("bench press");
    expect(fold("bench​press")).toBe("benchpress");
    expect(fold("   ")).toBe("");
  });

  test("applies NFC", () => {
    expect(fold("é")).toBe(fold("é"));
  });
});

describe("canonicalEntityName", () => {
  test("NFC, lower case, single spaces, trimmed, accents kept", () => {
    expect(canonicalEntityName("  Dumbbell   Bench Press ")).toBe("dumbbell bench press");
    expect(canonicalEntityName("Тяга  блока вертикальна")).toBe("тяга блока вертикальна");
    expect(canonicalEntityName("Crème")).toBe("crème");
  });
});

describe("similarity", () => {
  test("levenshtein counts code points", () => {
    expect(levenshtein("bech press", "bench press")).toBe(1);
    expect(levenshtein("", "abc")).toBe(3);
    expect(levenshtein("жим", "жом")).toBe(1);
    expect(levenshtein("a😀b", "ab")).toBe(1);
  });

  test("score is max of edit similarity and token Jaccard", () => {
    expect(similarity("bech press", "bench press")).toBeCloseTo(1 - 1 / 11, 10);
    // "bench" vs "bench press": edit 1 - 6/11 ≈ 0.4545, Jaccard 1/2 → 0.5
    expect(similarity("bench", "bench press")).toBe(0.5);
    // token reorder: Jaccard 1
    expect(similarity("press bench", "bench press")).toBe(1);
  });

  test("threshold boundary: 0.8 exactly is close, 0.75 is not", () => {
    const at = similarityRatio("squat", "squad"); // 1 - 1/5
    expect(at.num / at.den).toBe(0.8);
    expect(meetsCloseThreshold(at)).toBe(true);
    const below = similarityRatio("dips", "dip"); // 1 - 1/4
    expect(below.num / below.den).toBe(0.75);
    expect(meetsCloseThreshold(below)).toBe(false);
    // 8/10 is also exactly at the threshold (no float drift)
    expect(meetsCloseThreshold(similarityRatio("abcdefghij", "abcdefghxy"))).toBe(true);
  });
});

describe("hasLetterOrDigit", () => {
  test("letters or digits of any script count; punctuation and spaces do not", () => {
    for (const s of ["a", "Бокс", "5x5", "١", "ї"]) expect(hasLetterOrDigit(s)).toBe(true);
    for (const s of ["!!!", "", "  ", "-–—", "...", "🏋️"]) expect(hasLetterOrDigit(s)).toBe(false);
  });
});
