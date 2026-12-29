import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { toStoredGame } from "../src/server/chesscom.js";
import { parseReply } from "../src/server/coach/claude.js";
import { ROOT, toCommand } from "../src/server/config.js";
import { type StoredGame, Store } from "../src/server/db.js";
import { ratingSeries } from "../src/server/ratings.js";
import { usageThisMonth } from "../src/server/usage.js";
import type { Analysis } from "../src/shared/types.js";
import { apiGame, startApp, tempDir } from "./helpers.js";

const FAKE_CLAUDE = toCommand(path.join(ROOT, "tools", "fake-claude.mjs"));

function game(changes: Partial<StoredGame>): StoredGame {
  const stored = toStoredGame(apiGame(), "me_player");
  if (!stored) throw new Error("fixture did not parse");
  return { ...stored, ...changes };
}

describe("rating series", () => {
  it("keeps time classes apart, oldest first, with my side's rating", () => {
    const series = ratingSeries([
      game({ id: "d", timeClass: "rapid", myColor: "b", whiteRating: 900, blackRating: 820 }),
      game({ id: "c", timeClass: "blitz", myColor: "w", whiteRating: 500, blackRating: 510 }),
      game({ id: "b", timeClass: "rapid", myColor: "w", whiteRating: null, blackRating: 700 }),
      game({ id: "a", timeClass: "rapid", myColor: "w", whiteRating: 800, blackRating: 700 }),
    ]);
    expect(series.map(({ timeClass, points }) => [timeClass, points.map(({ gameId, rating }) => [gameId, rating])])).toEqual([
      ["rapid", [["a", 800], ["d", 820]]],
      ["blitz", [["c", 500]]],
    ]);
    expect(ratingSeries([])).toEqual([]);
  });
});

describe("coach usage", () => {
  let server: Awaited<ReturnType<typeof startApp>> | undefined;
  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_MODE;
    await server?.close();
  });
  const start = async (simulatedCoach: boolean) => {
    server = await startApp({ resolveClaude: () => FAKE_CLAUDE, simulatedCoach });
    server.store.saveSettings({ username: "me_player" });
    server.store.addGame(game({ id: "g" }));
    const side = { acpl: 0, inaccuracies: 0, mistakes: 0, blunders: 0 };
    const analysis: Analysis = {
      engine: "test", depth: 1, createdAt: 0, white: side, black: side,
      evals: Array.from({ length: 4 }, () => ({ score: { type: "cp" as const, cp: 0 }, bestUci: null, line: [] })),
      moves: [1, 2, 3].map((ply) => ({ ply, judgment: null, cpLoss: 0, chanceLoss: 0 })),
    };
    server.store.saveAnalysis("g", analysis);
    return server;
  };

  it("reads the tokens, and does not lose an answer over a strange usage", () => {
    const reply = (usage: unknown) => parseReply(JSON.stringify({ type: "result", result: "ok", usage }));
    expect(reply({ input_tokens: 2, cache_creation_input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 }).usage)
      .toEqual({ input: 17, output: 7 });
    expect(reply("strange")).toMatchObject({ text: "ok", usage: null });
    expect(reply(undefined).usage).toBeNull();
  });

  it("records lessons and questions per game and per month", async () => {
    const { request, store } = await start(false);
    expect((await request("GET", "/api/games/g")).body.usage).toBeNull();
    expect((await request("POST", "/api/games/g/coach")).status).toBe(200);
    expect((await request("POST", "/api/games/g/coach/messages", { question: "Why?" })).status).toBe(200);
    expect((await request("GET", "/api/games/g")).body.usage).toEqual({ calls: 2, input: 2000, output: 400 });
    expect((await request("GET", "/api/usage")).body.kinds).toEqual([
      { kind: "lesson", calls: 1, input: 1000, output: 200 },
      { kind: "question", calls: 1, input: 1000, output: 200 },
    ]);
    const nextMonth = new Date();
    nextMonth.setMonth(nextMonth.getMonth() + 1, 1);
    expect(usageThisMonth(store, nextMonth).kinds).toEqual([]);
  });

  it("records nothing for failed or simulated calls", async () => {
    const { request, store } = await start(true);
    expect((await request("POST", "/api/games/g/coach")).status).toBe(200);
    expect(store.gameUsage("g")).toBeNull();
    process.env.FAKE_CLAUDE_MODE = "limit";
    expect((await request("POST", "/api/games/g/coach")).status).toBe(429);
    expect(store.gameUsage("g")).toBeNull();
  });
});

it("adds the Lichess table to a database from the previous version, keeping its games", () => {
  const { dir, remove } = tempDir();
  const file = path.join(dir, "old.sqlite");
  let store = new Store(file);
  const own = game({ id: "kept" });
  store.addGame(own);
  store.db.exec("DROP TABLE lichess_sync; DROP INDEX games_by_url; PRAGMA user_version = 4;");
  store.close();
  store = new Store(file);
  expect(store.game("kept")).toEqual(own);
  expect(store.lichessSince("me_player", "me_li")).toBe(0);
  store.close();
  remove();
});

it("adds the usage table to a database from the previous version, keeping its data", () => {
  const temp = tempDir();
  const file = path.join(temp.dir, "old.sqlite");
  let store = new Store(file);
  store.saveSettings({ username: "me_player" });
  store.db.exec("DROP TABLE coach_usage; DROP TABLE lichess_sync; DROP INDEX games_by_url; PRAGMA user_version = 3;");
  store.close();
  store = new Store(file);
  expect(store.settings().username).toBe("me_player");
  store.addUsage({ createdAt: 1, kind: "review", gameId: null, input: 1, output: 1 });
  expect(store.usageSince(0)).toEqual([{ kind: "review", calls: 1, input: 1, output: 1 }]);
  store.close();
  temp.remove();
});
