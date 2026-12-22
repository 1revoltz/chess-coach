import type { Color } from "./score.js";
import type { GameMove, MoveJudgment } from "./types.js";

/** Moves the player may mark before seeing the analysis. */
export const MAX_GUESSES = 3;

export interface GuessResult {
  /** Marked, and a mistake or a blunder. */
  found: number[];
  /** Marked, and an inaccuracy. */
  small: number[];
  /** Marked, but the engine sees no error. */
  fine: number[];
  /** Mistakes and blunders that were not marked. */
  missed: number[];
}

/** Compares the marked moves with the engine's judgment of the player's own moves. */
export function compareGuesses(plies: number[], moves: GameMove[], judged: MoveJudgment[], me: Color): GuessResult {
  const judgmentOf = (ply: number) => judged[ply - 1]?.judgment ?? null;
  const isError = (ply: number) => judgmentOf(ply) === "mistake" || judgmentOf(ply) === "blunder";
  const marked = [...plies].sort((a, b) => a - b);
  return {
    found: marked.filter(isError),
    small: marked.filter((ply) => judgmentOf(ply) === "inaccuracy"),
    fine: marked.filter((ply) => judgmentOf(ply) === null),
    missed: moves.filter(({ ply, color }) => color === me && isError(ply) && !plies.includes(ply)).map(({ ply }) => ply),
  };
}
