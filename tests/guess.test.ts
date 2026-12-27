import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportBackup, importBackup } from "../src/server/backup.js";
import { toStoredGame } from "../src/server/chesscom.js";
import { buildContext } from "../src/server/coach/facts.js";
import { Store } from "../src/server/db.js";
import { computePatterns } from "../src/server/patterns.js";
import { parseGame } from "../src/server/pgn.js";
import { compareGuesses } from "../src/shared/guesses.js";
import type { Judgment } from "../src/shared/score.js";
import type { Analysis } from "../src/shared/types.js";
import { apiGame, startApp } from "./helpers.js";

const MOVES = "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Bc5";
/** White: fine, blunder, inaccuracy, mistake. Black: blunder, fine, mistake, fine. */
const JUDGMENTS: (Judgment | null)[] = [null, "blunder", "blunder", null, "inaccuracy", "mistake", "mistake", null];

function fixture(me: "w" | "b") {
  const names = me === "w" ? {} : { white: "rival", black: "me_player" };
  const game = toStoredGame(apiGame({ uuid: me, moves: MOVES, ...names }), "me_player");
  if (!game) throw new Error("fixture did not parse");
  const side = { acpl: 0, inaccuracies: 0, mistakes: 0, blunders: 0 };
  const analysis: Analysis = {
    engine: "test", depth: 1, createdAt: 0, white: side, black: side,
    evals: Array.from({ length: 9 }, () => ({ score: { type: "cp" as const, cp: 0 }, bestUci: null, line: [] })),
    moves: JUDGMENTS.map((judgment, i) => ({ ply: i + 1, judgment, cpLoss: 0, chanceLoss: 0 })),
  };
  return { game, analysis, parsed: parseGame(game.pgn, game.timeControl) };
}

describe("comparing guesses", () => {
  it("only looks at my moves, for either color", () => {
    const { parsed, analysis } = fixture("w");
    expect(compareGuesses([5, 3, 1], parsed.moves, analysis.moves, "w")).toEqual({ found: [3], small: [5], fine: [1], missed: [7] });
    expect(compareGuesses([6], parsed.moves, analysis.moves, "b")).toEqual({ found: [6], small: [], fine: [], missed: [2] });
  });

  it("tells the coach what was noticed, and nothing when skipped", () => {
    const { game, parsed, analysis } = fixture("w");
    const input = { game, parsed, analysis, patterns: computePatterns([]), recentLessons: [] };
    expect(buildContext({ ...input, guess: { createdAt: 1, plies: [3] } }).context.your_guesses).toEqual({
      marked_and_real_errors: ["2.Nf3"], marked_but_only_inaccuracies: [], marked_but_not_errors: [], errors_not_noticed: ["4.d3"],
    });
    expect(buildContext({ ...input, guess: { createdAt: 1, plies: [] } }).context.your_guesses).toBeNull();
    expect(buildContext(input).context.your_guesses).toBeNull();
  });
});

describe("guess API", () => {
  let server: Awaited<ReturnType<typeof startApp>>;
  const guess = (plies: number[]) => server.request("POST", "/api/games/b/guess", { plies });
  beforeEach(async () => {
    server = await startApp();
    server.store.saveSettings({ username: "me_player" });
    server.store.addGame(fixture("b").game);
  });
  afterEach(() => server.close());

  it("accepts one guess per game, about my own moves", async () => {
    expect((await guess([2])).body.error.code).toBe("not_analyzed");
    server.store.saveAnalysis("b", fixture("b").analysis);
    expect((await guess([1])).status).toBe(400);
    expect((await guess([99])).status).toBe(400);
    expect((await server.request("GET", "/api/games/b")).body.guess).toBeNull();
    expect((await guess([6, 2, 6])).status).toBe(200);
    expect((await server.request("GET", "/api/games/b")).body.guess.plies).toEqual([2, 6]);
    expect((await guess([4])).body.error.code).toBe("already_guessed");
  });

  it("has no limit of marked moves", async () => {
    server.store.saveAnalysis("b", fixture("b").analysis);
    expect((await guess([2, 4, 6, 8])).status).toBe(200);
    expect((await server.request("GET", "/api/games/b")).body.guess.plies).toEqual([2, 4, 6, 8]);
  });

  it("can be turned off", async () => {
    expect((await server.request("GET", "/api/status")).body.settings.guessFirst).toBe(true);
    const { body } = await server.request("PUT", "/api/settings", { guessFirst: false });
    expect(body.settings.guessFirst).toBe(false);
  });
});

it("travels in backups, and backups without guesses still load", () => {
  const store = new Store(":memory:");
  store.saveSettings({ username: "me_player" });
  const { game, analysis } = fixture("w");
  store.addGame(game);
  store.saveAnalysis(game.id, analysis);
  store.addGuess(game.id, { createdAt: 1, plies: [1, 3, 5, 7] });
  const data = JSON.parse(JSON.stringify(exportBackup(store))) as { games: { guess?: { plies: number[] } }[] };
  const load = () => {
    const other = new Store(":memory:");
    try {
      importBackup(other, data);
      return other.guess(game.id);
    } finally {
      other.close();
    }
  };
  expect(load()).toEqual({ createdAt: 1, plies: [1, 3, 5, 7] });
  if (data.games[0]?.guess) data.games[0].guess.plies = [99];
  expect(load).toThrow("inconsistent game");
  delete data.games[0]?.guess;
  expect(load()).toBeNull();
  store.close();
});
