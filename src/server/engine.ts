import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { type Color, opposite, type Score } from "../shared/score.js";
import type { Command } from "./config.js";
import { AppError } from "./errors.js";

export interface EngineOptions {
  threads: number;
  hashMb: number;
  /** Extra time after the search limit before the engine is considered stuck. */
  graceMs?: number;
}

export interface SearchResult {
  score: Score;
  bestUci: string | null;
  pv: string[];
}

export interface SearchLimit {
  depth: number;
  moveTimeMs: number;
}

/** Reads one `info` line. Bound scores and lines without a PV are not final, so they are ignored. */
export function parseInfo(line: string, sideToMove: Color): { score: Score; pv: string[] } | null {
  if (!line.startsWith("info ") || /\b(lower|upper)bound\b/.test(line)) return null;
  const scoreMatch = line.match(/ score (cp|mate) (-?\d+)/);
  const pv = line.match(/ pv (.+)$/)?.[1]?.trim().split(/\s+/);
  if (!scoreMatch || !pv) return null;
  const value = Number(scoreMatch[2]);
  if (scoreMatch[1] === "mate") {
    const winner = value > 0 ? sideToMove : opposite(sideToMove);
    return { score: { type: "mate", winner, moves: Math.abs(value) }, pv };
  }
  return { score: { type: "cp", cp: sideToMove === "w" ? value : -value || 0 }, pv };
}

/** One UCI engine in its own process. Searches run one at a time. */
export class UciEngine {
  name = "Stockfish";
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly graceMs: number;
  private onLine: ((line: string) => void) | null = null;
  private onFailure: ((error: Error) => void) | null = null;
  private failure: Error | null = null;

  private constructor(command: Command, options: EngineOptions) {
    this.graceMs = options.graceMs ?? 15_000;
    this.child = spawn(command.file, command.args, { windowsHide: true, stdio: "pipe" });
    const fail = (detail: string) => {
      this.failure ??= new AppError("engine_failed", `O Stockfish parou de funcionar (${detail}).`, 500);
      this.onFailure?.(this.failure);
    };
    this.child.on("error", (error) => fail(error.message));
    this.child.on("exit", (code) => fail(`código ${code ?? "desconhecido"}`));
    this.child.stdin.on("error", () => undefined);
    this.child.stderr.resume();
    createInterface({ input: this.child.stdout }).on("line", (line) => this.onLine?.(line.trim()));
  }

  static async start(command: Command, options: EngineOptions): Promise<UciEngine> {
    const engine = new UciEngine(command, options);
    try {
      await engine.request("uci", engine.graceMs, (line) => {
        if (line.startsWith("id name ")) engine.name = line.slice(8);
        return line === "uciok";
      });
      engine.send(`setoption name Threads value ${options.threads}`);
      engine.send(`setoption name Hash value ${options.hashMb}`);
      await engine.ready();
      return engine;
    } catch (error) {
      engine.close();
      throw error;
    }
  }

  async newGame() {
    this.send("ucinewgame");
    await this.ready();
  }

  /** `moves` are UCI moves from `startFen`, so the engine also sees repetitions. */
  async search(startFen: string, moves: string[], sideToMove: Color, limit: SearchLimit): Promise<SearchResult> {
    let last: { score: Score; pv: string[] } | null = null;
    let best: string | null = null;
    this.send(`position fen ${startFen}${moves.length > 0 ? ` moves ${moves.join(" ")}` : ""}`);
    await this.request(
      `go depth ${limit.depth} movetime ${limit.moveTimeMs}`,
      limit.moveTimeMs + this.graceMs,
      (line) => {
        last = parseInfo(line, sideToMove) ?? last;
        if (!line.startsWith("bestmove")) return false;
        best = line.split(/\s+/)[1] ?? null;
        return true;
      },
    );
    const info = last as { score: Score; pv: string[] } | null;
    if (!info || !best || best === "(none)") {
      throw new AppError("engine_failed", "O Stockfish não devolveu uma avaliação.", 500);
    }
    return { score: info.score, bestUci: best, pv: info.pv[0] === best ? info.pv : [best] };
  }

  close() {
    this.failure ??= new AppError("engine_closed", "O Stockfish foi encerrado.", 500);
    this.onFailure?.(this.failure);
    this.child.kill();
  }

  private ready() {
    return this.request("isready", this.graceMs, (line) => line === "readyok");
  }

  private send(command: string) {
    if (this.child.stdin.writable) this.child.stdin.write(`${command}\n`);
  }

  private request(command: string, timeoutMs: number, isDone: (line: string) => boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.failure) return reject(this.failure);
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.onLine = null;
        this.onFailure = null;
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => {
        this.child.kill();
        finish(new AppError("engine_timeout", "O Stockfish demorou demais para responder.", 500));
      }, timeoutMs);
      this.onFailure = finish;
      this.onLine = (line) => {
        if (isDone(line)) finish();
      };
      this.send(command);
    });
  }
}
