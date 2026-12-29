import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { z } from "zod";
import type { AppStatus, GameDetail, GameSummary, Patterns } from "../shared/types.js";
import { exportBackup, importBackup } from "./backup.js";
import { ChessComClient, USERNAME_PATTERN } from "./chesscom.js";
import { Coach } from "./coach/service.js";
import { type Config, ROOT } from "./config.js";
import { SAMPLE_USER, Store, type StoredGame, toSummary } from "./db.js";
import { AppError, errorMessage } from "./errors.js";
import { Explorer, MAX_TRIED_MOVES } from "./explore.js";
import { annotatedPgn } from "./export.js";
import { assertLocalRequest, Download, readJsonBody, sendDownload, sendFile, sendJson } from "./http.js";
import { Importer } from "./importer.js";
import { LichessClient } from "./lichess.js";
import { buildLog, isoDate, logToCsv } from "./log.js";
import { computePatterns } from "./patterns.js";
import { parseGame } from "./pgn.js";
import { importPgn } from "./pgn-import.js";
import { AnalysisQueue } from "./queue.js";
import { ratingSeries } from "./ratings.js";
import { Trainer } from "./training.js";
import { usageThisMonth } from "./usage.js";

const SMALL_BODY = 64 * 1024;
const PGN_BODY = 5 * 1024 * 1024;
const BACKUP_BODY = 200 * 1024 * 1024;
/** Games analyzed automatically after an import; the rest waits for a click. */
const AUTO_ANALYZE = 10;

const settingsSchema = z.object({
  username: z.string().trim().regex(USERNAME_PATTERN).optional(),
  lichessUsername: z.string().trim().regex(/^(?:[A-Za-z0-9_-]{2,30})?$/).optional(),
  depth: z.number().int().min(8).max(24).optional(),
  coachModel: z.string().trim().regex(/^[A-Za-z0-9][\w.[\]-]{0,79}$/).optional(),
  coachLanguage: z.enum(["en", "pt-BR"]).optional(),
  guessFirst: z.boolean().optional(),
});
const uciSchema = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const trySchema = z.object({
  ply: z.number().int().min(0).max(2000),
  moves: z.array(uciSchema).min(1).max(MAX_TRIED_MOVES),
});
const questionSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  ply: z.number().int().min(1).max(2000).nullish(),
  tried: trySchema.nullish(),
});
const attemptSchema = z.object({
  gameId: z.string().max(64),
  ply: z.number().int().min(1).max(2000),
  uci: uciSchema,
});
const guessSchema = z.object({ plies: z.array(z.number().int().min(1).max(2000)) });
const pgnSchema = z.object({ pgn: z.string().min(1), as: z.enum(["name", "w", "b"]), name: z.string().max(100).optional() });
const batchSchema = z.object({ limit: z.number().int().min(1).max(500) });

export interface AppOptions {
  config: Config;
  store: Store;
  client?: ChessComClient;
  lichess?: LichessClient;
  /** Serves the interface in development instead of `dist/web`. */
  webHandler?: (request: IncomingMessage, response: ServerResponse) => void;
}

type Handler = (context: { params: string[]; body: unknown }) => unknown;

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new AppError("invalid", "Invalid value. Check the fields.", 400);
  return result.data;
}

export class App {
  readonly server: Server;
  readonly queue: AnalysisQueue;
  readonly importer: Importer;
  private readonly coach: Coach;
  private readonly trainer: Trainer;
  private readonly explorer: Explorer;
  private readonly config: Config;
  private readonly store: Store;
  private readonly routes: [method: string, pattern: RegExp, handler: Handler, maxBody?: number][];

