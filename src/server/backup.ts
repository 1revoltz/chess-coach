import { z } from "zod";
import type { DecisivePhase, MainError } from "../shared/labels.js";
import { DECISIVE_PHASES, MAIN_ERRORS } from "../shared/labels.js";
import { type StoredGame, type Store, SAMPLE_USER } from "./db.js";
import { AppError } from "./errors.js";
import { parseGame } from "./pgn.js";

const FORMAT = "chess-coach-backup";
const VERSION = 1;

const color = z.enum(["w", "b"]);
const score = z.discriminatedUnion("type", [
  z.object({ type: z.literal("cp"), cp: z.number() }),
  z.object({ type: z.literal("mate"), winner: color, moves: z.number().int().min(0) }),
]);
const side = z.object({
  acpl: z.number(), inaccuracies: z.number(), mistakes: z.number(), blunders: z.number(),
});
const analysis = z.object({
  engine: z.string(), depth: z.number(), createdAt: z.number(),
  evals: z.array(z.object({ score, bestUci: z.string().nullable(), line: z.array(z.string()) })),
  moves: z.array(z.object({
    ply: z.number().int(), judgment: z.enum(["inaccuracy", "mistake", "blunder"]).nullable(),
    cpLoss: z.number(), chanceLoss: z.number(),
  })),
  white: side, black: side,
});
const lesson = z.object({
  model: z.string(), simulated: z.boolean(), createdAt: z.number(), summary: z.string(),
  moments: z.array(z.object({
    ply: z.number().int(), category: z.string(), explanation: z.string(), betterWhy: z.string(),
    checkQuestion: z.string(),
  })),
  timeUsage: z.string().nullable(), lesson: z.string(), puzzleTheme: z.string(),
  // Missing in backups made before the game log.
  decisivePhase: z.enum(Object.keys(DECISIVE_PHASES) as [DecisivePhase]).nullable().default(null),
  mainError: z.enum(Object.keys(MAIN_ERRORS) as [MainError]).nullable().default(null),
  unverifiedMoves: z.array(z.string()),
});
const message = z.object({
  role: z.enum(["user", "coach"]), text: z.string(), createdAt: z.number(), unverifiedMoves: z.array(z.string()),
  tried: z.object({ label: z.string(), known: z.array(z.string()) }).optional(),
});
const review = z.object({
  createdAt: z.number().int(), model: z.string(), simulated: z.boolean(), gameIds: z.array(z.string()),
  patterns: z.array(z.object({
    observation: z.string(), fact: z.string(), explanation: z.string(), advice: z.string(),
  })),
  progress: z.string().nullable(), focus: z.string(), goal: z.string(), puzzleThemes: z.array(z.string()),
  unverifiedMoves: z.array(z.string()),
});
const guess = z.object({ createdAt: z.number().int(), plies: z.array(z.number().int()) });
const game = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/),
  username: z.string().regex(/^[a-z0-9_-]{2,50}$/),
  // Missing in backups made when every game came from Chess.com.
  source: z.enum(["chesscom", "lichess", "pgn"]).default("chesscom"),
  url: z.string().regex(/^https:\/\/(?:www\.chess\.com|lichess\.org)\//).nullable(),
  pgn: z.string(), white: z.string(), black: z.string(),
  whiteRating: z.number().int().nullable(), blackRating: z.number().int().nullable(),
  result: z.enum(["1-0", "0-1", "1/2-1/2"]), myColor: color, outcome: z.enum(["win", "loss", "draw"]),
  endTime: z.number().int(), timeClass: z.string(), timeControl: z.string(),
  opening: z.string().nullable(), termination: z.string().nullable(),
});
const backup = z.object({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  exportedAt: z.number(),
  username: z.string(),
  // Missing in backups made before reviews existed.
  reviews: z.array(review).default([]),
  games: z.array(z.object({
    game,
    analysis: analysis.nullable(),
    lesson: lesson.nullable(),
    // Missing in backups made before guesses existed.
    guess: guess.nullable().default(null),
    messages: z.array(message),
    training: z.array(z.object({
      ply: z.number().int().min(1), box: z.number().int().min(0).max(10), dueAt: z.number().int(),
    })),
  })),
});

