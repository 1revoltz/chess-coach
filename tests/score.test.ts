import { describe, expect, it } from "vitest";
import { centipawnLoss, evalTag, formatScore, judge, type Score, winningChances } from "../src/shared/score.js";

const cp = (value: number): Score => ({ type: "cp", cp: value });
const mate = (winner: "w" | "b", moves = 3): Score => ({ type: "mate", winner, moves });

describe("winning chances", () => {
  it("matches the Lichess curve", () => {
    expect(winningChances(cp(0), "w")).toBe(0);
    // Lichess: win% = 50 + 50 * chances, so +100 is about 59.1%.
    expect(50 + 50 * winningChances(cp(100), "w")).toBeCloseTo(59.1, 1);
    expect(winningChances(cp(300), "b")).toBeCloseTo(-winningChances(cp(300), "w"));
  });

  it("caps at ten pawns and treats mate as the cap", () => {
    expect(winningChances(cp(5000), "w")).toBe(winningChances(cp(1000), "w"));
    expect(winningChances(mate("w"), "w")).toBe(winningChances(cp(1000), "w"));
  });
});

describe("judge", () => {
  it("uses the 0.1 / 0.2 / 0.3 thresholds", () => {
    // From equality the thresholds are crossed near 55, 111 and 169 centipawns.
    expect(judge(cp(0), cp(-54), "w")).toBeNull();
    expect(judge(cp(0), cp(-55), "w")).toBe("inaccuracy");
    expect(judge(cp(0), cp(-110), "w")).toBe("inaccuracy");
    expect(judge(cp(0), cp(-111), "w")).toBe("mistake");
    expect(judge(cp(0), cp(-168), "w")).toBe("mistake");
    expect(judge(cp(0), cp(-169), "w")).toBe("blunder");
  });

  it("works from Black's side and ignores gains", () => {
    expect(judge(cp(0), cp(200), "b")).toBe("blunder");
    expect(judge(cp(0), cp(200), "w")).toBeNull();
  });

  it("forgives the same loss in a decided position", () => {
    expect(judge(cp(900), cp(700), "w")).toBeNull();
  });

  it("grades walking into mate by how bad the position already was", () => {
    expect(judge(cp(0), mate("b"), "w")).toBe("blunder");
    expect(judge(cp(-800), mate("b"), "w")).toBe("mistake");
    expect(judge(cp(-1200), mate("b"), "w")).toBe("inaccuracy");
    expect(judge(cp(800), mate("w"), "b")).toBe("mistake");
  });

  it("grades a lost mate by what is left", () => {
    expect(judge(mate("w"), cp(100), "w")).toBe("blunder");
    expect(judge(mate("w"), cp(800), "w")).toBe("mistake");
    expect(judge(mate("w"), cp(1200), "w")).toBe("inaccuracy");
    expect(judge(mate("w"), mate("b"), "w")).toBe("blunder");
  });

  it("does not judge a slower mate or a lost position that stays lost", () => {
    expect(judge(mate("w", 2), mate("w", 6), "w")).toBeNull();
    expect(judge(mate("b", 5), mate("b", 1), "w")).toBeNull();
    expect(judge(cp(500), mate("w", 0), "w")).toBeNull();
  });
});

describe("centipawn loss and formatting", () => {
  it("is never negative and is capped", () => {
    expect(centipawnLoss(cp(0), cp(50), "w")).toBe(0);
    expect(centipawnLoss(mate("w"), mate("b"), "w")).toBe(2000);
    expect(centipawnLoss(cp(20), cp(120), "b")).toBe(100);
  });

  it("formats from White's point of view", () => {
    expect(formatScore(cp(135))).toBe("+1.35");
    expect(formatScore(mate("b", 2))).toBe("-M2");
    expect(evalTag(cp(-20))).toBe("-0.20");
    expect(evalTag(mate("b", 3))).toBe("#-3");
    expect(evalTag(mate("w", 0))).toBeNull();
  });
});
