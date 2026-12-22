import { Chess } from "chess.js";
import { centipawnLoss, chanceLoss, type Color, judge, opposite } from "../shared/score.js";
import type { Analysis, GameMove, MoveJudgment, PositionEval, SideSummary } from "../shared/types.js";
import type { SearchLimit, SearchResult } from "./engine.js";
import type { ParsedGame } from "./pgn.js";

const LINE_LENGTH = 8;

export interface Searcher {
  name: string;
  newGame(): Promise<void>;
  search(startFen: string, moves: string[], sideToMove: Color, limit: SearchLimit): Promise<SearchResult>;
}

/** Converts a UCI line to SAN and stops at the first move that is not legal. */
export function lineToSan(fen: string, uciMoves: string[], limit = LINE_LENGTH): string[] {
  const chess = new Chess(fen);
  const line: string[] = [];
  for (const uci of uciMoves.slice(0, limit)) {
    try {
      line.push(chess.move(uci).san);
    } catch {
      break;
    }
  }
  return line;
}

/** Positions where the game is over need no engine. */
export function terminalEval(fen: string): PositionEval | null {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) {
    return { score: { type: "mate", winner: opposite(chess.turn()), moves: 0 }, bestUci: null, line: [] };
  }
  if (chess.isStalemate() || chess.isInsufficientMaterial()) {
    return { score: { type: "cp", cp: 0 }, bestUci: null, line: [] };
  }
  return null;
}

export function judgeMoves(moves: GameMove[], evals: PositionEval[]): MoveJudgment[] {
  return moves.map((move, index) => {
    const before = evals[index];
    const after = evals[index + 1];
    if (!before || !after) throw new Error(`missing evaluation for ply ${move.ply}`);
    return {
      ply: move.ply,
      // The engine's own choice is never an error, even if the next search disagrees a little.
      judgment: before.bestUci === move.uci ? null : judge(before.score, after.score, move.color),
      cpLoss: centipawnLoss(before.score, after.score, move.color),
      chanceLoss: chanceLoss(before.score, after.score, move.color),
    };
  });
}

export function summarize(moves: GameMove[], judgments: MoveJudgment[], color: Color): SideSummary {
  const mine = judgments.filter((_, index) => moves[index]?.color === color);
  const count = (kind: MoveJudgment["judgment"]) => mine.filter((move) => move.judgment === kind).length;
  const total = mine.reduce((sum, move) => sum + move.cpLoss, 0);
  return {
    acpl: mine.length > 0 ? Math.round(total / mine.length) : 0,
    inaccuracies: count("inaccuracy"),
    mistakes: count("mistake"),
    blunders: count("blunder"),
  };
}

export async function analyzeGame(
  game: ParsedGame,
  engine: Searcher,
  limit: SearchLimit,
  onProgress: (done: number, total: number) => void = () => undefined,
): Promise<Analysis> {
  const { startFen, moves } = game;
  const fens = [startFen, ...moves.map((move) => move.fenAfter)];
  const uciMoves = moves.map((move) => move.uci);
  const evals: PositionEval[] = [];

  await engine.newGame();
  for (const [index, fen] of fens.entries()) {
    onProgress(index, fens.length);
    const terminal = terminalEval(fen);
    if (terminal) {
      evals.push(terminal);
      continue;
    }
    const sideToMove = fen.split(" ")[1] as Color;
    const result = await engine.search(startFen, uciMoves.slice(0, index), sideToMove, limit);
    evals.push({ score: result.score, bestUci: result.bestUci, line: lineToSan(fen, result.pv) });
  }
  onProgress(fens.length, fens.length);

  const judgments = judgeMoves(moves, evals);
  return {
    engine: engine.name,
    depth: limit.depth,
    createdAt: Date.now(),
    evals,
    moves: judgments,
    white: summarize(moves, judgments, "w"),
    black: summarize(moves, judgments, "b"),
  };
}
