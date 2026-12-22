import type { Judgment } from "./score.js";
import type { Outcome, Phase } from "./types.js";

export const JUDGMENT_LABEL: Record<Judgment, string> = {
  inaccuracy: "Inaccuracy",
  mistake: "Mistake",
  blunder: "Blunder",
};

export const JUDGMENT_NAG: Record<Judgment, string> = { inaccuracy: "?!", mistake: "?", blunder: "??" };

export const PHASE_LABEL: Record<Phase, string> = {
  opening: "Opening",
  middlegame: "Middlegame",
  endgame: "Endgame",
};

export const OUTCOME_LABEL: Record<Outcome, string> = { win: "Win", loss: "Loss", draw: "Draw" };

/** Lichess puzzle theme keys (lichess.org/training/<key>) the coach may recommend. */
export const PUZZLE_THEMES: Record<string, string> = {
  hangingPiece: "Hanging piece",
  fork: "Fork",
  pin: "Pin",
  skewer: "Skewer",
  discoveredAttack: "Discovered attack",
  doubleCheck: "Double check",
  trappedPiece: "Trapped piece",
  capturingDefender: "Capture the defender",
  deflection: "Deflection",
  attraction: "Attraction",
  intermezzo: "Intermezzo",
  backRankMate: "Back rank mate",
  mateIn1: "Mate in 1",
  mateIn2: "Mate in 2",
  exposedKing: "Exposed king",
  defensiveMove: "Defensive move",
  promotion: "Promotion",
  advancedPawn: "Advanced pawn",
  opening: "Opening",
  middlegame: "Middlegame",
  endgame: "Endgame",
  pawnEndgame: "Pawn endgame",
  rookEndgame: "Rook endgame",
  crushing: "Crushing advantage",
};

export const MOMENT_CATEGORIES: Record<string, string> = {
  hanging_piece: "Hanging piece",
  simple_tactic: "Simple tactic",
  opening_principle: "Opening principle",
  king_safety: "King safety",
  conversion: "Converting an advantage",
  endgame: "Endgame",
  other: "Other",
};

/** Where the game was decided. "Time" is for games decided by the clock rather than on the board. */
export const DECISIVE_PHASES = {
  opening: "Opening",
  middlegame: "Middlegame",
  endgame: "Endgame",
  time: "Time",
} as const;

/** The player's main error in a game, for the log. */
export const MAIN_ERRORS = {
  hanging_piece: "Hanging piece",
  missed_tactic: "Missed tactic",
  opening_principles: "Opening principles",
  unsafe_king: "Unsafe king",
  misplayed_endgame: "Misplayed endgame",
  conversion: "Converting an advantage",
  time: "Time",
  other: "Other",
} as const;

export type DecisivePhase = keyof typeof DECISIVE_PHASES;
export type MainError = keyof typeof MAIN_ERRORS;

/** Languages the coach can write in. The interface itself is in English. */
export const COACH_LANGUAGES = { en: "English", "pt-BR": "Brazilian Portuguese" } as const;
