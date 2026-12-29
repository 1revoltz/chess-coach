import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportBackup, importBackup } from "../src/server/backup.js";
import { toStoredGame } from "../src/server/chesscom.js";
import { ROOT } from "../src/server/config.js";
import { Store } from "../src/server/db.js";
import { computePatterns, openingFamily } from "../src/server/patterns.js";
import { INTERVALS, Trainer } from "../src/server/training.js";
import type { Analysis, PositionEval } from "../src/shared/types.js";
import { judgeMoves, summarize } from "../src/server/analyzer.js";
import { parseGame } from "../src/server/pgn.js";
import { apiGame, testConfig } from "./helpers.js";

const DAY = 86_400_000;

/** Black hangs the queen with 2...Qg5; the engine wanted 2...Nc6. */
function queenHangs(uuid: string, myColor: "w" | "b" = "b") {
  const game = toStoredGame(
    apiGame({
      uuid, result: "1-0", moves: "1. e4 e5 2. Nf3 Qg5 3. Nxg5",
      ...(myColor === "b" ? { white: "rival", black: "me_player" } : {}),
    }),
    "me_player",
  );
  if (!game) throw new Error("fixture did not parse");
  const { moves } = parseGame(game.pgn, game.timeControl);
  const cp = (value: number, bestUci: string, line: string[]): PositionEval => ({
    score: { type: "cp", cp: value }, bestUci, line,
  });
  const evals = [
    cp(30, "e2e4", ["e4"]), cp(30, "e7e5", ["e5"]), cp(30, "g1f3", ["Nf3"]),
    cp(30, "b8c6", ["Nc6", "Bb5"]), cp(900, "f3g5", ["Nxg5"]), cp(900, "b8c6", ["Nc6"]),
  ];
  const judged = judgeMoves(moves, evals);
  const analysis: Analysis = {
    engine: "test", depth: 1, createdAt: 0, evals, moves: judged,
    white: summarize(moves, judged, "w"), black: summarize(moves, judged, "b"),
  };
  return { game, analysis };
}

let store: Store;
beforeEach(() => {
  store = new Store(":memory:");
  store.saveSettings({ username: "me_player" });
});
afterEach(() => store.close());

const save = ({ game, analysis }: ReturnType<typeof queenHangs>) => {
  store.addGame(game);
  store.saveAnalysis(game.id, analysis);
};

describe("patterns", () => {
  it("says nothing below five games", () => {
    const games = Array.from({ length: 4 }, (_, i) => queenHangs(`g${i}`));
    expect(computePatterns(games)).toEqual({ minimumGames: 5, analyzedGames: 4, data: null });
  });

  it("aggregates from my side only", () => {
    const games = [...Array.from({ length: 4 }, (_, i) => queenHangs(`g${i}`)), queenHangs("w", "w")];
    const { data } = computePatterns(games);
    expect(data).toMatchObject({ blundersPerGame: 0.8, record: { wins: 1, draws: 0, losses: 4 } });
    expect(data?.phases[0]).toMatchObject({ phase: "opening", moves: 11, blunders: 4 });
    expect(data?.openings.map(({ key, games: count, losses }) => [key, count, losses])).toEqual([
      ["Kings Pawn Opening (Black)", 4, 4], ["Kings Pawn Opening (White)", 1, 0],
    ]);
    expect(data?.recent.map((point) => point.gameId)).toEqual(["w", "g3", "g2", "g1", "g0"]);
  });

  it("groups opening variations", () => {
    expect(openingFamily("Pirc Defense Classical Quiet Chigorin Line")).toBe("Pirc Defense");
    expect(openingFamily("Queens Pawn Opening Accelerated London System")).toBe("Queens Pawn Opening");
    expect(openingFamily(null)).toBe("Unnamed");
  });
});

