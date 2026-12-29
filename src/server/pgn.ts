import { Chess } from "chess.js";
import type { Color } from "../shared/score.js";
import type { GameMove, Phase } from "../shared/types.js";

export interface ParsedGame {
  headers: Record<string, string>;
  startFen: string;
  moves: GameMove[];
}

/** An opening name from outside, without the apostrophes Chess.com leaves out, so both sites group together. */
export function cleanOpening(name: string | undefined): string | null {
  const clean = name?.replace(/['’]/g, "").replace(/[^\p{L}\p{N} .:,()-]/gu, "").trim().slice(0, 80);
  return clean || null;
}

export function parseClock(comment: string | undefined): number | null {
  const match = comment?.match(/\[%clk\s+(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/);
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

export function formatClock(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const h = Math.floor(tenths / 36000);
  const m = Math.floor((tenths % 36000) / 600);
  const s = (tenths % 600) / 10;
  const [whole, fraction] = String(s).split(".");
  return `${h}:${String(m).padStart(2, "0")}:${(whole ?? "0").padStart(2, "0")}${fraction ? `.${fraction}` : ""}`;
}

/** `600` or `180+2`. Daily controls (`1/86400`) have no usable per-move clock. */
export function parseTimeControl(value: string): { base: number; increment: number } | null {
  const match = value.match(/^(\d+)(?:\+(\d+))?$/);
  return match ? { base: Number(match[1]), increment: Number(match[2] ?? 0) } : null;
}

/** Opening: first 10 moves. Endgame: at most six pieces besides kings and pawns. */
export function phaseOf(fen: string, ply: number): Phase {
  const pieces = (fen.split(" ")[0] ?? "").match(/[nbrq]/gi)?.length ?? 0;
  if (pieces <= 6) return "endgame";
  return ply <= 20 ? "opening" : "middlegame";
}

export function parseGame(pgn: string, timeControl: string): ParsedGame {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const comments = new Map(chess.getComments().map((entry) => [entry.fen, entry.comment]));
  const history = chess.history({ verbose: true });
  const control = parseTimeControl(timeControl);
  const lastClock: Record<Color, number | null> = { w: control?.base ?? null, b: control?.base ?? null };

  const moves = history.map((move, index): GameMove => {
    const clock = parseClock(comments.get(move.after));
    const previous = lastClock[move.color];
    let spent: number | null = null;
    if (control && clock !== null && previous !== null) {
      spent = Math.max(0, Math.round((previous - clock + control.increment) * 10) / 10);
    }
    lastClock[move.color] = clock;
    return {
      ply: index + 1,
      color: move.color,
      san: move.san,
      uci: move.lan,
      fenBefore: move.before,
      fenAfter: move.after,
      clock,
      spent,
      phase: phaseOf(move.before, index + 1),
    };
  });

  return {
    headers: chess.getHeaders(),
    startFen: history[0]?.before ?? chess.fen(),
    moves,
  };
}

/** `12...Nf6` style label for a ply. */
export const moveLabel = (ply: number, san: string): string =>
  `${Math.ceil(ply / 2)}${ply % 2 === 1 ? "." : "..."}${san}`;
