import type { ImportStatus } from "../shared/types.js";
import { type ChessComClient, toStoredGame } from "./chesscom.js";
import type { Store } from "./db.js";
import { AppError, errorMessage } from "./errors.js";
import { loadSamples } from "./samples.js";

const DAY = 86_400_000;

/** A month stops changing once it is over; the extra day covers games that end around midnight. */
export function isMonthClosed(month: string, now: number): boolean {
  const [year, number] = month.split("/").map(Number) as [number, number];
  return now > Date.UTC(year, number, 1) + DAY;
}

export class Importer {
  status: ImportStatus = {
    running: false,
    monthsDone: 0,
    monthsTotal: 0,
    newGames: 0,
    skipped: 0,
    message: null,
    error: null,
  };

  constructor(
    private readonly store: Store,
    private readonly client: ChessComClient,
    private readonly onFinished: (username: string) => void = () => undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** Never rejects: the outcome is in `status`. */
  async run(): Promise<void> {
    if (this.status.running) return;
    const username = this.store.settings().username.toLowerCase();
    this.status = {
      running: true, monthsDone: 0, monthsTotal: 0, newGames: 0, skipped: 0, message: null, error: null,
    };
    try {
      await this.importAll(username);
      const { newGames, skipped } = this.status;
      const extra = skipped > 0 ? ` ${skipped} skipped (variants or games without moves).` : "";
      this.status.message =
        newGames === 0 ? `No new games.${extra}` : `Imported ${newGames} new ${newGames === 1 ? "game" : "games"}.${extra}`;
    } catch (error) {
      this.status.error = errorMessage(error);
      const unreachable = error instanceof AppError && error.code === "api_unreachable";
      if (unreachable && this.store.countGames(username) === 0) {
        loadSamples(this.store);
        this.status.message = "Sample games were loaded so you can try the app. They are not yours.";
      }
    } finally {
      this.status.running = false;
    }
    this.onFinished(this.store.activeUser());
  }

  private async importAll(username: string) {
    const months = await this.client.months(username);
    const pending = months.filter((month) => !this.store.month(username, month)?.complete);
    this.status.monthsTotal = pending.length;
    // Newest first, so the games that matter most show up early.
    for (const month of pending.reverse()) {
      const response = await this.client.month(username, month, this.store.month(username, month)?.etag ?? null);
      const complete = isMonthClosed(month, this.now());
      this.store.transaction(() => {
        for (const raw of response?.games ?? []) {
          const game = toStoredGame(raw, username);
          if (!game) this.status.skipped++;
          else if (this.store.addGame(game)) this.status.newGames++;
        }
        const etag = response ? response.etag : (this.store.month(username, month)?.etag ?? null);
        this.store.saveMonth(username, month, { etag, complete });
      });
      this.status.monthsDone++;
    }
    if (this.store.countGames(username) > 0) this.store.deleteSamples();
  }
}