  constructor(private readonly options: AppOptions) {
    const { config, store } = options;
    this.config = config;
    this.store = store;
    this.queue = new AnalysisQueue(store, config);
    this.explorer = new Explorer(store, config);
    this.coach = new Coach(store, config, this.explorer);
    this.trainer = new Trainer(store, config);
    this.importer = new Importer(
      store,
      options.client ?? new ChessComClient({ userAgent: config.userAgent }),
      // The contact in the other User-Agent was given for Chess.com only.
      options.lichess ?? new LichessClient({ userAgent: "chess-coach/0.1 (personal local app)" }),
      // Only what just arrived: older games wait for a click.
      (gameIds) => {
        if (gameIds.length > 0) this.queue.add(gameIds.slice(0, AUTO_ANALYZE));
      },
    );
    this.routes = this.buildRoutes();
    this.server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        if (!(error instanceof AppError)) console.error(error);
        if (response.headersSent) return response.destroy();
        sendJson(response, error instanceof AppError ? error.status : 500, {
          error: { code: error instanceof AppError ? error.code : "internal", message: errorMessage(error) },
        });
      });
    });
  }

  listen(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.config.port, "127.0.0.1", () => resolve(this.port()));
    });
  }

  async close() {
    this.queue.cancel();
    await this.queue.idle();
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  private port(): number {
    const address = this.server.address();
    return typeof address === "object" && address ? address.port : this.config.port;
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    assertLocalRequest(request, this.port());
    const url = new URL(request.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/api/")) return this.serveWeb(request, response, url.pathname);
    for (const [method, pattern, handler, maxBody] of this.routes) {
      const match = url.pathname.match(pattern);
      if (!match || method !== request.method) continue;
      const body = method === "GET" ? {} : await readJsonBody(request, maxBody ?? SMALL_BODY);
      const result = await handler({ params: match.slice(1), body });
      if (result instanceof Download) return sendDownload(response, result);
      return sendJson(response, 200, result ?? { ok: true });
    }
    throw new AppError("not_found", "Address not found.", 404);
  }

  private async serveWeb(request: IncomingMessage, response: ServerResponse, pathname: string) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      throw new AppError("not_found", "Address not found.", 404);
    }
    const boardPrefix = "/board-assets/";
    if (pathname.startsWith(boardPrefix)) {
      const root = path.join(ROOT, "node_modules", "cm-chessboard", "assets");
      if (await sendFile(response, root, pathname.slice(boardPrefix.length))) return;
    } else if (this.options.webHandler) {
      return this.options.webHandler(request, response);
    } else if (await sendFile(response, path.join(ROOT, "dist", "web"), pathname === "/" ? "index.html" : pathname)) {
      return;
    }
    throw new AppError("not_found", "File not found. Did you run npm run build?", 404);
  }

  private buildRoutes(): typeof this.routes {
    const id = "([\\w-]{1,64})";
    return [
      ["GET", /^\/api\/status$/, () => this.status()],
      ["PUT", /^\/api\/settings$/, ({ body }) => {
        this.store.saveSettings(parseBody(settingsSchema, body));
        return this.status();
      }],
      ["POST", /^\/api\/import$/, () => {
        if (!this.store.settings().username) {
          throw new AppError("no_username", "Enter your Chess.com username first.", 400);
        }
        void this.importer.run();
        return this.status();
      }],
      ["POST", /^\/api\/pgn$/, ({ body }) => {
        const { result, added } = importPgn(this.store, parseBody(pgnSchema, body));
        if (added.length > 0) this.queue.add(added.slice(0, AUTO_ANALYZE));
        return result;
      }, PGN_BODY],
      ["GET", /^\/api\/games$/, () => this.games()],
      ["GET", new RegExp(`^/api/games/${id}$`), ({ params }) => this.detail(params[0] ?? "")],
      ["POST", new RegExp(`^/api/games/${id}/analyze$`), ({ params }) => {
        this.queue.add([this.game(params[0] ?? "").id], { first: true });
        return this.status();
      }],
      ["GET", new RegExp(`^/api/games/${id}/pgn$`), ({ params }) => {
        const game = this.game(params[0] ?? "");
        const analysis = this.store.analysis(game.id);
        if (!analysis) throw new AppError("not_analyzed", "Analyze the game before copying it.", 409);
        return { pgn: annotatedPgn(game, parseGame(game.pgn, game.timeControl), analysis) };
      }],
      ["POST", new RegExp(`^/api/games/${id}/guess$`), ({ params, body }) =>
        this.guess(this.game(params[0] ?? ""), parseBody(guessSchema, body).plies)],
      ["POST", new RegExp(`^/api/games/${id}/remove$`), ({ params }) => this.remove(this.game(params[0] ?? ""))],
      ["POST", new RegExp(`^/api/games/${id}/try$`), ({ params, body }) => {
        const { ply, moves } = parseBody(trySchema, body);
        return this.explorer.tryMoves(this.game(params[0] ?? ""), ply, moves);
      }],
      ["POST", new RegExp(`^/api/games/${id}/coach$`), ({ params }) => this.coach.createLesson(this.game(params[0] ?? ""))],
      ["POST", new RegExp(`^/api/games/${id}/coach/messages$`), ({ params, body }) => {
        const { question, ply, tried } = parseBody(questionSchema, body);
        return this.coach.reply(this.game(params[0] ?? ""), question, ply ?? null, tried ?? null);
      }],
      ["POST", /^\/api\/analysis$/, ({ body }) => {
        const { limit } = parseBody(batchSchema, body);
        this.queue.add(this.store.unanalyzed(this.store.activeUser(), limit));
        return this.status();
      }],
      ["POST", /^\/api\/analysis\/cancel$/, () => {
        this.queue.cancel();
        return this.status();
      }],
      ["GET", /^\/api\/patterns$/, () => this.patterns()],
      ["GET", /^\/api\/ratings$/, () => ratingSeries(this.store.games(this.store.activeUser()).map(({ game }) => game))],
      ["GET", /^\/api\/usage$/, () => usageThisMonth(this.store)],
      ["GET", /^\/api\/reviews$/, () => this.coach.reviewStatus()],
      ["POST", /^\/api\/reviews$/, () => this.coach.createReview()],
      ["GET", /^\/api\/log$/, () => buildLog(this.store)],
      ["GET", /^\/api\/log\.csv$/, () => new Download(
        `chess-coach-log-${isoDate(Date.now() / 1000)}.csv`, "text/csv; charset=utf-8", logToCsv(buildLog(this.store)),
      )],
      ["GET", /^\/api\/training$/, () => this.trainer.next()],
      ["POST", /^\/api\/training$/, ({ body }) => {
        const { gameId, ply, uci } = parseBody(attemptSchema, body);
        return this.trainer.check(gameId, ply, uci);
      }],
      ["GET", /^\/api\/backup$/, () => exportBackup(this.store)],
      ["POST", /^\/api\/backup$/, ({ body }) => importBackup(this.store, body), BACKUP_BODY],
    ];
  }

  private game(id: string): StoredGame {
    const game = this.store.game(id);
    if (!game) throw new AppError("not_found", "Game not found.", 404);
    return game;
  }

  /** Only games from a PGN: the others would come back with the next import. */
  private remove(game: StoredGame) {
    if (game.source !== "pgn") throw new AppError("invalid", "Only games imported from a PGN can be removed.", 400);
    if (this.coach.isBusy(game.id)) throw new AppError("busy", "The coach is answering about this game. Wait for it to finish.", 409);
    this.store.deleteGame(game.id);
  }

  private guess(game: StoredGame, input: number[]) {
    if (!this.store.analysis(game.id)) throw new AppError("not_analyzed", "This game has not been analyzed yet.", 409);
    const plies = [...new Set(input)].sort((a, b) => a - b);
    const { moves } = parseGame(game.pgn, game.timeControl);
    if (!plies.every((ply) => moves[ply - 1]?.color === game.myColor)) {
      throw new AppError("invalid", "Only your own moves can be marked.", 400);
    }
    if (!this.store.addGuess(game.id, { createdAt: Date.now(), plies })) {
      throw new AppError("already_guessed", "This game already has your guesses. Reload the page.", 409);
    }
  }

  private status(): AppStatus {
    const engine = this.config.resolveEngine();
    const coach = this.config.resolveClaude();
    return {
      settings: this.store.settings(),
      engine: { found: engine !== null, path: engine?.display ?? null },
      coach: { found: coach !== null, path: coach?.display ?? null, simulated: this.config.simulatedCoach },
      usingSamples: this.store.activeUser() === SAMPLE_USER,
      import: this.importer.status,
      analysis: this.queue.status(),
    };
  }

  private patterns(): Patterns {
    const games = this.store.games(this.store.activeUser());
    return computePatterns(games.flatMap(({ game, analysis }) => (analysis ? [{ game, analysis }] : [])));
  }

  private games(): GameSummary[] {
    return this.store
      .games(this.store.activeUser())
      .map(({ game, analysis, hasLesson }) => toSummary(game, analysis, hasLesson));
  }

  private detail(id: string): GameDetail {
    const game = this.game(id);
    const analysis = this.store.analysis(id);
    const lesson = this.store.lesson(id);
    const { startFen, moves } = parseGame(game.pgn, game.timeControl);
    return {
      game: toSummary(game, analysis, lesson !== null),
      startFen,
      moves,
      analysis,
      guess: this.store.guess(id),
      lesson: lesson?.lesson ?? null,
      messages: this.store.messages(id),
      usage: this.store.gameUsage(id),
      coachBusy: this.coach.isBusy(id),
    };
  }
}
