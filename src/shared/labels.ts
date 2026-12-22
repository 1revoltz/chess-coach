import type { Judgment } from "./score.js";
import type { Outcome, Phase } from "./types.js";

export const JUDGMENT_LABEL: Record<Judgment, string> = {
  inaccuracy: "Imprecisão",
  mistake: "Erro",
  blunder: "Capivarada",
};

export const JUDGMENT_NAG: Record<Judgment, string> = { inaccuracy: "?!", mistake: "?", blunder: "??" };

export const PHASE_LABEL: Record<Phase, string> = {
  opening: "Abertura",
  middlegame: "Meio-jogo",
  endgame: "Final",
};

export const OUTCOME_LABEL: Record<Outcome, string> = { win: "Vitória", loss: "Derrota", draw: "Empate" };

/** Lichess puzzle theme keys (lichess.org/training/<key>) the coach may recommend. */
export const PUZZLE_THEMES: Record<string, string> = {
  hangingPiece: "Peça pendurada",
  fork: "Garfo",
  pin: "Cravada",
  skewer: "Espeto",
  discoveredAttack: "Ataque descoberto",
  doubleCheck: "Xeque duplo",
  trappedPiece: "Peça encurralada",
  capturingDefender: "Captura do defensor",
  deflection: "Desvio",
  attraction: "Atração",
  intermezzo: "Lance intermediário",
  backRankMate: "Mate no corredor",
  mateIn1: "Mate em 1",
  mateIn2: "Mate em 2",
  exposedKing: "Rei exposto",
  defensiveMove: "Lance defensivo",
  promotion: "Promoção",
  advancedPawn: "Peão avançado",
  opening: "Abertura",
  middlegame: "Meio-jogo",
  endgame: "Final",
  pawnEndgame: "Final de peões",
  rookEndgame: "Final de torres",
  crushing: "Vantagem decisiva",
};

export const MOMENT_CATEGORIES: Record<string, string> = {
  hanging_piece: "Peça pendurada",
  simple_tactic: "Tática simples",
  opening_principle: "Princípio de abertura",
  king_safety: "Segurança do rei",
  conversion: "Conversão de vantagem",
  endgame: "Final",
  other: "Outro",
};
