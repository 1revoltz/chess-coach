import { afterEach, beforeEach, expect, it } from "vitest";
import { judgeMoves, summarize } from "../src/server/analyzer.js";
import { toStoredGame } from "../src/server/chesscom.js";
import { parseGame } from "../src/server/pgn.js";
import type { PositionEval } from "../src/shared/types.js";
import { apiGame, startApp } from "./helpers.js";

let server: Awaited<ReturnType<typeof startApp>>;
let engineStarts: number;

const cp = (value: number, bestUci: string | null, line: string[]): PositionEval =>
  ({ score: { type: "cp", cp: value }, bestUci, line });

/** The fake engine scores by material and always plays the first legal move. */
function save(uuid: string, moves: string, evals: PositionEval[]) {
  const game = toStoredGame(apiGame({ uuid, moves }), "me_player");
  if (!game) throw new Error("fixture did not parse");
  const parsed = parseGame(game.pgn, game.timeControl);
  while (evals.length <= parsed.moves.length) evals.push(cp(0, null, []));
  const judged = judgeMoves(parsed.moves, evals);
  server.store.addGame(game);
  server.store.saveAnalysis(uuid, {
    engine: "test", depth: 1, createdAt: 0, evals, moves: judged,
    white: summarize(parsed.moves, judged, "w"), black: summarize(parsed.moves, judged, "b"),
  });
}
const attempt = (id: string, ply: number, moves: string[]) => server.request("POST", `/api/games/${id}/try`, { ply, moves });

beforeEach(async () => {
  engineStarts = 0;
  server = await startApp();
  const resolve = server.config.resolveEngine;
  server.config.resolveEngine = () => {
    engineStarts++;
    return resolve();
  };
  save("game", "1. e4 e5 2. Nf3 Nc6", [
    cp(20, "e2e4", ["e4"]), cp(20, "e7e5", ["e5"]), cp(20, "g1f3", ["Nf3"]), cp(20, "b8c6", ["Nc6"]), cp(25, "f1b5", ["Bb5"]),
  ]);
});
afterEach(() => server.close());

it("follows a line played for both sides, up to checkmate", async () => {
  const { status, body } = await attempt("game", 3, ["d8g5", "f3g5"]);
  expect(status).toBe(200);
  expect(body).toMatchObject({ san: "Nxg5", judgment: null, after: { type: "cp", cp: 900 } });

  save("mate", "1. f3 e5", [cp(0, null, []), cp(0, null, []), cp(0, "e2e4", ["e4"])]);
  const mate = await attempt("mate", 2, ["g2g4", "d8h4"]);
  expect(mate.body).toMatchObject({ san: "Qh4#", replyUci: null, line: [], after: { type: "mate", winner: "b", moves: 0 } });
});

it("returns the judgment, the best move and the refutation", async () => {
  save("up", "1. e4 e5", [cp(0, "e2e4", ["e4"]), cp(0, "e7e5", ["e5"]), cp(900, "g1f3", ["Nf3"])]);
  // The saved evaluation is winning and the fake engine sees equal material, so the move threw it away.
  const { body } = await attempt("up", 2, ["a2a3"]);
  expect(body).toMatchObject({ san: "a3", judgment: "blunder", bestSan: "Nf3", before: { cp: 900 }, after: { cp: 0 } });
  expect(body.replyUci).toMatch(/^[a-h][1-8][a-h][1-8]$/);
  expect(body.line).toHaveLength(1);
  // Same drop, but it is the engine's own choice.
  expect((await attempt("up", 2, ["g1f3"])).body).toMatchObject({ judgment: null, bestSan: "Nf3" });
});

it("uses the saved analysis for the moves of the game", async () => {
  expect((await attempt("game", 0, ["e2e4", "e7e5"])).body).toMatchObject({ san: "e5", after: { cp: 20 }, replyUci: "g1f3" });
  expect(engineStarts).toBe(0);
});

it("evaluates each new position of a line only once", async () => {
  await attempt("game", 0, ["d2d4"]);
  expect(engineStarts).toBe(1);
  await attempt("game", 0, ["d2d4", "d7d5"]);
  expect(engineStarts).toBe(2);
  await attempt("game", 0, ["d2d4"]);
  expect(engineStarts).toBe(2);
});

it("accepts promotions", async () => {
  save("pawn", "1. a4 b5 2. axb5 a6 3. bxa6 Bb7 4. axb7 h6", []);
  expect((await attempt("pawn", 8, ["b7a8q"])).body).toMatchObject({ san: "bxa8=Q" });
});

it("refuses what cannot be tried", async () => {
  expect((await attempt("game", 0, ["e2e5"])).body.error.code).toBe("illegal_move");
  expect((await attempt("game", 99, ["e2e4"])).status).toBe(400);
  expect((await attempt("game", 0, [])).status).toBe(400);
  expect((await attempt("game", 0, ["nonsense"])).status).toBe(400);
  expect((await attempt("missing", 0, ["e2e4"])).status).toBe(404);
  const game = toStoredGame(apiGame({ uuid: "new" }), "me_player");
  if (game) server.store.addGame(game);
  expect((await attempt("new", 0, ["e2e4"])).body.error.code).toBe("not_analyzed");
  server.config.resolveEngine = () => null;
  expect((await attempt("game", 0, ["h2h4"])).status).toBe(503);
});
