import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Color } from "../shared/score.js";
import type {
  Analysis, CoachMessage, GameResult, GameSource, GameSummary, Guess, Lesson, Outcome, Review, Settings,
  UsageKind, UsageTotal,
} from "../shared/types.js";

export interface StoredGame {
  id: string;
  source: GameSource;
  /** Lowercase Chess.com username of the owner, for games from any site. */
  username: string;
  url: string | null;
  pgn: string;
  white: string;
  black: string;
  whiteRating: number | null;
  blackRating: number | null;
  result: GameResult;
  myColor: Color;
  outcome: Outcome;
  endTime: number;
  timeClass: string;
  timeControl: string;
  opening: string | null;
  termination: string | null;
}

export interface StoredLesson {
  gameId: string;
  sessionId: string | null;
  lesson: Lesson;
}

export interface TrainingRow {
  gameId: string;
  ply: number;
  box: number;
  dueAt: number;
}

export interface MonthCache {
  etag: string | null;
  complete: boolean;
}

/** Owner name of the sample games; not a valid Chess.com username on purpose. */
export const SAMPLE_USER = "*sample*";

const MIGRATIONS = [
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
   CREATE TABLE months (
     username TEXT NOT NULL, month TEXT NOT NULL, etag TEXT, complete INTEGER NOT NULL,
     PRIMARY KEY (username, month)
   ) STRICT;
   CREATE TABLE games (
     id TEXT PRIMARY KEY, source TEXT NOT NULL, username TEXT NOT NULL, url TEXT, pgn TEXT NOT NULL,
     white TEXT NOT NULL, black TEXT NOT NULL, white_rating INTEGER, black_rating INTEGER,
     result TEXT NOT NULL, my_color TEXT NOT NULL, outcome TEXT NOT NULL, end_time INTEGER NOT NULL,
     time_class TEXT NOT NULL, time_control TEXT NOT NULL, opening TEXT, termination TEXT
   ) STRICT;
   CREATE INDEX games_by_user ON games (username, end_time DESC);
   CREATE TABLE analyses (
     game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE, data TEXT NOT NULL
   ) STRICT;
   CREATE TABLE lessons (
     game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE, session_id TEXT, data TEXT NOT NULL
   ) STRICT;
   CREATE TABLE messages (
     id INTEGER PRIMARY KEY, game_id TEXT NOT NULL REFERENCES lessons(game_id) ON DELETE CASCADE,
     data TEXT NOT NULL
   ) STRICT;
   CREATE TABLE training (
     game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE, ply INTEGER NOT NULL,
     box INTEGER NOT NULL, due_at INTEGER NOT NULL, PRIMARY KEY (game_id, ply)
   ) STRICT;`,
  `CREATE TABLE reviews (
     username TEXT NOT NULL, created_at INTEGER NOT NULL, data TEXT NOT NULL,
     PRIMARY KEY (username, created_at)
   ) STRICT;`,
  `CREATE TABLE guesses (
     game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE, data TEXT NOT NULL
   ) STRICT;`,
  // No reference to games: deleting a game does not give the tokens back.
  `CREATE TABLE coach_usage (
     id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, kind TEXT NOT NULL, game_id TEXT,
     input INTEGER NOT NULL, output INTEGER NOT NULL
   ) STRICT;`,
  // `since` is when the newest game already read was created, in milliseconds.
  `CREATE TABLE lichess_sync (
     username TEXT NOT NULL, account TEXT NOT NULL, since INTEGER NOT NULL, PRIMARY KEY (username, account)
   ) STRICT;
   CREATE INDEX games_by_url ON games (username, url);`,
];

type Row = Record<string, string | number | null>;

const toGame = (row: Row): StoredGame => ({
  id: row.id as string,
  source: row.source as StoredGame["source"],
  username: row.username as string,
  url: row.url as string | null,
  pgn: row.pgn as string,
  white: row.white as string,
  black: row.black as string,
  whiteRating: row.white_rating as number | null,
  blackRating: row.black_rating as number | null,
  result: row.result as GameResult,
  myColor: row.my_color as Color,
  outcome: row.outcome as Outcome,
  endTime: row.end_time as number,
  timeClass: row.time_class as string,
  timeControl: row.time_control as string,
  opening: row.opening as string | null,
  termination: row.termination as string | null,
});

export function toSummary(game: StoredGame, analysis: Analysis | null, hasLesson: boolean): GameSummary {
  const { pgn: _pgn, username: _username, ...rest } = game;
  const mine = analysis && (game.myColor === "w" ? analysis.white : analysis.black);
  return {
    ...rest,
    analysis: mine && { myAcpl: mine.acpl, myBlunders: mine.blunders, myMistakes: mine.mistakes },
    hasLesson,
  };
}

export class Store {
  readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    const { user_version: version } = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    MIGRATIONS.slice(version).forEach((sql, index) => {
      this.transaction(() => this.db.exec(`${sql} PRAGMA user_version = ${version + index + 1};`));
    });
  }

  close() {
    this.db.close();
  }

  transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  // Settings

  settings(): Settings {
    const rows = this.db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
    const saved = Object.fromEntries(rows.map((row) => [row.key, row.value]));
    return {
      username: saved.username ?? "",
      lichessUsername: saved.lichessUsername ?? "",
      depth: Number(saved.depth ?? 16),
      coachModel: saved.coachModel ?? "sonnet",
      coachLanguage: saved.coachLanguage === "pt-BR" ? "pt-BR" : "en",
      guessFirst: saved.guessFirst !== "false",
    };
  }

  saveSettings(settings: Partial<Settings>) {
    const statement = this.db.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    );
    for (const [key, value] of Object.entries(settings)) {
      if (value !== undefined) statement.run(key, String(value));
    }
  }

  // Month cache

  month(username: string, month: string): MonthCache | null {
    const row = this.db
      .prepare("SELECT etag, complete FROM months WHERE username = ? AND month = ?")
      .get(username, month) as Row | undefined;
    return row ? { etag: row.etag as string | null, complete: row.complete === 1 } : null;
  }

  saveMonth(username: string, month: string, cache: MonthCache) {
    this.db
      .prepare(
        `INSERT INTO months (username, month, etag, complete) VALUES (?, ?, ?, ?)
         ON CONFLICT (username, month) DO UPDATE SET etag = excluded.etag, complete = excluded.complete`,
      )
      .run(username, month, cache.etag, cache.complete ? 1 : 0);
  }

  // Lichess

  lichessSince(username: string, account: string): number {
    const row = this.db
      .prepare("SELECT since FROM lichess_sync WHERE username = ? AND account = ?")
      .get(username, account) as { since: number } | undefined;
    return row?.since ?? 0;
  }

  saveLichessSince(username: string, account: string, since: number) {
    this.db
      .prepare(
        `INSERT INTO lichess_sync (username, account, since) VALUES (?, ?, ?)
         ON CONFLICT (username, account) DO UPDATE SET since = max(since, excluded.since)`,
      )
      .run(username, account, since);
  }

  // Games

  /** Returns true when the game is new. The same address is the same game, even if it came from a PGN before. */
  addGame(game: StoredGame): boolean {
    if (game.url && this.db.prepare("SELECT 1 FROM games WHERE username = ? AND url = ?").get(game.username, game.url)) {
      return false;
    }
    const result = this.db
      .prepare(
        `INSERT INTO games (id, source, username, url, pgn, white, black, white_rating, black_rating, result,
           my_color, outcome, end_time, time_class, time_control, opening, termination)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      )
      .run(
        game.id, game.source, game.username, game.url, game.pgn, game.white, game.black, game.whiteRating,
        game.blackRating, game.result, game.myColor, game.outcome, game.endTime, game.timeClass,
        game.timeControl, game.opening, game.termination,
      );
    return result.changes > 0;
  }

  game(id: string): StoredGame | null {
    const row = this.db.prepare("SELECT * FROM games WHERE id = ?").get(id) as Row | undefined;
    return row ? toGame(row) : null;
  }

  /** Whose games the interface shows: the configured user, or the samples while there is nothing else. */
  activeUser(): string {
    const username = this.settings().username.toLowerCase();
    if (username && this.countGames(username) > 0) return username;
    return this.countGames(SAMPLE_USER) > 0 ? SAMPLE_USER : username;
  }

  countGames(username: string): number {
    return (this.db.prepare("SELECT count(*) AS n FROM games WHERE username = ?").get(username) as { n: number }).n;
  }

  games(username: string): { game: StoredGame; analysis: Analysis | null; hasLesson: boolean }[] {
    const rows = this.db
      .prepare(
        `SELECT games.*, analyses.data AS analysis, lessons.game_id IS NOT NULL AS has_lesson FROM games
         LEFT JOIN analyses ON analyses.game_id = games.id LEFT JOIN lessons ON lessons.game_id = games.id
         WHERE username = ? ORDER BY end_time DESC, games.id`,
      )
      .all(username) as Row[];
    return rows.map((row) => ({
      game: toGame(row),
      analysis: row.analysis ? (JSON.parse(row.analysis as string) as Analysis) : null,
      hasLesson: row.has_lesson === 1,
    }));
  }

  /** Newest games without analysis. */
  unanalyzed(username: string, limit: number): string[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM games WHERE username = ? AND id NOT IN (SELECT game_id FROM analyses)
         ORDER BY end_time DESC LIMIT ?`,
      )
      .all(username, limit) as { id: string }[];
    return rows.map((row) => row.id);
  }

  /** Also removes its analysis, lesson, conversation, guesses and training. */
  deleteGame(id: string) {
    this.db.prepare("DELETE FROM games WHERE id = ?").run(id);
  }

  deleteSamples() {
    this.db.prepare("DELETE FROM games WHERE source = 'sample'").run();
  }

  // Analyses

  analysis(gameId: string): Analysis | null {
    const row = this.db.prepare("SELECT data FROM analyses WHERE game_id = ?").get(gameId) as Row | undefined;
    return row ? (JSON.parse(row.data as string) as Analysis) : null;
  }

  saveAnalysis(gameId: string, analysis: Analysis) {
    this.db
      .prepare(
        `INSERT INTO analyses (game_id, data) VALUES (?, ?)
         ON CONFLICT (game_id) DO UPDATE SET data = excluded.data`,
      )
      .run(gameId, JSON.stringify(analysis));
  }

  // Lessons

  lesson(gameId: string): StoredLesson | null {
    const row = this.db.prepare("SELECT * FROM lessons WHERE game_id = ?").get(gameId) as Row | undefined;
    return row
      ? { gameId, sessionId: row.session_id as string | null, lesson: JSON.parse(row.data as string) as Lesson }
      : null;
  }

  recentLessons(username: string, exceptGameId: string, limit: number): Lesson[] {
    const rows = this.db
      .prepare(
        `SELECT lessons.data FROM lessons JOIN games ON games.id = lessons.game_id
         WHERE username = ? AND games.id <> ? ORDER BY end_time DESC LIMIT ?`,
      )
      .all(username, exceptGameId, limit) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as Lesson);
  }

  /** Saves a new lesson and drops the conversation about the previous one. */
  saveLesson(stored: StoredLesson) {
    this.transaction(() => {
      this.db.prepare("DELETE FROM lessons WHERE game_id = ?").run(stored.gameId);
      this.insertLesson(stored);
    });
  }

  insertLesson({ gameId, sessionId, lesson }: StoredLesson) {
    this.db
      .prepare("INSERT INTO lessons (game_id, session_id, data) VALUES (?, ?, ?)")
      .run(gameId, sessionId, JSON.stringify(lesson));
  }

  setSession(gameId: string, sessionId: string) {
    this.db.prepare("UPDATE lessons SET session_id = ? WHERE game_id = ?").run(sessionId, gameId);
  }

  messages(gameId: string): CoachMessage[] {
    const rows = this.db.prepare("SELECT data FROM messages WHERE game_id = ? ORDER BY id").all(gameId);
    return (rows as { data: string }[]).map((row) => JSON.parse(row.data) as CoachMessage);
  }

  addMessage(gameId: string, message: CoachMessage) {
    this.db.prepare("INSERT INTO messages (game_id, data) VALUES (?, ?)").run(gameId, JSON.stringify(message));
  }

  // Guesses

  guess(gameId: string): Guess | null {
    const row = this.db.prepare("SELECT data FROM guesses WHERE game_id = ?").get(gameId) as Row | undefined;
    return row ? (JSON.parse(row.data as string) as Guess) : null;
  }

  /** Returns false when the game already has one: it only counts before seeing the analysis. */
  addGuess(gameId: string, guess: Guess): boolean {
    const result = this.db
      .prepare("INSERT INTO guesses (game_id, data) VALUES (?, ?) ON CONFLICT DO NOTHING")
      .run(gameId, JSON.stringify(guess));
    return result.changes > 0;
  }

  // Reviews

  /** Newest first. */
  reviews(username: string): Review[] {
    const rows = this.db
      .prepare("SELECT data FROM reviews WHERE username = ? ORDER BY created_at DESC")
      .all(username) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as Review);
  }

  /** Returns false when that review is already saved. */
  addReview(username: string, review: Review): boolean {
    const result = this.db
      .prepare("INSERT INTO reviews (username, created_at, data) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
      .run(username, review.createdAt, JSON.stringify(review));
    return result.changes > 0;
  }

  // Coach usage

  addUsage(entry: { createdAt: number; kind: UsageKind; gameId: string | null; input: number; output: number }) {
    this.db
      .prepare("INSERT INTO coach_usage (created_at, kind, game_id, input, output) VALUES (?, ?, ?, ?, ?)")
      .run(entry.createdAt, entry.kind, entry.gameId, entry.input, entry.output);
  }

  usageSince(since: number): (UsageTotal & { kind: UsageKind })[] {
    const rows = this.db
      .prepare(
        `SELECT kind, count(*) AS calls, sum(input) AS input, sum(output) AS output FROM coach_usage
         WHERE created_at >= ? GROUP BY kind`,
      )
      .all(since) as unknown as (UsageTotal & { kind: UsageKind })[];
    return rows.map((row) => ({ ...row }));
  }

  gameUsage(gameId: string): UsageTotal | null {
    const row = this.db
      .prepare("SELECT count(*) AS calls, sum(input) AS input, sum(output) AS output FROM coach_usage WHERE game_id = ?")
      .get(gameId) as unknown as UsageTotal;
    return row.calls > 0 ? { ...row } : null;
  }

  // Training

  trainingRows(): TrainingRow[] {
    const rows = this.db.prepare("SELECT * FROM training").all() as Row[];
    return rows.map((row) => ({
      gameId: row.game_id as string,
      ply: row.ply as number,
      box: row.box as number,
      dueAt: row.due_at as number,
    }));
  }

  saveTraining(row: TrainingRow) {
    this.db
      .prepare(
        `INSERT INTO training (game_id, ply, box, due_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (game_id, ply) DO UPDATE SET box = excluded.box, due_at = excluded.due_at`,
      )
      .run(row.gameId, row.ply, row.box, row.dueAt);
  }
}
