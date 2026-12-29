import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store } from "../src/server/db.js";
import { Importer } from "../src/server/importer.js";
import { LichessClient, lichessToStoredGame } from "../src/server/lichess.js";
import { ratingSeries } from "../src/server/ratings.js";
import { apiGame, testClient } from "./helpers.js";

const START = Date.UTC(2026, 5, 1);
const DAY = 86_400_000;

function lichessGame(options: { id?: string; day?: number; variant?: string; status?: string; winner?: string | null; moves?: string } = {}) {
  const { id = "abcd1234", day = 0, variant = "standard", status = "mate", winner = "black" } = options;
  const createdAt = START + day * DAY;
  return {
    id, variant, speed: "blitz", createdAt, lastMoveAt: createdAt + 300_000, status,
    players: { white: { user: { name: "Rival", id: "rival" }, rating: 1510 }, black: { user: { name: "Me_Li", id: "me_li" }, rating: 1500 } },
    ...(winner && { winner }),
    opening: { eco: "A00", name: "King's Pawn Game: Fool's Mate" },
    clock: { initial: 180, increment: 2, totalTime: 260 },
    pgn: `[White "Rival"]\n[Black "Me_Li"]\n\n${options.moves ?? "1. f3 { [%clk 0:03:00] } e5 { [%clk 0:03:00] } 2. g4 Qh4#"} 0-1`,
  };
}

/** Sends the text in small pieces, so lines are cut anywhere. `fail` breaks the connection at the end. */
function stream(text: string, { size = 7, fail = false } = {}) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset < bytes.length) return controller.enqueue(bytes.slice(offset, (offset += size)));
      if (fail) controller.error(new Error("connection lost"));
      else controller.close();
    },
  });
}
const lines = (games: object[]) => games.map((game) => `${JSON.stringify(game)}\n`).join("");

let store: Store;
let urls: URL[];
beforeEach(() => {
  urls = [];
  store = new Store(":memory:");
  store.saveSettings({ username: "Me_Player", lichessUsername: "Me_Li" });
});
afterEach(() => store.close());

function importer(respond: () => Response, chessCom: Parameters<typeof testClient>[0] = () => ({ body: { archives: [] } })) {
  const lichess = new LichessClient({
    userAgent: "test-agent",
    fetch: (async (url: string) => {
      urls.push(new URL(url));
      return respond();
    }) as unknown as typeof fetch,
  });
  return new Importer(store, testClient(chessCom).client, lichess);
}

describe("reading a Lichess game", () => {
  it("fills in the same fields as a Chess.com game", () => {
    expect(lichessToStoredGame(lichessGame(), "Me_Li", "Me_Player")).toMatchObject({
      id: "lichess-abcd1234", source: "lichess", username: "me_player", url: "https://lichess.org/abcd1234",
      myColor: "b", outcome: "win", result: "0-1", whiteRating: 1510, timeClass: "blitz", timeControl: "180+2",
      opening: "Kings Pawn Game: Fools Mate", termination: "checkmate", endTime: (START + 300_000) / 1000,
    });
  });

  it("accepts the computer and anonymous players as opponents", () => {
    const game = lichessGame();
    const against = (white: object) =>
      lichessToStoredGame({ ...game, players: { ...game.players, white } }, "me_li", "me_player")?.white;
    expect(against({ aiLevel: 3 })).toBe("Stockfish level 3");
    expect(against({})).toBe("Anonymous");
  });

  it("leaves out variants, unplayed games and games of other people", () => {
    const read = (raw: unknown, account = "me_li") => lichessToStoredGame(raw, account, "me_player");
    expect(read(lichessGame({ variant: "chess960" }))).toBeNull();
    expect(read(lichessGame({ status: "aborted" }))).toBeNull();
    expect(read(lichessGame({ moves: "" }))).toBeNull();
    expect(read(lichessGame(), "someone")).toBeNull();
    expect(read({ nope: 1 })).toBeNull();
    expect(read(lichessGame({ status: "draw", winner: null }))?.outcome).toBe("draw");
  });
});

describe("importing from Lichess", () => {
  it("adds the games to those of Chess.com, from a stream cut anywhere", async () => {
    const chessCom = (url: string) =>
      url.endsWith("/archives")
        ? { body: { archives: ["https://api.chess.com/pub/player/me_player/games/2026/05"] } }
        : { body: { games: [apiGame()] } };
    const body = lines([lichessGame({ id: "aaaa1111" }), lichessGame({ id: "vvvv1111", variant: "atomic" }), lichessGame({ id: "bbbb1111", day: 2 })]);
    const run = importer(() => new Response(stream(body.trimEnd())), chessCom);
    await run.run();
    expect(run.status).toMatchObject({ running: false, newGames: 3, skipped: 1, error: null });
    expect(store.games("me_player").map(({ game }) => game.source).sort()).toEqual(["chesscom", "lichess", "lichess"]);
    expect(urls[0]?.pathname).toBe("/api/games/user/me_li");
    expect(urls[0]?.searchParams.get("sort")).toBe("dateAsc");
    expect(urls[0]?.searchParams.has("since")).toBe(false);
    // Ratings of the two sites are different scales.
    expect(ratingSeries(store.games("me_player").map(({ game }) => game)).map(({ source, points }) => [source, points.length]))
      .toEqual([["lichess", 2], ["chesscom", 1]]);
  });

  it("keeps what arrived before a failure and continues from there", async () => {
    const first = importer(() => new Response(stream(lines([lichessGame({ id: "aaaa1111", day: 100 })]), { fail: true })));
    await first.run();
    expect(first.status).toMatchObject({ newGames: 1 });
    expect(first.status.error).toContain("Lichess failed");

    const again = importer(() => new Response(stream(lines([
      lichessGame({ id: "vvvv1111", day: 90, variant: "atomic" }), lichessGame({ id: "aaaa1111", day: 100 }), lichessGame({ id: "bbbb1111", day: 101 }),
    ]))));
    await again.run();
    expect(Number(urls[1]?.searchParams.get("since"))).toBe(START + 70 * DAY);
    expect(again.status).toMatchObject({ newGames: 1, skipped: 0, error: null });
  });

  it("does not need Chess.com to work, and does not load samples then", async () => {
    const run = importer(() => new Response(stream(lines([lichessGame()]))), () => new Error("offline"));
    await run.run();
    expect(run.status.newGames).toBe(1);
    expect(run.status.error).toContain("Chess.com");
    expect(store.activeUser()).toBe("me_player");
  });

  it.each([[404, "not found on Lichess"], [429, "wait"], [500, "HTTP 500"]])("explains HTTP %i", async (status, text) => {
    const run = importer(() => new Response("", { status }));
    await run.run();
    expect(run.status.error).toContain(text);
    expect(urls).toHaveLength(1);
  });

  it("gives up when nothing arrives", async () => {
    const client = new LichessClient({
      userAgent: "test-agent", idleMs: 20,
      fetch: ((_url: string, init: RequestInit) =>
        new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch,
    });
    await expect(client.games("me_li", 0).next()).rejects.toMatchObject({ code: "api_unreachable" });
  });

  it("asks nothing without a Lichess username", async () => {
    store.saveSettings({ lichessUsername: "" });
    await importer(() => new Response("")).run();
    expect(urls).toHaveLength(0);
  });
});
