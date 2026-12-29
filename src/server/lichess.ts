import { z } from "zod";
import { type StoredGame } from "./db.js";
import { AppError } from "./errors.js";
import { cleanOpening, parseGame } from "./pgn.js";

const API = "https://lichess.org/api/games/user";
/** Lichess refuses earlier dates: it is when the first game was played there. */
const FIRST_GAME = 1_356_998_400_070;

/** Statuses of games that were never really played. */
const NOT_PLAYED = new Set(["created", "started", "aborted", "noStart"]);
/** In the words Chess.com uses, which the rest of the app already understands. */
const ENDINGS: Record<string, string> = {
  mate: "checkmate", resign: "resignation", outoftime: "on time", stalemate: "stalemate", timeout: "abandoned",
  insufficientMaterialClaim: "insufficient material",
};
const TIME_CLASSES: Record<string, string> = { correspondence: "daily", ultraBullet: "bullet" };

const playerSchema = z.object({
  user: z.object({ name: z.string(), id: z.string() }).nullish(),
  rating: z.number().int().nullish(),
  aiLevel: z.number().int().nullish(),
});
const gameSchema = z.object({
  id: z.string().regex(/^\w{1,20}$/),
  variant: z.string(),
  speed: z.string(),
  createdAt: z.number().int(),
  lastMoveAt: z.number().int(),
  status: z.string(),
  players: z.object({ white: playerSchema, black: playerSchema }),
  winner: z.enum(["white", "black"]).nullish(),
  opening: z.object({ name: z.string() }).nullish(),
  clock: z.object({ initial: z.number().int(), increment: z.number().int() }).nullish(),
  daysPerTurn: z.number().int().nullish(),
  pgn: z.string(),
});

export interface LichessOptions {
  userAgent: string;
  fetch?: typeof fetch;
  /** Longest silence before the download is given up. */
  idleMs?: number;
}

const unreachable = (detail: string) => new AppError("api_unreachable", detail, 502);

/** Reads the public games of one player. No account or token is needed. */
export class LichessClient {
  constructor(private readonly options: LichessOptions) {}

  /** Finished games created since that time, in milliseconds, oldest first, as they arrive. */
  async *games(username: string, since: number): AsyncGenerator<unknown> {
    const query = new URLSearchParams({ sort: "dateAsc", pgnInJson: "true", clocks: "true", opening: "true" });
    if (since > FIRST_GAME) query.set("since", String(since));
    const abort = new AbortController();
    const idleMs = this.options.idleMs ?? 60_000;
    let timer = setTimeout(() => abort.abort(), idleMs);
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(), idleMs);
    };
    try {
      const response = await (this.options.fetch ?? fetch)(`${API}/${encodeURIComponent(username)}?${query}`, {
        headers: { "User-Agent": this.options.userAgent, Accept: "application/x-ndjson" },
        signal: abort.signal,
      });
      if (response.status === 404) {
        throw new AppError("player_not_found", "Player not found on Lichess. Check the username.", 404);
      }
      if (response.status === 429) {
        throw new AppError("rate_limited", "Lichess asked us to wait. Try again in a few minutes.", 502);
      }
      if (!response.ok || !response.body) throw unreachable(`Lichess refused the request (HTTP ${response.status}).`);

      const decoder = new TextDecoder();
      let rest = "";
      for await (const chunk of response.body) {
        alive();
        const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) if (line.trim()) yield parseLine(line);
      }
      if (rest.trim()) yield parseLine(rest);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unreachable("The connection to Lichess failed. Games already received were kept.");
    } finally {
      clearTimeout(timer);
      // Also stops the download when the caller leaves early.
      abort.abort();
    }
  }
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw unreachable("Lichess sent an unexpected response.");
  }
}

/** When the game started, in milliseconds. Null when the line is not a game. */
export function createdAt(raw: unknown): number | null {
  const parsed = z.object({ createdAt: z.number().int() }).safeParse(raw);
  return parsed.success ? parsed.data.createdAt : null;
}

const nameOf = (player: z.infer<typeof playerSchema>) =>
  player.user?.name ?? (player.aiLevel ? `Stockfish level ${player.aiLevel}` : "Anonymous");

/** Null for variants, games that were not played and anything that does not parse. */
export function lichessToStoredGame(raw: unknown, account: string, owner: string): StoredGame | null {
  const parsed = gameSchema.safeParse(raw);
  if (!parsed.success) return null;
  const game = parsed.data;
  if (!["standard", "fromPosition"].includes(game.variant) || NOT_PLAYED.has(game.status)) return null;
  const { white, black } = game.players;
  const me = account.toLowerCase();
  const isWhite = white.user?.id.toLowerCase() === me;
  if (!isWhite && black.user?.id.toLowerCase() !== me) return null;

  const timeControl = game.clock ? `${game.clock.initial}+${game.clock.increment}`
    : game.daysPerTurn ? `1/${game.daysPerTurn * 86_400}` : "-";
  try {
    if (parseGame(game.pgn, timeControl).moves.length === 0) return null;
  } catch {
    return null;
  }
  const winner = game.winner === "white" ? "w" : game.winner === "black" ? "b" : null;
  const myColor = isWhite ? "w" : "b";
  return {
    id: `lichess-${game.id}`,
    source: "lichess",
    username: owner.toLowerCase(),
    url: `https://lichess.org/${game.id}`,
    pgn: game.pgn,
    white: nameOf(white),
    black: nameOf(black),
    whiteRating: white.rating ?? null,
    blackRating: black.rating ?? null,
    result: winner === "w" ? "1-0" : winner === "b" ? "0-1" : "1/2-1/2",
    myColor,
    outcome: winner === null ? "draw" : winner === myColor ? "win" : "loss",
    endTime: Math.floor(game.lastMoveAt / 1000),
    timeClass: TIME_CLASSES[game.speed] ?? game.speed,
    timeControl,
    opening: cleanOpening(game.opening?.name),
    termination: ENDINGS[game.status] ?? null,
  };
}