describe("training", () => {
  let now: number;
  let trainer: Trainer;
  beforeEach(() => {
    now = Date.UTC(2026, 0, 1);
    trainer = new Trainer(store, testConfig("unused"), () => now);
    save(queenHangs("game"));
  });

  it("shows my mistakes only, before the move", () => {
    const { position, total } = trainer.next();
    expect(total).toBe(1);
    expect(position).toMatchObject({ gameId: "game", ply: 4, color: "b", playedSan: "Qg5", judgment: "blunder" });
    expect(position?.fen).toContain(" b ");
  });

  it("accepts the engine move and spaces the reviews out", async () => {
    expect(await trainer.check("game", 4, "b8c6")).toMatchObject({ correct: true, exact: true, bestSan: "Nc6" });
    expect(trainer.next().position).toBeNull();
    now += (INTERVALS[1] ?? 0) * DAY;
    expect(trainer.next().position?.ply).toBe(4);
    await trainer.check("game", 4, "b8c6");
    now += DAY;
    expect(trainer.next().position).toBeNull();
  });

  it("asks the engine about other moves", async () => {
    // The fake engine counts material, so a quiet move stays level.
    expect(await trainer.check("game", 4, "d7d6")).toMatchObject({ correct: true, exact: false, attemptSan: "d6" });
  });

  it("rejects the move from the game and brings the position back soon", async () => {
    expect(await trainer.check("game", 4, "d8g5")).toMatchObject({ correct: false });
    expect(trainer.next().position).toBeNull();
    now += 11 * 60_000;
    expect(trainer.next().position?.ply).toBe(4);
  });

  it("refuses illegal moves and positions that are not mistakes", async () => {
    await expect(trainer.check("game", 4, "a1a8")).rejects.toMatchObject({ code: "illegal_move" });
    await expect(trainer.check("game", 2, "e7e6")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("backup", () => {
  const lesson = {
    model: "sonnet", simulated: true, createdAt: 1, summary: "s", moments: [], timeUsage: null, lesson: "l",
    puzzleTheme: "fork", unverifiedMoves: [],
  };

  it("round-trips through JSON without the session id", () => {
    save(queenHangs("game"));
    store.saveLesson({ gameId: "game", sessionId: "local-session", lesson });
    store.addMessage("game", { role: "user", text: "oi", createdAt: 2, unverifiedMoves: [] });
    store.addMessage("game", {
      role: "user", text: "why?", createdAt: 3, unverifiedMoves: [], tried: { label: "2...d6", known: ["d6"] },
    });
    store.saveTraining({ gameId: "game", ply: 4, box: 2, dueAt: 123 });
    const json = JSON.stringify(exportBackup(store));
    expect(json).not.toContain("local-session");

    const other = new Store(":memory:");
    try {
      expect(importBackup(other, JSON.parse(json))).toEqual({ games: 1, analyses: 1, lessons: 1, reviews: 0 });
      expect(other.settings().username).toBe("me_player");
      expect(other.messages("game")).toEqual(store.messages("game"));
      expect(other.trainingRows()).toEqual(store.trainingRows());
      expect(importBackup(other, JSON.parse(json))).toEqual({ games: 0, analyses: 0, lessons: 0, reviews: 0 });
      expect(other.messages("game")).toEqual(store.messages("game"));
    } finally {
      other.close();
    }
  });

  it("never replaces what is already here", () => {
    save(queenHangs("game"));
    const old = JSON.parse(JSON.stringify(exportBackup(store)));
    store.saveTraining({ gameId: "game", ply: 4, box: 5, dueAt: 999 });
    old.games[0].training = [{ ply: 4, box: 0, dueAt: 1 }];
    importBackup(store, old);
    expect(store.trainingRows()[0]?.box).toBe(5);
  });

  it("rejects other files and inconsistent games, changing nothing", () => {
    expect(() => importBackup(store, { hello: 1 })).toThrow("not a valid Chess Coach backup");
    save(queenHangs("a"));
    const data = JSON.parse(JSON.stringify(exportBackup(store)));
    data.games.push({ ...data.games[0], game: { ...data.games[0].game, id: "b", pgn: "1. e4 *" } });
    const empty = new Store(":memory:");
    expect(() => importBackup(empty, data)).toThrow("inconsistent game (b)");
    expect(empty.countGames("me_player")).toBe(0);
    empty.close();
  });
});

it("ships valid samples without real players", () => {
  const { games } = JSON.parse(readFileSync(path.join(ROOT, "samples", "games.json"), "utf8")) as { games: unknown[] };
  const parsed = games.map((game) => toStoredGame(game, "sample-player"));
  expect(parsed.length).toBeGreaterThanOrEqual(5);
  for (const game of parsed) expect(`${game?.white} ${game?.black}`).toMatch(/opponent-\d/);
});
