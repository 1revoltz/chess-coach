import type { COACH_LANGUAGES, DecisivePhase, MainError } from "./labels.js";
import type { Color, Judgment, Score } from "./score.js";

export type Phase = "opening" | "middlegame" | "endgame";
export type Outcome = "win" | "loss" | "draw";
export type GameResult = "1-0" | "0-1" | "1/2-1/2";

/** Where a game came from. */
export type GameSource = "chesscom" | "lichess" | "pgn" | "sample";

export interface GameSummary {
  id: string;
  source: GameSource;
  url: string | null;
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
  analysis: { myAcpl: number; myBlunders: number; myMistakes: number } | null;
  hasLesson: boolean;
}

export interface GameMove {
  ply: number;
  color: Color;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  /** Seconds left after the move. */
  clock: number | null;
  /** Seconds spent on the move, increment included. */
  spent: number | null;
  phase: Phase;
}

export interface PositionEval {
  score: Score;
  bestUci: string | null;
  /** Engine main line from this position, in SAN. */
  line: string[];
}

export interface SideSummary {
  acpl: number;
  inaccuracies: number;
  mistakes: number;
  blunders: number;
}

export interface MoveJudgment {
  ply: number;
  judgment: Judgment | null;
  cpLoss: number;
  /** Drop in winning chances, 0 to 2. */
  chanceLoss: number;
}

export interface Analysis {
  engine: string;
  depth: number;
  createdAt: number;
  /** One entry per position: `evals[0]` is the start, `evals[n]` is after ply n. */
  evals: PositionEval[];
  moves: MoveJudgment[];
  white: SideSummary;
  black: SideSummary;
}

export interface LessonMoment {
  ply: number;
  category: string;
  explanation: string;
  betterWhy: string;
  checkQuestion: string;
}

export interface Lesson {
  model: string;
  simulated: boolean;
  createdAt: number;
  summary: string;
  moments: LessonMoment[];
  timeUsage: string | null;
  lesson: string;
  puzzleTheme: string;
  /** Null or missing in lessons written before the log existed. */
  decisivePhase?: DecisivePhase | null;
  /** Also null when the player made no relevant error. */
  mainError?: MainError | null;
  /** Moves the coach mentioned that are not in the game or in the engine lines. */
  unverifiedMoves: string[];
}

export interface CoachMessage {
  role: "user" | "coach";
  text: string;
  createdAt: number;
  unverifiedMoves: string[];
  /** The line on the board when the player asked. `known`: its moves and the engine's, all of them real. */
  tried?: { label: string; known: string[] } | undefined;
}

/** Moves the player marked as errors before seeing the analysis. Empty when they skipped. */
export interface Guess {
  createdAt: number;
  plies: number[];
}

export interface GameDetail {
  game: GameSummary;
  startFen: string;
  moves: GameMove[];
  analysis: Analysis | null;
  guess: Guess | null;
  lesson: Lesson | null;
  messages: CoachMessage[];
  /** What the coach used on this game. Null when nothing was recorded. */
  usage: UsageTotal | null;
  coachBusy: boolean;
}

export interface ImportStatus {
  running: boolean;
  site: "Chess.com" | "Lichess";
  monthsDone: number;
  monthsTotal: number;
  newGames: number;
  skipped: number;
  message: string | null;
  error: string | null;
}

export interface PgnImportResult {
  added: number;
  duplicates: number;
  /** Position in the text, from 1, and why it was left out. */
  rejected: { game: number; reason: string }[];
  /** Games where neither side is the player. Only the first ones are listed. */
  notFound: { count: number; games: { white: string; black: string }[] };
}

export interface AnalysisStatus {
  current: { gameId: string; done: number; total: number } | null;
  queued: string[];
  error: string | null;
}

export interface Settings {
  username: string;
  /** Empty when the player has no games on Lichess. */
  lichessUsername: string;
  depth: number;
  coachModel: string;
  coachLanguage: keyof typeof COACH_LANGUAGES;
  /** Hides a new analysis until the player marks their own errors. */
  guessFirst: boolean;
}

