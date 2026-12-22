import { describe, expect, it } from "vitest";
import { formatClock, parseClock, parseGame, parseTimeControl, phaseOf } from "../src/server/pgn.js";
import { openingName } from "../src/server/chesscom.js";
import { apiGame } from "./helpers.js";

describe("clocks", () => {
  it("parses and formats", () => {
    expect(parseClock("[%clk 1:02:03.4]")).toBeCloseTo(3723.4);
    expect(parseClock("nice move")).toBeNull();
    expect(formatClock(597.6)).toBe("0:09:57.6");
    expect(formatClock(3600)).toBe("1:00:00");
    expect(formatClock(59.96)).toBe("0:01:00");
  });

  it("parses time controls", () => {
    expect(parseTimeControl("600")).toEqual({ base: 600, increment: 0 });
    expect(parseTimeControl("180+2")).toEqual({ base: 180, increment: 2 });
    expect(parseTimeControl("1/86400")).toBeNull();
  });
});

describe("parseGame", () => {
  it("computes the time spent per move", () => {
    const { moves } = parseGame(apiGame().pgn, "600");
    expect(moves.map((move) => move.spent)).toEqual([2, 4.5, 8]);
    expect(moves.map((move) => move.uci)).toEqual(["e2e4", "e7e5", "g1f3"]);
  });

  it("adds the increment back", () => {
    const { moves } = parseGame(apiGame().pgn, "600+5");
    expect(moves[0]?.spent).toBe(7);
  });

  it("leaves time empty for daily games and missing clocks", () => {
    expect(parseGame(apiGame().pgn, "1/86400").moves[0]?.spent).toBeNull();
    expect(parseGame(apiGame({ moves: "1. e4 e5" }).pgn, "600").moves[0]?.clock).toBeNull();
  });

  it("starts from a custom position", () => {
    const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    const parsed = parseGame(`[SetUp "1"]\n[FEN "${fen}"]\n\n1. e4 *`, "600");
    expect(parsed.startFen).toBe(fen);
    expect(parsed.moves[0]?.phase).toBe("endgame");
  });
});

it("splits phases", () => {
  const start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  expect(phaseOf(start, 20)).toBe("opening");
  expect(phaseOf(start, 21)).toBe("middlegame");
});

it("cleans opening names", () => {
  const url = "https://www.chess.com/openings/";
  expect(openingName(`${url}London-System-3...c6-4.e3-Bf5`)).toBe("London System");
  expect(openingName(`${url}Undefined`)).toBeNull();
  expect(openingName(`${url}Bad<script>"{ignore}`)).toBe("Badscriptignore");
  expect(openingName(undefined)).toBeNull();
});
