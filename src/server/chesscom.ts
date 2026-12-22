import { z } from "zod";
import { AppError } from "./errors.js";
import type { StoredGame } from "./db.js";
import { parseGame } from "./pgn.js";

const API = "https://api.chess.com/pub/player";

export const USERNAME_PATTERN = /^[A-Za-z0-9_-]{2,50}$/;

const playerSchema = z.object({ username: z.string(), rating: z.number().int().nullish(), result: z.string() });

const gameSchema = z.object({
  uuid: z.string().regex(/^[\w-]{1,64}$/),
  url: z.string().nullish(),
  pgn: z.string(),
  rules: z.string(),
  end_time: z.number().int(),
  time_class: z.string(),
  time_control: z.string(),
  white: playerSchema,
  black: playerSchema,
});

const archivesSchema = z.object({ archives: z.array(z.string()) });
const monthSchema = z.object({ games: z.array(z.unknown()) });

export interface MonthResponse {
  games: unknown[];
  etag: string | null;
}

export interface ChessComOptions {
  userAgent: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/** Small client for the public API. Callers await each call, so requests are always sequential. */
export class ChessComClient {
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: ChessComOptions) {
    this.fetch = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Months with games, oldest first, as `YYYY/MM`. */
  async months(username: string): Promise<string[]> {
    const response = await this.get(`${API}/${username}/games/archives`);
    const { archives } = parse(archivesSchema, await readJson(response));
    return archives.flatMap((url) => url.match(/\/games\/(\d{4}\/\d{2})$/)?.[1] ?? []).sort();
  }

  /** Null when the month has not changed since `etag`. */
  async month(username: string, month: string, etag: string | null): Promise<MonthResponse | null> {
    const response = await this.get(`${API}/${username}/games/${month}`, etag);
    if (response.status === 304) return null;
    const { games } = parse(monthSchema, await readJson(response));
    return { games, etag: response.headers.get("etag") };
  }

  private async get(url: string, etag: string | null = null): Promise<Response> {
    const headers: Record<string, string> = { "User-Agent": this.options.userAgent, Accept: "application/json" };
    if (etag) headers["If-None-Match"] = etag;
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
      } catch {
        throw new AppError("api_unreachable", "Não consegui acessar o Chess.com. Verifique sua internet.", 502);
      }
      if (response.ok || response.status === 304) return response;
      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt < 3) {
        const retryAfter = Number(response.headers.get("retry-after"));
        await this.sleep(retryAfter > 0 ? Math.min(retryAfter, 60) * 1000 : attempt * 5000);
        continue;
      }
      if (response.status === 404) {
        throw new AppError("player_not_found", "Usuário não encontrado no Chess.com. Confira o nome.", 404);
      }
      if (response.status === 429) {
        throw new AppError("rate_limited", "O Chess.com pediu para esperar. Tente de novo em alguns minutos.", 502);
      }
      throw new AppError("api_unreachable", `O Chess.com recusou o pedido (HTTP ${response.status}).`, 502);
    }
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new AppError("api_unreachable", "O Chess.com enviou uma resposta inesperada.", 502);
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError("api_unreachable", "O Chess.com enviou uma resposta inesperada.", 502);
  return result.data;
}

/** `.../openings/London-System-3...c6-4.e3` becomes `London System`. */
export function openingName(ecoUrl: string | undefined): string | null {
  const slug = ecoUrl?.match(/\/openings\/([^/?#]+)/)?.[1];
  if (!slug) return null;
  const name = slug
    .replace(/-?\d+\.+.*$/, "")
    .replaceAll("-", " ")
    .replace(/[^A-Za-z0-9 '.]/g, "")
    .trim()
    .slice(0, 80);
  return name && name !== "Undefined" ? name : null;
}

/** Null for variants, games without moves and anything that does not parse. */
export function toStoredGame(raw: unknown, username: string): StoredGame | null {
  const parsed = gameSchema.safeParse(raw);
  if (!parsed.success || parsed.data.rules !== "chess") return null;
  const game = parsed.data;
  const me = username.toLowerCase();
  const isWhite = game.white.username.toLowerCase() === me;
  if (!isWhite && game.black.username.toLowerCase() !== me) return null;

  let headers: Record<string, string>;
  try {
    const parsedPgn = parseGame(game.pgn, game.time_control);
    if (parsedPgn.moves.length === 0) return null;
    headers = parsedPgn.headers;
  } catch {
    return null;
  }

  const result = game.white.result === "win" ? "1-0" : game.black.result === "win" ? "0-1" : "1/2-1/2";
  const winner = result === "1-0" ? "w" : result === "0-1" ? "b" : null;
  const myColor = isWhite ? "w" : "b";
  return {
    id: game.uuid,
    source: "chesscom",
    username: me,
    url: game.url?.startsWith("https://www.chess.com/") ? game.url : null,
    pgn: game.pgn,
    white: game.white.username,
    black: game.black.username,
    whiteRating: game.white.rating ?? null,
    blackRating: game.black.rating ?? null,
    result,
    myColor,
    outcome: winner === null ? "draw" : winner === myColor ? "win" : "loss",
    endTime: game.end_time,
    timeClass: game.time_class,
    timeControl: game.time_control,
    opening: openingName(headers.ECOUrl),
    termination: headers.Termination ?? null,
  };
}
