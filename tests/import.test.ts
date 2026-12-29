import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toStoredGame } from "../src/server/chesscom.js";
import { SAMPLE_USER, Store } from "../src/server/db.js";
import { Importer, isMonthClosed } from "../src/server/importer.js";
import { apiGame, type FakeResponse, noLichess, testClient } from "./helpers.js";

const NOW = Date.UTC(2026, 11, 15);
const API = "https://api.chess.com/pub/player/me_player";
let store: Store;

beforeEach(() => {
  store = new Store(":memory:");
  store.saveSettings({ username: "Me_Player" });
});
afterEach(() => store.close());

const setup = (respond: (url: string, headers: Record<string, string>) => FakeResponse) => {
  const fake = testClient(respond);
  return { ...fake, importer: new Importer(store, fake.client, noLichess, undefined, () => NOW) };
};

const twoMonths = (url: string): FakeResponse => {
  if (url.endsWith("/archives")) return { body: { archives: [`${API}/games/2026/11`, `${API}/games/2026/12`] } };
  const month = url.slice(-2);
  return { body: { games: [apiGame({ uuid: `game-${month}` })] }, headers: { etag: `"${month}"` } };
};

describe("importer", () => {
  it("imports every month, newest first, with an identifiable User-Agent", async () => {
    const { importer, calls } = setup(twoMonths);
    await importer.run();
    expect(importer.status).toMatchObject({ running: false, newGames: 2, monthsDone: 2, error: null });
    expect(calls.map((call) => call.url)).toEqual([
      `${API}/games/archives`, `${API}/games/2026/12`, `${API}/games/2026/11`,
    ]);
    expect(calls.every((call) => call.headers["User-Agent"] === "test-agent")).toBe(true);
  });

  it("never asks again for closed months and sends the ETag for the current one", async () => {
    await setup(twoMonths).importer.run();
    const second = setup((url) => (url.endsWith("/archives") ? twoMonths(url) : { status: 304 }));
    await second.importer.run();
    expect(second.calls.map((call) => call.url)).toEqual([`${API}/games/archives`, `${API}/games/2026/12`]);
    expect(second.calls[1]?.headers["If-None-Match"]).toBe('"12"');
    expect(second.importer.status).toMatchObject({ newGames: 0, error: null });
    expect(store.month("me_player", "2026/12")?.etag).toBe('"12"');
  });

  it("skips variants and broken games but keeps the rest", async () => {
    const { importer } = setup((url) =>
      url.endsWith("/archives")
        ? twoMonths(url)
        : { body: { games: [apiGame({ rules: "chess960" }), { nope: 1 }, apiGame({ uuid: "ok" })] } },
    );
    await importer.run();
    expect(importer.status).toMatchObject({ newGames: 1, skipped: 4 });
  });

  it("falls back to samples when the API is unreachable, then drops them after a real import", async () => {
    const offline = setup(() => new Error("offline"));
    await offline.importer.run();
    expect(offline.importer.status.error).toContain("Chess.com");
    expect(offline.importer.status.message).toContain("Sample games");
    expect(store.activeUser()).toBe(SAMPLE_USER);
    expect(store.countGames(SAMPLE_USER)).toBeGreaterThanOrEqual(5);

    await setup(twoMonths).importer.run();
    expect(store.activeUser()).toBe("me_player");
    expect(store.countGames(SAMPLE_USER)).toBe(0);
  });

  it("reports only the games that are new, newest first", async () => {
    const finished: string[][] = [];
    const run = (respond: Parameters<typeof setup>[0]) =>
      new Importer(store, testClient(respond).client, noLichess, (ids) => finished.push(ids), () => NOW).run();
    const november = (url: string): FakeResponse =>
      url.endsWith("/archives") ? { body: { archives: [`${API}/games/2026/11`] } }
        : { body: { games: [apiGame({ uuid: "old", endTime: 1 }), apiGame({ uuid: "new", endTime: 2 })] } };
    await run(november);
    await run(november);
    await run(() => new Error("offline"));
    // None of these games was analyzed, and still only the first import has something to analyze.
    expect(finished).toEqual([["new", "old"], [], []]);
  });

  it("keeps real games when a later import fails", async () => {
    await setup(twoMonths).importer.run();
    await setup(() => ({ status: 403 })).importer.run();
    expect(store.countGames("me_player")).toBe(2);
    expect(store.countGames(SAMPLE_USER)).toBe(0);
  });

  it("reports an unknown player without loading samples", async () => {
    const { importer } = setup(() => ({ status: 404 }));
    await importer.run();
    expect(importer.status.error).toContain("not found");
    expect(store.countGames(SAMPLE_USER)).toBe(0);
  });

  it("waits when rate limited", async () => {
    let first = true;
    const { importer, sleeps } = setup((url) => {
      if (first) {
        first = false;
        return { status: 429, headers: { "retry-after": "7" } };
      }
      return twoMonths(url);
    });
    await importer.run();
    expect(sleeps).toEqual([7000]);
    expect(importer.status.newGames).toBe(2);
  });
});

it("knows when a month is closed", () => {
  expect(isMonthClosed("2026/11", Date.UTC(2026, 11, 1, 12))).toBe(false);
  expect(isMonthClosed("2026/11", Date.UTC(2026, 11, 3))).toBe(true);
  expect(isMonthClosed("2026/12", Date.UTC(2026, 11, 31))).toBe(false);
});

it("reads the result from the player's side", () => {
  const asBlack = toStoredGame(apiGame({ white: "rival", black: "me_player", result: "1-0" }), "Me_Player");
  expect(asBlack).toMatchObject({ myColor: "b", outcome: "loss", opening: "Kings Pawn Opening" });
  expect(toStoredGame(apiGame({ result: "1/2-1/2" }), "me_player")?.outcome).toBe("draw");
  expect(toStoredGame(apiGame(), "someone_else")).toBeNull();
});
