import { createHash } from "node:crypto";
import { Chess } from "chess.js";
import type { Color } from "../shared/score.js";
import type { GameResult, PgnImportResult } from "../shared/types.js";
import { openingName } from "./chesscom.js";
import type { Store, StoredGame } from "./db.js";
import { AppError } from "./errors.js";
import { cleanOpening, type ParsedGame, parseGame } from "./pgn.js";

export const MAX_PGN_GAMES = 500;
/** Names shown when the player was not found. */
const MAX_LISTED = 20;

/** Splits a file with many games: a header line after moves starts the next one, unless it is inside a comment. */
export function splitPgn(text: string): string[] {
  const games: string[] = [];
  let current: string[] = [];
  let inComment = false;
  let hasMoves = false;
  for (const line of text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const isHeader = !inComment && /^\s*\[\w+\s+"/.test(line);
    if (isHeader && hasMoves) {
      games.push(current.join("\n"));
      current = [];
      hasMoves = false;
    }
    current.push(line);
    if (isHeader || !line.trim()) continue;
    hasMoves = true;
    for (const char of line) {
      if (inComment) inComment = char !== "}";
      else if (char === "{") inComment = true;
      else if (char === ";") break;
    }
  }
  if (current.some((line) => line.trim())) games.push(current.join("\n"));
  return games;
}

/** `Last, First` and `First Last` are the same person. */
const nameKey = (name: string) => name.toLowerCase().split(/[\s,]+/).filter(Boolean).sort().join(" ");

/** Address of the game on Chess.com or Lichess, always written the same way. */
function gameUrl(headers: Record<string, string>): string | null {
  for (const value of [headers.Link, headers.Site, headers.GameURL]) {
    const lichess = value?.match(/^https:\/\/lichess\.org\/(\w{8})(?:\w{4}|\/white|\/black)?(?:#\d+)?$/);
    if (lichess) return `https://lichess.org/${lichess[1]}`;
    if (value && /^https:\/\/www\.chess\.com\/[\w/-]+$/.test(value)) return value;
  }
  return null;
}

function resultOf({ headers, moves }: ParsedGame): GameResult | null {
  const { Result: written } = headers;
  if (written === "1-0" || written === "0-1" || written === "1/2-1/2") return written;
  const last = moves.at(-1);
  const board = new Chess(last?.fenAfter);
  if (board.isCheckmate()) return last?.color === "w" ? "1-0" : "0-1";
  return board.isStalemate() || board.isInsufficientMaterial() ? "1/2-1/2" : null;
}

/** Seconds. An unknown month or day counts as the first; without a year, or in the future, it is `now`. */
function endTimeOf(headers: Record<string, string>, now: number): number {
  const date = headers.EndDate ?? headers.UTCDate ?? headers.Date;
  const [, year, month, day] = date?.match(/^(\d{4})\.(\d{2}|\?\?)\.(\d{2}|\?\?)$/) ?? [];
  if (!year) return Math.floor(now / 1000);
  // Noon keeps the same day in almost every time zone when the time is unknown.
  const time = headers.EndDate ? undefined : headers.UTCDate ? headers.UTCTime : undefined;
  const [, hours = "12", minutes = "0", seconds = "0"] = time?.match(/^(\d{2}):(\d{2}):(\d{2})$/) ?? [];
  const part = (value: string | undefined) => Number(value === "??" ? 1 : value);
  const stamp = Date.UTC(Number(year), part(month) - 1, part(day), Number(hours), Number(minutes), Number(seconds));
  return Math.floor(Math.min(stamp, now) / 1000);
}

/** Chess.com's limits, by the time a game of 40 moves would take. */
export function timeClassOf(timeControl: string): string {
  if (/^1\/\d+$/.test(timeControl)) return "daily";
  const [, base, increment] = timeControl.match(/^(?:\d+\/)?(\d+)(?:\+(\d+))?/) ?? [];
  if (!base) return "other";
  const total = Number(base) + 40 * Number(increment ?? 0);
  return total < 180 ? "bullet" : total < 600 ? "blitz" : total < 3600 ? "rapid" : "classical";
}

const ratingOf = (value: string | undefined) => (value && /^\d{2,4}$/.test(value) ? Number(value) : null);
const playerOf = (value: string | undefined) => (value && value !== "?" ? value.trim().slice(0, 100) : "Unknown");

type Side = { side: Color } | { names: string[] };

/** The stored game, or why it cannot be one. */
function convert(pgn: string, owner: string, who: Side, now: number): StoredGame | { rejected: string } | { white: string; black: string } {
  let parsed: ParsedGame;
  let timeControl: string;
  try {
    const { headers } = parseGame(pgn, "-");
    timeControl = /^[\d+/:]{1,40}$/.test(headers.TimeControl ?? "") ? (headers.TimeControl ?? "-") : "-";
    parsed = parseGame(pgn, timeControl);
  } catch {
    return { rejected: "it has a move or text that could not be read" };
  }
  const { headers, moves } = parsed;
  if (headers.Variant && !/^(standard|chess|from position)$/i.test(headers.Variant)) return { rejected: "it is a chess variant" };
  if (moves.length === 0) return { rejected: "it has no moves" };
  const result = resultOf(parsed);
  if (!result) return { rejected: "it has no result: write 1-0, 0-1 or 1/2-1/2 after the last move" };

  const white = playerOf(headers.White);
  const black = playerOf(headers.Black);
  let myColor: Color;
  if ("side" in who) myColor = who.side;
  else {
    const mine = who.names.map(nameKey);
    if (mine.includes(nameKey(white))) myColor = "w";
    else if (mine.includes(nameKey(black))) myColor = "b";
    else return { white, black };
  }
  const winner = result === "1-0" ? "w" : result === "0-1" ? "b" : null;
  const checkmate = new Chess(moves.at(-1)?.fenAfter).isCheckmate();
  // The same game always gets the same id, however the file is formatted.
  const identity = JSON.stringify([
    owner, white, black, headers.UTCDate ?? headers.Date ?? "", parsed.startFen, moves.map((move) => move.uci),
  ]);
  return {
    id: `pgn-${createHash("sha256").update(identity).digest("hex").slice(0, 32)}`,
    source: "pgn",
    username: owner,
    url: gameUrl(headers),
    pgn,
    white,
    black,
    whiteRating: ratingOf(headers.WhiteElo),
    blackRating: ratingOf(headers.BlackElo),
    result,
    myColor,
    outcome: winner === null ? "draw" : winner === myColor ? "win" : "loss",
    endTime: endTimeOf(headers, now),
    timeClass: timeClassOf(timeControl),
    timeControl,
    opening: cleanOpening(headers.Opening) ?? openingName(headers.ECOUrl),
    termination: checkmate ? "checkmate" : /time forfeit/i.test(headers.Termination ?? "") ? "on time" : (headers.Termination ?? null),
  };
}

/** Adds the games of a PGN text. Returns what to tell the player and the new games, newest first. */
export function importPgn(
  store: Store, input: { pgn: string; as: "name" | Color; name?: string | undefined }, now = Date.now(),
): { result: PgnImportResult; added: string[] } {
  const settings = store.settings();
  const owner = settings.username.toLowerCase();
  if (!owner) throw new AppError("no_username", "Enter your Chess.com username first.", 400);
  const texts = splitPgn(input.pgn);
  if (texts.length === 0) throw new AppError("empty_pgn", "There is no game in this text.", 400);
  if (texts.length > MAX_PGN_GAMES) {
    throw new AppError("too_many_games", `Import at most ${MAX_PGN_GAMES} games at a time. This text has ${texts.length}.`, 400);
  }
  const who: Side = input.as === "name"
    ? { names: [input.name ?? "", settings.username, settings.lichessUsername].filter((name) => name.trim()) }
    : { side: input.as };

  const result: PgnImportResult = { added: 0, duplicates: 0, rejected: [], notFound: { count: 0, games: [] } };
  const added: StoredGame[] = [];
  store.transaction(() => {
    texts.forEach((text, index) => {
      const game = convert(text, owner, who, now);
      if ("rejected" in game) result.rejected.push({ game: index + 1, reason: game.rejected });
      else if (!("id" in game)) {
        result.notFound.count++;
        if (result.notFound.games.length < MAX_LISTED) result.notFound.games.push(game);
      } else if (store.addGame(game)) added.push(game);
      else result.duplicates++;
    });
    if (added.length > 0) store.deleteSamples();
  });
  result.added = added.length;
  return { result, added: added.sort((a, b) => b.endTime - a.endTime).map(({ id }) => id) };
}