export interface AppStatus {
  settings: Settings;
  engine: { found: boolean; path: string | null };
  coach: { found: boolean; path: string | null; simulated: boolean };
  usingSamples: boolean;
  import: ImportStatus;
  analysis: AnalysisStatus;
}

export interface PatternBucket {
  key: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  acpl: number;
  blundersPerGame: number;
}

export interface PatternPoint {
  gameId: string;
  endTime: number;
  opponent: string;
  outcome: Outcome;
  acpl: number;
  blunders: number;
}

export interface Patterns {
  minimumGames: number;
  analyzedGames: number;
  /** Null until there are enough analyzed games to talk about patterns. */
  data: {
    acpl: number;
    blundersPerGame: number;
    mistakesPerGame: number;
    record: { wins: number; draws: number; losses: number };
    recent: PatternPoint[];
    phases: { phase: Phase; moves: number; acpl: number; blunders: number; mistakes: number }[];
    openings: PatternBucket[];
  } | null;
}

/** The player's rating after each game of one time class on one site, oldest first. */
export interface RatingSeries {
  source: GameSource;
  timeClass: string;
  points: { gameId: string; endTime: number; opponent: string; outcome: Outcome; rating: number }[];
}

export type UsageKind = "lesson" | "question" | "review";

/** Tokens sent to and received from Claude. */
export interface UsageTotal {
  calls: number;
  input: number;
  output: number;
}

export interface UsageMonth {
  /** Start of the month, in milliseconds. */
  since: number;
  kinds: (UsageTotal & { kind: UsageKind })[];
}

export interface LogRow {
  gameId: string;
  endTime: number;
  outcome: Outcome;
  color: Color;
  opening: string | null;
  decisivePhase: DecisivePhase | null;
  mainError: MainError | null;
  blunders: number;
  mistakes: number;
  acpl: number;
  myRating: number | null;
  opponentRating: number | null;
  timeControl: string;
  lesson: string | null;
  url: string | null;
  /** My clock at the end, in seconds. */
  clockLeft: number | null;
}

export interface GameLog {
  summary: { games: number; scorePercent: number; blundersPerGame: number; acpl: number } | null;
  rows: LogRow[];
}

export interface Review {
  createdAt: number;
  model: string;
  simulated: boolean;
  /** Games this review covers. The next one is about games that are in no review yet. */
  gameIds: string[];
  /** `fact` is computed by the server; the coach writes the rest. */
  patterns: { observation: string; fact: string; explanation: string; advice: string }[];
  progress: string | null;
  focus: string;
  goal: string;
  puzzleThemes: string[];
  /** Any move the coach mentioned: reviews have no moves to check against. */
  unverifiedMoves: string[];
}

export interface ReviewStatus {
  /** Analyzed games that are in no review. */
  pending: number;
  needed: number;
  busy: boolean;
  /** Newest first. */
  reviews: Review[];
}

/** The last move of a line the player tried on the board. */
export interface TryResult {
  san: string;
  before: Score;
  after: Score;
  judgment: Judgment | null;
  /** What the engine would have played instead. */
  bestSan: string | null;
  /** The engine's answer to the move: the refutation, when the move is an error. */
  replyUci: string | null;
  /** Engine line after the move, in SAN. */
  line: string[];
}

export interface TrainingPosition {
  gameId: string;
  ply: number;
  fen: string;
  color: Color;
  playedSan: string;
  judgment: Judgment;
  opponent: string;
  endTime: number;
  dueCount: number;
  totalCount: number;
}

export interface TrainingResult {
  correct: boolean;
  /** Same as the engine choice, or good enough by the same thresholds. */
  exact: boolean;
  bestSan: string;
  line: string[];
  attemptSan: string;
  attemptScore: Score | null;
}
