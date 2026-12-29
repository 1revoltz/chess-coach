import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportBackup, importBackup } from "../src/server/backup.js";
import { toStoredGame } from "../src/server/chesscom.js";
import { buildObservations, type ReviewedGame } from "../src/server/coach/review.js";
import { ROOT, toCommand } from "../src/server/config.js";
import { SAMPLE_USER, Store } from "../src/server/db.js";
import type { MainError } from "../src/shared/labels.js";
import type { Analysis, Lesson, Review } from "../src/shared/types.js";
import { apiGame, startApp, tempDir } from "./helpers.js";

const FAKE_CLAUDE = toCommand(path.join(ROOT, "tools", "fake-claude.mjs"));

interface Options {
  acpl?: number;
  blunders?: number;
  timeClass?: string;
  mainError?: MainError;
}

/** A game I won with White, in three plies. */
function entry(id: string, options: Options = {}): ReviewedGame {
  const game = toStoredGame(apiGame({ uuid: id, endTime: 1_700_000_000 + Number(id.replace(/\D/g, "")) }), "me_player");
  if (!game) throw new Error("fixture did not parse");
  const { acpl = 50, blunders = 1 } = options;
  const analysis: Analysis = {
    engine: "test", depth: 1, createdAt: 0,
    evals: Array.from({ length: 4 }, () => ({ score: { type: "cp" as const, cp: 0 }, bestUci: null, line: [] })),
    moves: [1, 2, 3].map((ply) => ({
      ply, judgment: null, cpLoss: 0, chanceLoss: 0,
    })),
    white: { acpl, blunders, mistakes: 0, inaccuracies: 0 },
    black: { acpl: 999, blunders: 99, mistakes: 0, inaccuracies: 0 },
  };
  const lesson: Lesson | null = options.mainError
    ? {
        model: "sonnet", simulated: true, createdAt: 1, summary: "s", moments: [], timeUsage: null, lesson: "l",
        puzzleTheme: "fork", unverifiedMoves: [], decisivePhase: null, mainError: options.mainError,
      }
    : null;
  return { game: { ...game, timeClass: options.timeClass ?? "rapid" }, analysis, lesson };
}
const many = (from: number, count: number, options?: Options) =>
  Array.from({ length: count }, (_, i) => entry(`g${from + i}`, options));
const textOf = (reviewed: ReviewedGame[], earlier: ReviewedGame[], id: string) =>
  buildObservations(reviewed, earlier).find((observation) => observation.id === id)?.text;

