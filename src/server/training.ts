import { Chess } from "chess.js";
import { judge } from "../shared/score.js";
import type { Analysis, TrainingPosition, TrainingResult } from "../shared/types.js";
import { lineToSan, terminalEval } from "./analyzer.js";
import type { Config } from "./config.js";
import type { Store, StoredGame } from "./db.js";
import { AppError } from "./errors.js";
import { parseGame } from "./pgn.js";
import { MOVE_TIME_MS, startEngine } from "./queue.js";

const DAY = 86_400_000;
/** Days until a position comes back, by how many times in a row it was solved. */
export const INTERVALS = [0, 1, 3, 7, 21, 60];
/** Right after a miss the position waits a little, so the answer is not just repeated. */
const RETRY_MS = 10 * 60_000;

export class Trainer {
  constructor(
    private readonly store: Store,
    private readonly config: Config,
    private readonly now: () => number = Date.now,
  ) {}

  /** The most overdue position; new ones first come from the most recent games. */
  next(): { position: TrainingPosition | null; total: number } {
    const saved = new Map(this.store.trainingRows().map((row) => [`${row.gameId}/${row.ply}`, row]));
    const all = this.store.games(this.store.activeUser()).flatMap(({ game, analysis }) =>
      analysis ? mistakesOf(game, analysis).map((entry) => ({ game, ...entry })) : [],
    );
    const due = all
      .map((entry) => ({ ...entry, dueAt: saved.get(`${entry.game.id}/${entry.ply}`)?.dueAt ?? 0 }))
      .filter((entry) => entry.dueAt <= this.now())
      // Reviews before new positions; the sort is stable, so new ones keep the newest-game order.
      .sort((a, b) => (a.dueAt || Infinity) - (b.dueAt || Infinity) || 0);
    const first = due[0];
    if (!first) return { position: null, total: all.length };
    const move = parseGame(first.game.pgn, first.game.timeControl).moves[first.ply - 1];
    if (!move) throw new AppError("not_found", "Posição não encontrada.", 404);
    return {
      total: all.length,
      position: {
        gameId: first.game.id,
        ply: first.ply,
        fen: move.fenBefore,
        color: move.color,
        playedSan: move.san,
        judgment: first.judgment,
        opponent: first.game.myColor === "w" ? first.game.black : first.game.white,
        endTime: first.game.endTime,
        dueCount: due.length,
        totalCount: all.length,
      },
    };
  }

  /** Accepts the engine's move, or any other move the engine does not call at least an inaccuracy. */
  async check(gameId: string, ply: number, uci: string): Promise<TrainingResult> {
    const game = this.store.game(gameId);
    const analysis = this.store.analysis(gameId);
    if (!game || !analysis || !mistakesOf(game, analysis).some((entry) => entry.ply === ply)) {
      throw new AppError("not_found", "Posição não encontrada.", 404);
    }
    const parsed = parseGame(game.pgn, game.timeControl);
    const move = parsed.moves[ply - 1];
    const before = analysis.evals[ply - 1];
    if (!move || !before) throw new AppError("not_found", "Posição não encontrada.", 404);

    const chess = new Chess(move.fenBefore);
    let attempt;
    try {
      attempt = chess.move(uci);
    } catch {
      throw new AppError("illegal_move", "Esse lance não é possível nesta posição.", 400);
    }
    const base = { bestSan: before.line[0] ?? "", line: before.line, attemptSan: attempt.san };
    if (attempt.lan === before.bestUci) {
      this.record(gameId, ply, true);
      return { ...base, correct: true, exact: true, attemptScore: before.score };
    }

    let after = attempt.lan === move.uci ? analysis.evals[ply] : terminalEval(chess.fen());
    if (!after) {
      const engine = await startEngine(this.config);
      try {
        const played = [...parsed.moves.slice(0, ply - 1).map((entry) => entry.uci), attempt.lan];
        const result = await engine.search(parsed.startFen, played, chess.turn(), {
          depth: analysis.depth, moveTimeMs: MOVE_TIME_MS,
        });
        after = { score: result.score, bestUci: result.bestUci, line: lineToSan(chess.fen(), result.pv) };
      } finally {
        engine.close();
      }
    }
    const correct = attempt.lan !== move.uci && judge(before.score, after.score, move.color) === null;
    this.record(gameId, ply, correct);
    return { ...base, correct, exact: false, attemptScore: after.score };
  }

  private record(gameId: string, ply: number, correct: boolean) {
    const previous = this.store.trainingRows().find((row) => row.gameId === gameId && row.ply === ply);
    const box = correct ? Math.min((previous?.box ?? 0) + 1, INTERVALS.length - 1) : 0;
    const wait = correct ? (INTERVALS[box] ?? 1) * DAY : RETRY_MS;
    this.store.saveTraining({ gameId, ply, box, dueAt: this.now() + wait });
  }
}

function mistakesOf(game: StoredGame, analysis: Analysis) {
  const parity = game.myColor === "w" ? 1 : 0;
  return analysis.moves.flatMap(({ ply, judgment }) => {
    const mine = (ply % 2 === parity) !== startsWithBlack(game);
    return mine && (judgment === "mistake" || judgment === "blunder") ? [{ ply, judgment }] : [];
  });
}

/** Games from a custom position may start with Black to move. */
const startsWithBlack = (game: StoredGame) => /^\[FEN "[^"]+ b /m.test(game.pgn);
