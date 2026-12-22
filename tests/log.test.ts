import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportBackup, importBackup } from "../src/server/backup.js";
import { toStoredGame } from "../src/server/chesscom.js";
import { Store } from "../src/server/db.js";
import { buildLog, formatTimeControl, logToCsv } from "../src/server/log.js";
import type { Analysis, Lesson } from "../src/shared/types.js";
import { apiGame, startApp } from "./helpers.js";

const side = (acpl: number, blunders: number) => ({ acpl, blunders, mistakes: 1, inaccuracies: 0 });
const evals = Array.from({ length: 4 }, () => ({ score: { type: "cp" as const, cp: 0 }, bestUci: null, line: [] }));
const analysis: Analysis = {
  engine: "test", depth: 1, createdAt: 0, evals,
  moves: [1, 2, 3].map((ply) => ({ ply, judgment: null, cpLoss: 0, chanceLoss: 0 })),
  white: side(30, 1), black: side(80, 4),
};
const oldLesson: Lesson = {
  model: "sonnet", simulated: true, createdAt: 1, summary: "s", moments: [], timeUsage: null,
  lesson: "Count attackers.", puzzleTheme: "fork", unverifiedMoves: [],
};

let store: Store;
beforeEach(() => {
  store = new Store(":memory:");
  store.saveSettings({ username: "me_player" });
});
afterEach(() => store.close());

function add(options: Parameters<typeof apiGame>[0], lesson?: Lesson) {
  const game = toStoredGame(apiGame(options), "me_player");
  if (!game) throw new Error("fixture did not parse");
  store.addGame(game);
  store.saveAnalysis(game.id, analysis);
  if (lesson) store.saveLesson({ gameId: game.id, sessionId: null, lesson });
}

describe("game log", () => {
  it("takes my side of each game, newest first, and leaves the coach's columns empty without a lesson", () => {
    add({ uuid: "a", endTime: 1 });
    add({ uuid: "b", endTime: 2, white: "rival", black: "me_player", result: "1/2-1/2" });
    const { rows, summary } = buildLog(store);
    expect(rows.map((row) => row.gameId)).toEqual(["b", "a"]);
    expect(rows[0]).toMatchObject({
      color: "b", outcome: "draw", acpl: 80, blunders: 4, myRating: 810, opponentRating: 800, clockLeft: 595.5,
      decisivePhase: null, mainError: null, lesson: null,
    });
    expect(rows[1]).toMatchObject({ color: "w", outcome: "win", acpl: 30, myRating: 800, clockLeft: 590 });
    expect(summary).toEqual({ games: 2, scorePercent: 75, blundersPerGame: 2.5, acpl: 55 });
  });

  it("skips games without analysis and has no summary when there are none", () => {
    const game = toStoredGame(apiGame(), "me_player");
    if (game) store.addGame(game);
    expect(buildLog(store)).toEqual({ summary: null, rows: [] });
  });

  it("writes CSV that survives commas, quotes, accents and formulas", () => {
    add({ uuid: "a" }, { ...oldLesson, decisivePhase: "time", mainError: "conversion", lesson: 'Peão "livre", avance\njá' });
    add({ uuid: "b", endTime: 1_600_000_000 }, { ...oldLesson, lesson: '=HYPERLINK("http://x")' });
    const csv = logToCsv(buildLog(store));
    expect(csv.startsWith("\uFEFFDate,Result,Color,Opening,Decisive phase,Main error,")).toBe(true);
    expect(csv).toContain(',Time,Converting an advantage,1,1,30,800,810,10+0,"Peão ""livre"", avance\njá",https://');
    expect(csv).toContain(",00:09:50\r\n");
    expect(csv).toContain(`,"'=HYPERLINK(""http://x"")",`);
    expect(csv).toMatch(/\r\n2020-09-1[2-4],Win,White,Kings Pawn Opening,,,/);
  });

  it("formats time controls", () => {
    expect(["600", "180+2", "30", "1/86400"].map(formatTimeControl)).toEqual(["10+0", "3+2", "0.5+0", "1/86400"]);
  });

  it("keeps lessons from old backups and carries the new fields in new ones", () => {
    add({ uuid: "old" }, oldLesson);
    add({ uuid: "new" }, { ...oldLesson, decisivePhase: "endgame", mainError: "time" });
    const data = JSON.parse(JSON.stringify(exportBackup(store))) as { games: { lesson: Record<string, unknown> }[] };
    expect(data.games.filter((entry) => "mainError" in entry.lesson)).toHaveLength(1);
    const other = new Store(":memory:");
    expect(importBackup(other, data).lessons).toBe(2);
    expect(other.lesson("old")?.lesson.mainError).toBeNull();
    expect(other.lesson("new")?.lesson).toMatchObject({ decisivePhase: "endgame", mainError: "time" });
    other.close();
  });

  it("is served as JSON and as a file", async () => {
    const server = await startApp();
    try {
      expect((await server.request("GET", "/api/log")).body).toEqual({ summary: null, rows: [] });
      const file = await fetch(`${server.base}/api/log.csv`);
      expect(file.headers.get("content-type")).toBe("text/csv; charset=utf-8");
      expect(file.headers.get("content-disposition")).toMatch(/^attachment; filename="chess-coach-log-\d{4}-\d\d-\d\d\.csv"$/);
    } finally {
      await server.close();
    }
  });
});
