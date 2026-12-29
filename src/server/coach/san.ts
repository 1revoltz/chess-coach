import type { Analysis, GameMove } from "../../shared/types.js";

// Bare squares ("e4") are skipped unless numbered: "the pawn on e4" is a place, not a move.
const MOVE =
  /(?<![\w-])(?:O-O-O|O-O|[KQRBNDTC][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBNDTC])?|[a-h][18]=[QRBNDTC]|(?<=\d\.\s?)[a-h][1-8])(?![\w])/g;
// The coach may write in Portuguese: dama, torre, cavalo.
const PORTUGUESE: Record<string, string> = { D: "Q", T: "R", C: "N" };

const normalize = (san: string) => san.replace(/[+#]/g, "").replace(/[DTC]/g, (letter) => PORTUGUESE[letter] ?? letter);

/**
 * Moves written in `text` that are neither in the game, in any engine line nor in `tried`. The coach is told not to
 * invent moves; this is what checks it.
 */
export function findUnverifiedMoves(text: string, moves: GameMove[], analysis: Pick<Analysis, "evals">, tried: string[] = []): string[] {
  const known = new Set(
    [...moves.map((move) => move.san), ...analysis.evals.flatMap((entry) => entry.line), ...tried].map(normalize),
  );
  // "Nd5" for a move recorded as "Nxd5" or "Nbd5" is loose writing, not an invented move.
  const loose = (san: string) => (/^[KQRBN]/.test(san) ? `${san[0]}${san.slice(-2)}` : san);
  const knownLoose = new Set([...known].map(loose));
  const found = [...text.matchAll(MOVE)].map((match) => match[0]);
  return [...new Set(found)].filter((san) => !known.has(normalize(san)) && !knownLoose.has(loose(normalize(san))));
}
