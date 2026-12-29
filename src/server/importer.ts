import type { ImportStatus } from "../shared/types.js";
import { type ChessComClient, toStoredGame } from "./chesscom.js";
import { createdAt, type LichessClient, lichessToStoredGame } from "./lichess.js";
import { SAMPLE_USER, type Store, type StoredGame } from "./db.js";
import { AppError, errorMessage } from "./errors.js";
import { loadSamples } from "./samples.js";

const DAY = 86_400_000;
/** Lichess filters by when a game started, so long correspondence games need a second look. */
const LICHESS_OVERLAP = 30 * DAY;
const LICHESS_BATCH = 50;

/** A month stops changing once it is over; the extra day covers games that end around midnight. */
export function isMonthClosed(month: string, now: number): boolean {
  const [year, number] = month.split("/").map(Number) as [number, number];
  return now > Date.UTC(year, number, 1) + DAY;
}

const idle = (): ImportStatus => ({
  running: false, site: "Chess.com", monthsDone: 0, monthsTotal: 0, newGames: 0, skipped: 0, message: null, error: null,
});

export class Importer {
  status = idle();
  /** Games that are new in this run. */
  private added: { id: string; endTime: number }[] = [];

  constructor(
    private readonly store: Store,
    private readonly client: ChessComClient,
    private readonly lichess: LichessClient,
    /** Gets the games that this run added, newest first. */
    private readonly onFinished: (gameIds: string[]) => void = () => undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** Never rejects: the outcome is in `status`. A site that fails does not stop the other one. */
  async run(): Promise<void> {
    if (this.status.running) return;
    const { username: name, lichessUsername } = this.store.settings();
    const username = name.toLowerCase();
    this.status = { ...idle(), running: true };
    this.added = [];
    const errors: unknown[] = [];
    try {
      await this.importChessCom(username).catch((error: unknown) => errors.push(error));
      if (lichessUsername) {
        this.status.site = "Lichess";
        await this.importLichess(username, lichessUsername.toLowerCase()).catch((error: unknown) => errors.push(error));
      }
      const { newGames, skipped } = this.status;
      const extra = skipped > 0 ? ` ${skipped} skipped (variants or games without moves).` : "";
      if (newGames > 0) {
        this.status.message = `Imported ${newGames} new ${newGames === 1 ? "game" : "games"}.${extra}`;
      } else if (errors.length === 0) this.status.message = `No new games.${extra}`;
      if (errors.length > 0) this.status.error = errors.map(errorMessage).join(" ");
      if (this.store.countGames(username) > 0) this.store.deleteSamples();
      else if (errors.some((error) => error instanceof AppError && error.code === "api_unreachable")) {
        loadSamples(this.store);
        this.status.message = "Sample games were loaded so you can try the app. They are not yours.";
      }
    } catch (error) {
      this.status.error = errorMessage(error);
    } finally {
      this.status.running = false;
    }
    const samples = this.store.activeUser() === SAMPLE_USER;
    this.onFinished(
      samples ? this.store.unanalyzed(SAMPLE_USER, this.store.countGames(SAMPLE_USER))
        : this.added.sort((a, b) => b.endTime - a.endTime).map(({ id }) => id),
    );
  }

  private add(game: StoredGame): boolean {
    const isNew = this.store.addGame(game);
    if (isNew) this.added.push({ id: game.id, endTime: game.endTime });
    return isNew;
  }

  /** Oldest first and saved in batches, so an interrupted download continues from where it stopped. */
  private async importLichess(username: string, account: string) {
    const known = this.store.lichessSince(username, account);
    let batch: unknown[] = [];
    const save = () => {
      this.store.transaction(() => {
        for (const raw of batch) {
          const started = createdAt(raw);
          const game = lichessToStoredGame(raw, account, username);
          if (game && this.add(game)) this.status.newGames++;
          // Games in the overlap were already counted the first time.
          else if (!game && (started ?? 0) > known) this.status.skipped++;
          if (started !== null) this.store.saveLichessSince(username, account, started);
        }
      });
      batch = [];
    };
    try {
      for await (const raw of this.lichess.games(account, known - LICHESS_OVERLAP)) {
        batch.push(raw);
        if (batch.length >= LICHESS_BATCH) save();
      }
    } finally {
      save();
    }
  }

  private async importChessCom(username: string) {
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
          else if (this.add(game)) this.status.newGames++;
        }
        const etag = response ? response.etag : (this.store.month(username, month)?.etag ?? null);
        this.store.saveMonth(username, month, { etag, complete });
      });
      this.status.monthsDone++;
    }
  }
}
