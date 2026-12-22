import type { AnalysisStatus } from "../shared/types.js";
import { analyzeGame } from "./analyzer.js";
import type { Config } from "./config.js";
import type { Store } from "./db.js";
import { UciEngine } from "./engine.js";
import { AppError, errorMessage } from "./errors.js";
import { parseGame } from "./pgn.js";

/** Upper bound per position, so one hard position cannot stall the queue. */
export const MOVE_TIME_MS = 8000;

export function startEngine(config: Config): Promise<UciEngine> {
  const command = config.resolveEngine();
  if (!command) {
    throw new AppError(
      "engine_missing",
      "Não encontrei o Stockfish. Coloque o programa na pasta engines ou defina STOCKFISH_PATH no arquivo .env.",
      503,
    );
  }
  return UciEngine.start(command, { threads: config.threads, hashMb: config.hashMb });
}

/** Analyzes games one by one in the background. The queue lives in memory only. */
export class AnalysisQueue {
  private queue: string[] = [];
  private current: AnalysisStatus["current"] = null;
  private error: string | null = null;
  private engine: UciEngine | null = null;
  private worker: Promise<void> | null = null;
  private generation = 0;

  constructor(
    private readonly store: Store,
    private readonly config: Config,
  ) {}

  status(): AnalysisStatus {
    return { current: this.current, queued: [...this.queue], error: this.error };
  }

  /** `first` puts the game the user is looking at ahead of the backlog. */
  add(gameIds: string[], { first = false } = {}) {
    if (!this.config.resolveEngine()) {
      this.error = "Não encontrei o Stockfish. Veja como instalar em Configurações.";
      return;
    }
    this.error = null;
    const wanted = gameIds.filter((id) => id !== this.current?.gameId);
    const others = this.queue.filter((id) => !wanted.includes(id));
    this.queue = first ? [...wanted, ...others] : [...this.queue, ...wanted.filter((id) => !this.queue.includes(id))];
    this.startWorker();
  }

  cancel() {
    this.queue = [];
    this.generation++;
    this.engine?.close();
  }

  /** Resolves when nothing is left to analyze. */
  async idle() {
    while (this.worker) await this.worker;
  }

  private startWorker() {
    this.worker ??= this.work().finally(() => {
      this.worker = null;
      if (this.queue.length > 0) this.startWorker();
    });
  }

  private async work() {
    try {
      for (let gameId = this.queue.shift(); gameId; gameId = this.queue.shift()) {
        const generation = this.generation;
        try {
          await this.analyze(gameId, generation);
        } catch (error) {
          this.engine?.close();
          this.engine = null;
          if (generation !== this.generation) continue;
          // A broken engine would fail every game the same way, so stop and say so.
          this.error = errorMessage(error);
          this.queue = [];
        }
      }
    } finally {
      this.current = null;
      this.engine?.close();
      this.engine = null;
    }
  }

  private async analyze(gameId: string, generation: number) {
    const game = this.store.game(gameId);
    if (!game) return;
    this.current = { gameId, done: 0, total: 1 };
    this.engine ??= await startEngine(this.config);
    const analysis = await analyzeGame(
      parseGame(game.pgn, game.timeControl),
      this.engine,
      { depth: this.store.settings().depth, moveTimeMs: MOVE_TIME_MS },
      (done, total) => {
        if (generation !== this.generation) throw new AppError("cancelled", "Análise cancelada.");
        this.current = { gameId, done, total };
      },
    );
    // The game may have been removed (samples) or the run cancelled in the meantime.
    if (generation === this.generation && this.store.game(gameId)) this.store.saveAnalysis(gameId, analysis);
  }
}
