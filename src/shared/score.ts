/**
 * Evaluation math shared by the server and the browser.
 *
 * Thresholds and formulas follow Lichess (scalachess `WinPercent`, lila `Advice` and
 * `AccuracyCP`): judgments come from the drop in winning chances, not from raw centipawns.
 */

export type Color = "w" | "b";

/** Always from White's point of view. `moves: 0` means checkmate is on the board. */
export type Score = { type: "cp"; cp: number } | { type: "mate"; winner: Color; moves: number };

export type Judgment = "inaccuracy" | "mistake" | "blunder";

const CP_CEILING = 1000;

export const opposite = (color: Color): Color => (color === "w" ? "b" : "w");

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

/** Centipawns from `pov`, capped at +-1000; a forced mate counts as the cap. */
export function cappedCp(score: Score, pov: Color): number {
  const white =
    score.type === "cp" ? clamp(score.cp, CP_CEILING) : score.winner === "w" ? CP_CEILING : -CP_CEILING;
  return pov === "w" ? white : -white || 0;
}

/** Winning chances in [-1, 1] from `pov`. */
export function winningChances(score: Score, pov: Color): number {
  return 2 / (1 + Math.exp(-0.00368208 * cappedCp(score, pov))) - 1;
}

/** Centipawns lost by the mover, never negative. */
export function centipawnLoss(before: Score, after: Score, mover: Color): number {
  return Math.max(0, cappedCp(before, mover) - cappedCp(after, mover));
}

/** Drop in winning chances for the mover, never negative (0 to 2). */
export function chanceLoss(before: Score, after: Score, mover: Color): number {
  return Math.max(0, winningChances(before, mover) - winningChances(after, mover));
}

export function judge(before: Score, after: Score, mover: Color): Judgment | null {
  if (before.type === "cp" && after.type === "cp") {
    const loss = chanceLoss(before, after, mover);
    if (loss >= 0.3) return "blunder";
    if (loss >= 0.2) return "mistake";
    if (loss >= 0.1) return "inaccuracy";
    return null;
  }
  // The mover walked into a forced mate that was not there before.
  if (before.type === "cp" && after.type === "mate" && after.winner !== mover) {
    const cp = rawCp(before, mover);
    if (cp < -999) return "inaccuracy";
    if (cp < -700) return "mistake";
    return "blunder";
  }
  // The mover had a forced mate and let it go.
  if (before.type === "mate" && before.winner === mover && !(after.type === "mate" && after.winner === mover)) {
    const cp = after.type === "cp" ? rawCp(after, mover) : 0;
    if (cp > 999) return "inaccuracy";
    if (cp > 700) return "mistake";
    return "blunder";
  }
  return null;
}

function rawCp(score: { cp: number }, pov: Color): number {
  return pov === "w" ? score.cp : -score.cp;
}

/** Human-readable score from White's point of view: `+1.35`, `-0.20`, `M3`, `-M2`. */
export function formatScore(score: Score): string {
  if (score.type === "mate") {
    if (score.moves === 0) return score.winner === "w" ? "1-0" : "0-1";
    return `${score.winner === "b" ? "-" : ""}M${score.moves}`;
  }
  const pawns = score.cp / 100;
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(2)}`;
}

/** `[%eval]` payload, White's point of view. Checkmate on the board has no eval, like Lichess. */
export function evalTag(score: Score): string | null {
  if (score.type === "cp") return (score.cp / 100).toFixed(2);
  if (score.moves === 0) return null;
  return `#${score.winner === "b" ? "-" : ""}${score.moves}`;
}
