import { request as rawRequest } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiGame, startApp } from "./helpers.js";

const respond = (url: string) =>
  url.endsWith("/archives")
    ? { body: { archives: ["https://api.chess.com/pub/player/me_player/games/2026/11"] } }
    : { body: { games: [apiGame({ uuid: "a" }), apiGame({ uuid: "b", endTime: 1_700_000_100 })] } };

let server: Awaited<ReturnType<typeof startApp>>;
beforeEach(async () => {
  server = await startApp({}, respond);
});
afterEach(() => server.close());

const status = (headers: Record<string, string>, method = "GET", path = "/api/status") =>
  new Promise<number | undefined>((resolve, reject) => {
    const request = rawRequest(
      { host: "127.0.0.1", port: server.port, path, method, headers },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    );
    request.on("error", reject);
    request.end(method === "GET" ? undefined : "{}");
  });

describe("local-only access", () => {
  it("listens on the loopback address only", () => {
    expect(server.app.server.address()).toMatchObject({ address: "127.0.0.1" });
  });

  it("rejects other hosts (DNS rebinding)", async () => {
    expect(await status({ Host: `127.0.0.1:${server.port}` })).toBe(200);
    expect(await status({ Host: `localhost:${server.port}` })).toBe(200);
    expect(await status({ Host: "evil.example" })).toBe(403);
    expect(await status({ Host: "127.0.0.1:1" })).toBe(403);
  });

  it("rejects other origins and non-JSON writes", async () => {
    const json = { "Content-Type": "application/json" };
    const post = (headers: Record<string, string>) => status(headers, "POST", "/api/analysis/cancel");
    expect(await post({ ...json, Origin: server.base })).toBe(200);
    expect(await post({ ...json, Origin: "https://evil.example" })).toBe(403);
    expect(await post({ ...json, Origin: "null" })).toBe(403);
    expect(await post({ ...json, "Sec-Fetch-Site": "cross-site" })).toBe(403);
    expect(await post({ "Content-Type": "text/plain" })).toBe(415);
  });

  it("does not serve files outside the board assets", async () => {
    const local = { Host: `127.0.0.1:${server.port}` };
    expect(await status(local, "GET", "/board-assets/pieces/standard.svg")).toBe(200);
    expect(await status(local, "GET", "/board-assets/..%2fpackage.json")).toBe(404);
    expect(await status(local, "GET", "/board-assets/%2e%2e/%2e%2e/package.json")).toBe(404);
  });
});

describe("import, analyze, review", () => {
  it("runs end to end", async () => {
    expect((await server.request("POST", "/api/import")).body.error.code).toBe("no_username");
    expect((await server.request("PUT", "/api/settings", { username: "no spaces!" })).status).toBe(400);
    expect((await server.request("PUT", "/api/settings", { username: "Me_Player", depth: 10 })).status).toBe(200);

    await server.request("POST", "/api/import");
    await expect.poll(async () => (await server.request("GET", "/api/status")).body.import.running).toBe(false);
    await server.app.queue.idle();

    const games = (await server.request("GET", "/api/games")).body;
    expect(games.map((game: { id: string }) => game.id)).toEqual(["b", "a"]);
    expect(games[0].analysis).not.toBeNull();
    expect(games[0]).not.toHaveProperty("pgn");

    const detail = (await server.request("GET", "/api/games/a")).body;
    expect(detail.moves).toHaveLength(3);
    expect(detail.analysis.evals).toHaveLength(4);
    expect(detail.analysis.engine).toBe("Fake Engine");
    expect((await server.request("GET", "/api/games/zzz")).status).toBe(404);
  });

  it("explains a missing Stockfish", async () => {
    const other = await startApp({ resolveEngine: () => null }, respond);
    try {
      await other.request("PUT", "/api/settings", { username: "Me_Player" });
      await other.request("POST", "/api/import");
      await expect.poll(async () => (await other.request("GET", "/api/games")).body.length).toBe(2);
      const { body } = await other.request("POST", "/api/games/a/analyze");
      expect(body.engine.found).toBe(false);
      expect(body.analysis.error).toContain("Stockfish");
    } finally {
      await other.close();
    }
  });
});
