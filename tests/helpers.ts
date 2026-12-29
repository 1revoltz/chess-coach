import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { App } from "../src/server/app.js";
import { ChessComClient } from "../src/server/chesscom.js";
import { type Config, loadConfig, ROOT, toCommand } from "../src/server/config.js";
import { LichessClient } from "../src/server/lichess.js";
import { Store } from "../src/server/db.js";

export const FAKE_ENGINE = path.join(ROOT, "tests", "fixtures", "fake-engine.mjs");

export function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "chess-coach-"));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) };
}

export interface ApiGameOptions {
  uuid?: string;
  white?: string;
  black?: string;
  moves?: string;
  result?: "1-0" | "0-1" | "1/2-1/2";
  endTime?: number;
  rules?: string;
}

/** A game in the shape the Chess.com API returns. */
export function apiGame(options: ApiGameOptions = {}) {
  const { uuid = "game-1", white = "Me_Player", black = "rival", result = "1-0" } = options;
  const moves = options.moves ?? "1. e4 {[%clk 0:09:58]} 1... e5 {[%clk 0:09:55.5]} 2. Nf3 {[%clk 0:09:50]}";
  const codes = { "1-0": ["win", "resigned"], "0-1": ["resigned", "win"], "1/2-1/2": ["agreed", "agreed"] };
  return {
    uuid,
    url: `https://www.chess.com/game/live/${uuid}`,
    pgn: [
      `[White "${white}"]`,
      `[Black "${black}"]`,
      `[Result "${result}"]`,
      `[ECOUrl "https://www.chess.com/openings/Kings-Pawn-Opening-1...e5"]`,
      `[Termination "${white} won by resignation"]`,
      "",
      `${moves} ${result}`,
    ].join("\n"),
    rules: options.rules ?? "chess",
    end_time: options.endTime ?? 1_700_000_000,
    time_class: "rapid",
    time_control: "600",
    white: { username: white, rating: 800, result: codes[result][0] },
    black: { username: black, rating: 810, result: codes[result][1] },
  };
}

export type FakeResponse = { status?: number; body?: unknown; headers?: Record<string, string> } | Error;

export function fakeFetch(respond: (url: string, headers: Record<string, string>) => FakeResponse) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (input: string, init: { headers: Record<string, string> }) => {
    calls.push({ url: input, headers: init.headers });
    const result = respond(input, init.headers);
    if (result instanceof Error) throw result;
    const status = result.status ?? 200;
    return new Response(status === 304 ? null : JSON.stringify(result.body ?? {}), {
      status,
      headers: result.headers ?? {},
    });
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, calls };
}

export function testClient(respond: Parameters<typeof fakeFetch>[0]) {
  const fake = fakeFetch(respond);
  const sleeps: number[] = [];
  const client = new ChessComClient({
    userAgent: "test-agent",
    fetch: fake.fetch,
    sleep: async (ms) => void sleeps.push(ms),
  });
  return { client, calls: fake.calls, sleeps };
}

/** Fails if anything asks Lichess. */
export const noLichess = new LichessClient({ userAgent: "test-agent", fetch: () => Promise.reject(new Error("offline")) });

export function testConfig(dataDir: string, overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), port: 0, dataDir, resolveEngine: () => toCommand(FAKE_ENGINE), ...overrides };
}

export async function startApp(
  overrides: Partial<Config> = {},
  respond: Parameters<typeof fakeFetch>[0] = () => new Error("offline"),
) {
  const temp = tempDir();
  const store = new Store(path.join(temp.dir, "test.sqlite"));
  const config = testConfig(temp.dir, overrides);
  const app = new App({ config, store, client: testClient(respond).client, lichess: noLichess });
  const port = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const request = async (method: string, url: string, body?: unknown) => {
    const response = await fetch(base + url, {
      method,
      ...(method === "GET"
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }),
    });
    // Tests read many different shapes, so the body stays untyped here.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, body: (await response.json()) as any };
  };
  return {
    app,
    config,
    store,
    port,
    base,
    request,
    close: async () => {
      await app.close();
      store.close();
      temp.remove();
    },
  };
}