describe("observations", () => {
  it("counts my side only", () => {
    expect(textOf(many(0, 5, { acpl: 40, blunders: 2 }), [], "overall")).toBe(
      "5 games: 5 won, 0 drawn, 0 lost. Average ACPL 40, 2 blunders per game.",
    );
  });

  it("names a main error only when it repeats and nothing ties with it", () => {
    const time: Options = { mainError: "time" };
    const piece: Options = { mainError: "hanging_piece" };
    const other: Options = {};
    const games = (...options: Options[]) => options.map((option, i) => entry(`g${i}`, option));
    expect(textOf(games(time, time, piece, other, other), [], "main_error")).toContain("Time, in 2 of 3 games");
    expect(textOf(games(time, time, piece, piece, other), [], "main_error")).toBeUndefined();
    expect(textOf(games(time, piece, other, other, other), [], "main_error")).toBeUndefined();
  });

  it("compares the trend inside one time class", () => {
    const latest = many(10, 5, { acpl: 40, blunders: 1 });
    expect(textOf(latest, many(0, 5, { acpl: 90, timeClass: "blitz" }), "trend")).toBeUndefined();
    expect(textOf(latest, many(0, 5, { acpl: 90, blunders: 3 }), "trend")).toBe(
      "Last 5 rapid games against the 5 before them: ACPL 40 against 90, 1 blunders per game against 3.",
    );
  });

  it("calls an opening weak from three games on, when it is worse than the average", () => {
    const gambit = many(10, 3, { acpl: 120 }).map((item) => ({
      ...item, game: { ...item.game, opening: "Englund Gambit Main Line" },
    }));
    expect(textOf([...gambit, ...many(0, 3)], [], "weakest_opening")).toContain("Englund Gambit (White), ACPL 120 in 3 games against 85");
    expect(textOf([...gambit.slice(1), ...many(0, 3)], [], "weakest_opening")).toBeUndefined();
  });

  it("blames speed or a low clock only when the blunder rate is clearly higher there", () => {
    // From move 11 on, my moves alternate between 2 and 10 seconds; `blunders` says which kind goes wrong.
    const timed = (id: string, blunders: "fast" | "slow" | "both"): ReviewedGame => {
      const shuffle = ["Nf3", "Nf6", "Ng1", "Ng8"];
      let left = 600;
      const spentOf = (ply: number) => (ply <= 20 || ply % 4 === 1 ? 2 : 10);
      const moves = Array.from({ length: 100 }, (_, i) => {
        if (i % 2 === 0) left -= spentOf(i + 1);
        const clock = `0:${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
        return `${Math.floor(i / 2) + 1}${i % 2 ? "..." : "."} ${shuffle[i % 4]} {[%clk ${clock}]}`;
      }).join(" ");
      const game = toStoredGame(apiGame({ uuid: id, moves }), "me_player");
      if (!game) throw new Error("fixture did not parse");
      const base = entry(id);
      return {
        ...base, game,
        analysis: {
          ...base.analysis,
          moves: Array.from({ length: 100 }, (_, i) => {
            const speed = spentOf(i + 1) === 2 ? "fast" : "slow";
            const wrong = i >= 20 && i < 60 && i % 2 === 0 && (blunders === "both" || blunders === speed);
            return { ply: i + 1, judgment: wrong ? "blunder" as const : null, cpLoss: 0, chanceLoss: 0 };
          }),
        },
      };
    };
    expect(textOf([timed("g1", "fast")], [], "fast_moves_rapid")).toMatch(/^In rapid games, .* 50% .* against 0% of the slower ones\.$/);
    expect(textOf([timed("g1", "slow")], [], "fast_moves_rapid")).toBeUndefined();
    expect(textOf([timed("g1", "both")], [], "fast_moves_rapid")).toBeUndefined();
    expect(textOf([timed("g1", "both")], [], "time_trouble_rapid")).toBeUndefined();
  });
});

describe("review API", () => {
  let server: Awaited<ReturnType<typeof startApp>>;
  let log: string;
  const add = (games: ReviewedGame[]) => {
    for (const { game, analysis } of games) {
      server.store.addGame(game);
      server.store.saveAnalysis(game.id, analysis);
    }
  };
  beforeEach(async () => {
    server = await startApp({ resolveClaude: () => FAKE_CLAUDE });
    log = path.join(server.app["config"].dataDir, "calls.log");
    process.env.FAKE_CLAUDE_LOG = log;
    server.store.saveSettings({ username: "me_player" });
  });
  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_LOG;
    delete process.env.FAKE_CLAUDE_MODE;
    await server.close();
  });

  it("needs five new games each time and follows up on the previous focus", async () => {
    add(many(0, 4));
    expect((await server.request("GET", "/api/reviews")).body).toEqual({ pending: 4, needed: 5, busy: false, reviews: [] });
    expect((await server.request("POST", "/api/reviews")).status).toBe(409);

    add(many(4, 2));
    expect((await server.request("GET", "/api/reviews")).body.pending).toBe(6);
    const first = await server.request("POST", "/api/reviews");
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ progress: null, puzzleThemes: ["hangingPiece", "fork"], unverifiedMoves: [] });
    expect(first.body.gameIds).toHaveLength(6);
    expect(first.body.patterns[0]).toMatchObject({ observation: "overall", fact: expect.stringContaining("6 games: 6 won") });
    expect((await server.request("GET", "/api/reviews")).body.pending).toBe(0);

    add(many(6, 5));
    const second = await server.request("POST", "/api/reviews");
    expect(second.body.gameIds).toHaveLength(5);
    expect(second.body.progress).toContain("Look for undefended pieces");
    expect((await server.request("GET", "/api/reviews")).body.reviews).toHaveLength(2);
    const prompt = (JSON.parse(readFileSync(log, "utf8").split("\n")[0] ?? "") as { prompt: string }).prompt;
    expect(prompt).toContain("Write in English.");
    expect(prompt).not.toMatch(/rival|me_player/i);
  });

  it("drops invented and repeated observations, and flags moves", async () => {
    add(many(0, 5));
    process.env.FAKE_CLAUDE_MODE = "invented";
    const { body } = await server.request("POST", "/api/reviews");
    expect(body.patterns.map((pattern: { observation: string }) => pattern.observation)).toEqual(["overall"]);
    expect(body.unverifiedMoves).toEqual(["Nf5"]);
  });

  it("saves nothing when every observation is invented", async () => {
    add(many(0, 5));
    process.env.FAKE_CLAUDE_MODE = "all_invented";
    expect((await server.request("POST", "/api/reviews")).body.error.code).toBe("bad_reply");
    expect((await server.request("GET", "/api/reviews")).body).toMatchObject({ pending: 5, busy: false, reviews: [] });
  });

  it("never reviews the sample games", async () => {
    server.store.saveSettings({ username: "" });
    add(many(0, 5).map((item) => ({ ...item, game: { ...item.game, username: SAMPLE_USER, source: "sample" as const } })));
    expect((await server.request("GET", "/api/reviews")).body.pending).toBe(0);
  });
});

const review: Review = {
  createdAt: 5, model: "sonnet", simulated: true, gameIds: ["g1"], progress: null, focus: "f", goal: "g",
  patterns: [{ observation: "overall", fact: "x", explanation: "y", advice: "z" }], puzzleThemes: ["fork"], unverifiedMoves: [],
};

describe("review storage", () => {
  it("adds the table to a database from the previous version, keeping its data", () => {
    const temp = tempDir();
    const file = path.join(temp.dir, "old.sqlite");
    let store = new Store(file);
    store.saveSettings({ username: "me_player" });
    store.db.exec("DROP TABLE reviews; DROP TABLE guesses; DROP TABLE coach_usage; DROP TABLE lichess_sync; DROP INDEX games_by_url; PRAGMA user_version = 1;");
    store.close();
    store = new Store(file);
    expect(store.settings().username).toBe("me_player");
    expect(store.addReview("me_player", review)).toBe(true);
    store.close();
    temp.remove();
  });

  it("travels in backups once, and old backups without it still load", () => {
    const store = new Store(":memory:");
    store.saveSettings({ username: "Me_Player" });
    store.addReview("me_player", review);
    const data = JSON.parse(JSON.stringify(exportBackup(store))) as Record<string, unknown>;
    const other = new Store(":memory:");
    expect(importBackup(other, data).reviews).toBe(1);
    expect(importBackup(other, data).reviews).toBe(0);
    expect(other.reviews("me_player")).toEqual([review]);
    delete data.reviews;
    expect(importBackup(other, data).reviews).toBe(0);
    store.close();
    other.close();
  });
});
