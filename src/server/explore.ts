import { Chess } from "chess.js";
import { judge } from "../shared/score.js";
import type { PositionEval, TryResult } from "../shared/types.js";
import { lineToSan, terminalEval } from "./analyzer.js";
import type { Config } from "./config.js";
import type { Store, StoredGame } from "./db.js";
import { AppError } from "./errors.js";
import { parseGame } from "./pgn.js";
import { MOVE_TIME_MS, startEngine } from "./queue.js";

/** Longest line that can be tried from a game position. */
export const MAX_TRIED_MOVES = 40;
const CACHE_SIZE = 200;

/** Evaluates the position after `played`, with an engine that lives only for this search. */
export async function evaluateLive(config: Config, startFen: string, played: string[], fen: string, depth: number): Promise<PositionEval> {
  const terminal = terminalEval(fen);
  if (terminal) return terminal;
  const engine = await startEngine(config);
  try {
    const result = await engine.search(startFen, played, new Chess(fen).turn(), { depth, moveTimeMs: MOVE_TIME_MS });
    return { score: result.score, bestUci: result.bestUci, line: lineToSan(fen, result.pv) };
  } finally {
    engine.close();
  }
}

/** Evaluates moves the player tries on the board. Nothing is saved. */
export class Explorer {
  /** Each new move needs the evaluation of the position before it, which was just computed. */
  private readonly cache = new Map<string, PositionEval>();

  constructor(
    private readonly store: Store,
    private readonly config: Config,
  ) {}

  /** `ply` is how many moves of the game come before `tried`. The last tried move is the one judged. */
  async tryMoves(game: StoredGame, ply: number, tried: string[]): Promise<TryResult> {
    const analysis = this.store.analysis(game.id);
    if (!analysis) throw new AppError("not_analyzed", "Analyze the game before trying moves.", 409);
    const { startFen, moves } = parseGame(game.pgn, game.timeControl);
    const fen = ply === 0 ? startFen : moves[ply - 1]?.fenAfter;
    if (!fen) throw new AppError("invalid", "The game does not have that move.", 400);

    const chess = new Chess(fen);
    const line = tried.map((uci) => {
      try {
        return chess.move(uci);
      } catch {
        throw new AppError("illegal_move", "That move is not legal in this position.", 400);
      }
    });
    const last = line.at(-1);
    if (!last) throw new AppError("invalid", "No move to try.", 400);

    const prefix = moves.slice(0, ply).map((move) => move.uci);
    const evaluate = async (count: number, position: string) => {
      const steps = line.slice(0, count).map((move) => move.lan);
      const saved = steps.every((uci, index) => moves[ply + index]?.uci === uci) ? analysis.evals[ply + count] : undefined;
      if (saved) return saved;
      const played = [...prefix, ...steps];
      const key = [analysis.depth, startFen, ...played].join(" ");
      const result = this.cache.get(key) ?? await evaluateLive(this.config, startFen, played, position, analysis.depth);
      this.cache.set(key, result);
      const oldest = this.cache.keys().next().value;
      if (this.cache.size > CACHE_SIZE && oldest !== undefined) this.cache.delete(oldest);
      return result;
    };
    const before = await evaluate(line.length - 1, last.before);
    const after = await evaluate(line.length, last.after);
    return {
      san: last.san,
      before: before.score,
      after: after.score,
      // The engine's own choice is never an error, as in the analysis.
      judgment: before.bestUci === last.lan ? null : judge(before.score, after.score, last.color),
      bestSan: before.line[0] ?? null,
      replyUci: after.bestUci,
      line: after.line,
    };
  }
}
