import { afterEach, describe, expect, it } from "vitest";
import { analyzeGame, lineToSan, terminalEval } from "../src/server/analyzer.js";
import { loadConfig, toCommand } from "../src/server/config.js";
import { parseInfo, UciEngine } from "../src/server/engine.js";
import { parseGame } from "../src/server/pgn.js";
import { FAKE_ENGINE } from "./helpers.js";

const options = { threads: 1, hashMb: 16 };
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("parseInfo", () => {
  it("converts scores to White's point of view", () => {
    const line = "info depth 12 seldepth 18 multipv 1 score cp 34 nodes 100 pv e7e5 g1f3";
    expect(parseInfo(line, "b")).toEqual({ score: { type: "cp", cp: -34 }, pv: ["e7e5", "g1f3"] });
    expect(parseInfo("info depth 9 score mate -2 pv a2a3", "w")?.score).toEqual({
      type: "mate", winner: "b", moves: 2,
    });
  });

  it("ignores bounds and lines without a PV", () => {
    expect(parseInfo("info depth 12 score cp 34 lowerbound pv e2e4", "w")).toBeNull();
    expect(parseInfo("info string NNUE enabled", "w")).toBeNull();
    expect(parseInfo("info depth 3 currmove e2e4 currmovenumber 1", "w")).toBeNull();
  });
});

describe("UciEngine", () => {
  afterEach(() => {
    delete process.env.FAKE_ENGINE_MODE;
  });

  it("reports a missing program", async () => {
    await expect(UciEngine.start({ file: "/nope/stockfish", args: [], display: "" }, options)).rejects.toThrow(
      "Stockfish",
    );
  });

  it("reports a crash during a search", async () => {
    process.env.FAKE_ENGINE_MODE = "crash";
    const engine = await UciEngine.start(toCommand(FAKE_ENGINE), options);
    await expect(engine.search(START, [], "w", { depth: 1, moveTimeMs: 50 })).rejects.toThrow("código 3");
  });

  it("gives up on a stuck engine", async () => {
    process.env.FAKE_ENGINE_MODE = "hang";
    const engine = await UciEngine.start(toCommand(FAKE_ENGINE), { ...options, graceMs: 2000 });
    await expect(engine.search(START, [], "w", { depth: 1, moveTimeMs: 10 })).rejects.toThrow("demorou");
  });
});

describe("analysis", () => {
  it("needs no engine for finished positions", () => {
    const mated = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";
    expect(terminalEval(mated)?.score).toEqual({ type: "mate", winner: "b", moves: 0 });
    expect(terminalEval("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")?.score).toEqual({ type: "cp", cp: 0 });
    expect(terminalEval(START)).toBeNull();
  });

  it("stops a line at the first illegal move", () => {
    expect(lineToSan(START, ["e2e4", "e7e5", "e4e5", "a7a6"])).toEqual(["e4", "e5"]);
  });

  // Runs only where a real Stockfish is installed (it is on the Linux CI job).
  const stockfish = loadConfig().resolveEngine();
  it.skipIf(!stockfish)("finds the blunder in a scholar's mate with the real Stockfish", async () => {
    if (!stockfish) return;
    const engine = await UciEngine.start(stockfish, options);
    try {
      const game = parseGame("1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0", "600");
      const analysis = await analyzeGame(game, engine, { depth: 10, moveTimeMs: 2000 });
      expect(analysis.engine).toContain("Stockfish");
      expect(analysis.moves.filter((move) => move.judgment === "blunder")).toHaveLength(1);
      expect(analysis.moves[5]?.judgment).toBe("blunder");
      expect(analysis.evals[6]?.line[0]).toBe("Qxf7#");
      expect(analysis.black.blunders).toBe(1);
      expect(analysis.white.acpl).toBeLessThan(40);
    } finally {
      engine.close();
    }
  });
});