export type Backup = z.infer<typeof backup>;

/** Everything about the current user's games. Coach session ids stay out: they only work on this machine. */
export function exportBackup(store: Store): z.input<typeof backup> {
  const username = store.settings().username.toLowerCase();
  const training = Map.groupBy(store.trainingRows(), (row) => row.gameId);
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: Date.now(),
    username,
    reviews: store.reviews(username),
    games: store.games(username).map((entry) => {
      const { source, ...rest } = entry.game;
      return {
        game: { ...rest, source: source === "sample" ? "chesscom" : source },
        analysis: entry.analysis,
        lesson: store.lesson(entry.game.id)?.lesson ?? null,
        guess: store.guess(entry.game.id),
        messages: store.messages(entry.game.id),
        training: (training.get(entry.game.id) ?? []).map(({ ply, box, dueAt }) => ({ ply, box, dueAt })),
      };
    }),
  };
}

function assertConsistent(entry: Backup["games"][number]) {
  let plies: number;
  try {
    plies = parseGame(entry.game.pgn, entry.game.timeControl).moves.length;
  } catch {
    plies = 0;
  }
  const { analysis: data, lesson: saved, training, guess: marked } = entry;
  const valid =
    plies > 0 &&
    (!data || (data.evals.length === plies + 1 && data.moves.length === plies && data.moves.every((move, i) => move.ply === i + 1))) &&
    [...(saved?.moments ?? []), ...training].every(({ ply }) => ply >= 1 && ply <= plies) &&
    (marked?.plies ?? []).every((ply) => ply >= 1 && ply <= plies);
  if (!valid) throw new AppError("bad_backup", `The backup has an inconsistent game (${entry.game.id}).`, 400);
}

/**
 * Merges a backup: adds what is missing and never replaces an analysis, a lesson or training progress that
 * already exists. All or nothing.
 */
export function importBackup(store: Store, input: unknown): {
  games: number; analyses: number; lessons: number; reviews: number;
} {
  const parsed = backup.safeParse(input);
  if (!parsed.success) throw new AppError("bad_backup", "This file is not a valid Chess Coach backup.", 400);
  parsed.data.games.forEach(assertConsistent);
  const counts = { games: 0, analyses: 0, lessons: 0, reviews: 0 };
  store.transaction(() => {
    const trained = new Set(store.trainingRows().map((row) => `${row.gameId}/${row.ply}`));
    for (const entry of parsed.data.games) {
      const { id } = entry.game;
      if (store.addGame(entry.game satisfies StoredGame)) counts.games++;
      // Already here under another id: the same game from a PGN and from the site.
      if (!store.game(id)) continue;
      if (entry.analysis && !store.analysis(id)) {
        store.saveAnalysis(id, entry.analysis);
        counts.analyses++;
      }
      if (entry.lesson && !store.lesson(id)) {
        store.insertLesson({ gameId: id, sessionId: null, lesson: entry.lesson });
        for (const item of entry.messages) store.addMessage(id, item);
        counts.lessons++;
      }
      if (entry.guess) store.addGuess(id, entry.guess);
      for (const row of entry.training) {
        if (!trained.has(`${id}/${row.ply}`)) store.saveTraining({ gameId: id, ...row });
      }
    }
    const owner = parsed.data.username.toLowerCase();
    for (const entry of parsed.data.reviews) {
      if (owner && store.addReview(owner, entry)) counts.reviews++;
    }
    if (!store.settings().username && parsed.data.username) store.saveSettings({ username: parsed.data.username });
    if (counts.games > 0 && store.activeUser() !== SAMPLE_USER) store.deleteSamples();
  });
  return counts;
}
