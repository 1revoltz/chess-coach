import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { judgeMoves, summarize } from "../src/server/analyzer.js";
import { toStoredGame } from "../src/server/chesscom.js";
import { annotatedPgn } from "../src/server/export.js";
import { parseGame } from "../src/server/pgn.js";
import type { Analysis, PositionEval } from "../src/shared/types.js";
import { apiGame } from "./helpers.js";

const game = toStoredGame(
  apiGame({
    white: "Me_Player",
    black: "we}ird",
    result: "0-1",
    moves: "1. f3 {[%clk 0:09:58]} 1... e5 {[%clk 0:09:55.5]} 2. g4 {[%clk 0:09:57]} 2... Qh4# {[%clk 0:09:50]}",
  }),
  "me_player",
);
if (!game) throw new Error("fixture did not parse");
const parsed = parseGame(game.pgn, game.timeControl);
const evals: PositionEval[] = [
  { score: { type: "cp", cp: 30 }, bestUci: "e2e4", line: ["e4", "e5", "Nf3"] },
  { score: { type: "cp", cp: -70 }, bestUci: "e7e5", line: ["e5"] },
  { score: { type: "cp", cp: -80 }, bestUci: "g1h3", line: ["Nh3", "d5"] },
  { score: { type: "mate", winner: "b", moves: 1 }, bestUci: "d8h4", line: ["Qh4#"] },
  { score: { type: "mate", winner: "b", moves: 0 }, bestUci: null, line: [] },
];
const moves = judgeMoves(parsed.moves, evals);
const analysis: Analysis = {
  engine: "Stockfish 16", depth: 16, createdAt: 0, evals, moves,
  white: summarize(parsed.moves, moves, "w"), black: summarize(parsed.moves, moves, "b"),
};
const pgn = annotatedPgn(game, parsed, analysis);

describe("annotated PGN", () => {
  it("writes evaluations from White's point of view, clocks and best lines", () => {
    expect(pgn).toContain("1. f3?! { [%eval -0.70] [%clk 0:09:58] Imprecisão. Melhor era e4. } (1. e4 e5 2. Nf3)");
    expect(pgn).toContain("1... e5 { [%eval -0.80] [%clk 0:09:55.5] }");
    expect(pgn).toContain("2. g4?? { [%eval #-1] [%clk 0:09:57] Capivarada. Melhor era Nh3. } (2. Nh3 d5)");
    expect(pgn).toContain("2... Qh4# { [%clk 0:09:50] } 0-1");
  });

  it("starts with a summary", () => {
    expect(pgn).toContain("Joguei de brancas. Derrota (0-1).");
    expect(pgn).toContain("Eu: ACPL 510, 1 capivarada, 0 erros, 1 imprecisão");
    expect(pgn).toContain("Capivarada 2.g4 (-0.80 para -M1, melhor Nh3, 1 s)");
  });

  it("is still a valid PGN", () => {
    const chess = new Chess();
    chess.loadPgn(pgn);
    expect(chess.history()).toEqual(["f3", "e5", "g4", "Qh4#"]);
    expect(chess.getHeaders()).toMatchObject({ White: "Me_Player", Result: "0-1", Annotator: "Stockfish 16" });
  });
});
