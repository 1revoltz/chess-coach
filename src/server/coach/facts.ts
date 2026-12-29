import { Chess, type Square } from "chess.js";
import { compareGuesses } from "../../shared/guesses.js";
import { JUDGMENT_LABEL, OUTCOME_LABEL, PHASE_LABEL } from "../../shared/labels.js";
import { type Color, opposite, type Score } from "../../shared/score.js";
import type { Analysis, GameMove, Guess, Lesson, Patterns } from "../../shared/types.js";
import type { StoredGame } from "../db.js";
import type { TriedLine } from "../explore.js";
import { moveLabel, type ParsedGame, parseTimeControl } from "../pgn.js";

const MAX_CANDIDATES = 6;
const PIECES: Record<string, string> = {
  p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king",
};
const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

const who = (color: Color, me: Color) => (color === me ? "you" : "opponent");

/** From the player's side: positive is good for the player. */
export function describeScore(score: Score, me: Color): string {
  if (score.type === "mate") {
    if (score.moves === 0) return score.winner === me ? "checkmate delivered by you" : "you were checkmated";
    return `mate in ${score.moves} ${score.winner === me ? "for you" : "against you"}`;
  }
  const pawns = (me === "w" ? score.cp : -score.cp) / 100;
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`;
}

function piecesOf(fen: string, me: Color) {
  const lists: Record<"you" | "opponent", string[]> = { you: [], opponent: [] };
  for (const piece of new Chess(fen).board().flat()) {
    if (piece) lists[who(piece.color, me)].push(`${PIECES[piece.type]} ${piece.square}`);
  }
  return lists;
}

/**
 * Every piece under attack, with who attacks and who defends it. Computed here because a language model
 * gets this wrong when it works it out alone. Attacks are geometric: pins are not considered.
 */
export function describeAttacks(fen: string, me: Color): string[] {
  const chess = new Chess(fen);
  const names = (squares: Square[]) =>
    squares.map((square) => `${PIECES[chess.get(square)?.type ?? ""]} ${square}`).join(", ");
  return chess.board().flat().flatMap((piece) => {
    if (!piece) return [];
    const attackers = chess.attackers(piece.square, opposite(piece.color));
    if (attackers.length === 0) return [];
    const defenders = chess.attackers(piece.square, piece.color);
    const defense =
      piece.type === "k" ? "in check" : defenders.length > 0 ? `defended by ${names(defenders)}` : "undefended";
    return `${PIECES[piece.type]} ${piece.square} (${who(piece.color, me)}): attacked by ${names(attackers)}; ${defense}`;
  });
}

/** Says in words what an engine line does, so the coach does not have to replay it. */
export function describeLine(fen: string, line: string[], me: Color) {
  const chess = new Chess(fen);
  let material = 0;
  let endsInExchange = false;
  const steps = line.map((san) => {
    const move = chess.move(san);
    const side = move.color === me ? 1 : -1;
    const notes: string[] = [];
    if (move.captured) {
      material += side * (VALUES[move.captured] ?? 0);
      notes.push(`${PIECES[move.piece]} takes ${PIECES[move.captured]} on ${move.to}`);
    }
    if (move.promotion) {
      material += side * ((VALUES[move.promotion] ?? 0) - 1);
      notes.push(`promotes to ${PIECES[move.promotion]}`);
    }
    if (chess.isCheckmate()) notes.push("checkmate");
    else if (chess.isCheck()) notes.push("check");
    // Lines are cut at a fixed length, so the piece just taken may be about to be recaptured.
    endsInExchange = Boolean(move.captured ?? move.promotion) && chess.isAttacked(move.to, chess.turn());
    return `${who(move.color, me)}: ${san}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
  });
  return {
    moves: steps,
    material_balance_for_you:
      endsInExchange && !chess.isGameOver() ? "undefined: the line ends in the middle of an exchange" : material,
  };
}

/** The player's mistakes and blunders, worst first, limited to what is worth talking about. */
export function selectCandidates(moves: GameMove[], analysis: Analysis, me: Color): number[] {
  return analysis.moves
    .filter(({ ply, judgment }) => moves[ply - 1]?.color === me && (judgment === "mistake" || judgment === "blunder"))
    .sort((a, b) => b.chanceLoss - a.chanceLoss || b.cpLoss - a.cpLoss)
    .slice(0, MAX_CANDIDATES)
    .map(({ ply }) => ply)
    .sort((a, b) => a - b);
}

/** Everything the engine knows about one move of the game. */
export function momentFacts(moves: GameMove[], analysis: Analysis, ply: number, me: Color) {
  const move = moves[ply - 1];
  const before = analysis.evals[ply - 1];
  const after = analysis.evals[ply];
  const judged = analysis.moves[ply - 1];
  if (!move || !before || !after || !judged) return null;
  const [best] = before.line;
  const chess = new Chess(move.fenBefore);
  if (best) chess.move(best);
  return {
    ply,
    move: moveLabel(ply, move.san),
    played_by: who(move.color, me),
    phase: PHASE_LABEL[move.phase],
    judgment: judged.judgment ? JUDGMENT_LABEL[judged.judgment] : "no relevant error",
    previous_move_by_other_side: moves[ply - 2]?.san ?? null,
    pieces_before_move: piecesOf(move.fenBefore, me),
    attacked_pieces_before: describeAttacks(move.fenBefore, me),
    attacked_pieces_after_played_move: describeAttacks(move.fenAfter, me),
    attacked_pieces_after_best_move: best ? describeAttacks(chess.fen(), me) : null,
    evaluation_before: describeScore(before.score, me),
    evaluation_after: describeScore(after.score, me),
    best_move: best ?? null,
    best_move_line: describeLine(move.fenBefore, before.line, me),
    reply_to_played_move: describeLine(move.fenAfter, after.line, me),
    seconds_spent: move.spent,
    clock_after_seconds: move.clock,
  };
}

/** `12.Nf3 Nc6 13.Bb5`, numbered from the position where the line starts. */
export function lineLabel({ fen, steps }: TriedLine): string {
  const fields = fen.split(" ");
  const offset = (Number(fields[5]) - 1) * 2 + (fields[1] === "b" ? 1 : 0);
  return steps
    .map(({ move }, index) => ((offset + index) % 2 === 0 || index === 0 ? moveLabel(offset + index + 1, move.san) : move.san))
    .join(" ");
}

/** Moves the player tried on the board, which were not played in the game. */
export function triedFacts(line: TriedLine, me: Color) {
  const last = line.steps.at(-1);
  return {
    line: lineLabel(line),
    starting_position: piecesOf(line.fen, me),
    attacked_pieces_at_start: describeAttacks(line.fen, me),
    moves: line.steps.map(({ move, evaluated }) => ({
      move: move.san,
      played_by: who(move.color, me),
      ...(evaluated && {
        judgment: evaluated.judgment ? JUDGMENT_LABEL[evaluated.judgment] : "no relevant error",
        evaluation_before: describeScore(evaluated.before.score, me),
        evaluation_after: describeScore(evaluated.after.score, me),
        best_move_line: describeLine(move.before, evaluated.before.line, me),
        best_reply_line: describeLine(move.after, evaluated.after.line, me),
      }),
    })),
    final_position: last ? piecesOf(last.move.after, me) : null,
    attacked_pieces_at_end: last ? describeAttacks(last.move.after, me) : null,
  };
}

function timeFacts(moves: GameMove[], timeControl: string, candidates: number[], me: Color) {
  const own = moves.filter((move) => move.color === me && move.spent !== null);
  if (own.length === 0) return null;
  const base = parseTimeControl(timeControl)?.base ?? null;
  const spent = own.map((move) => move.spent ?? 0);
  const onErrors = own.filter((move) => candidates.includes(move.ply)).map((move) => move.spent ?? 0);
  const mean = (values: number[]) =>
    values.length > 0 ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null;
  const lowTime = base === null ? undefined : own.find((move) => (move.clock ?? base) < base * 0.1);
  const checkpoints = [10, 20, 30, 40].flatMap((number) => {
    const move = own.find((entry) => Math.ceil(entry.ply / 2) === number);
    return move?.clock == null ? [] : [{ after_move: number, seconds_left: move.clock }];
  });
  const longest = own.reduce((best, move) => ((move.spent ?? 0) > (best.spent ?? 0) ? move : best));
  return {
    starting_seconds: base,
    your_clock: checkpoints,
    average_per_move: mean(spent),
    average_on_errors: mean(onErrors),
    longest_move: { move: moveLabel(longest.ply, longest.san), seconds: longest.spent },
    time_trouble_from_move: lowTime ? Math.ceil(lowTime.ply / 2) : null,
    your_final_clock: own.at(-1)?.clock ?? null,
    opponent_final_clock: moves.filter((move) => move.color !== me).at(-1)?.clock ?? null,
  };
}

/** What the player marked before seeing the analysis. Null when they skipped or were never asked. */
function guessFacts(moves: GameMove[], analysis: Analysis, guess: Guess | null, me: Color) {
  if (!guess || guess.plies.length === 0) return null;
  const result = compareGuesses(guess.plies, moves, analysis.moves, me);
  const labels = (plies: number[]) => plies.map((ply) => moveLabel(ply, moves[ply - 1]?.san ?? ""));
  return {
    marked_and_real_errors: labels(result.found),
    marked_but_only_inaccuracies: labels(result.small),
    marked_but_not_errors: labels(result.fine),
    errors_not_noticed: labels(result.missed),
  };
}

function historyFacts(patterns: Patterns, lessons: Lesson[]) {
  if (!patterns.data) return null;
  const { acpl, blundersPerGame, mistakesPerGame, record, phases } = patterns.data;
  return {
    analyzed_games: patterns.analyzedGames,
    average_acpl: acpl,
    blunders_per_game: blundersPerGame,
    mistakes_per_game: mistakesPerGame,
    wins: record.wins,
    draws: record.draws,
    losses: record.losses,
    by_phase: phases.map((entry) => ({
      phase: PHASE_LABEL[entry.phase], moves: entry.moves, acpl: entry.acpl, blunders: entry.blunders,
    })),
    recent_lessons: lessons.map((entry) => ({
      lesson: entry.lesson, error_types: entry.moments.map((moment) => moment.category),
    })),
  };
}

/** How the game ended, from the fixed vocabulary only: the PGN text itself is never forwarded. */
function endingOf(termination: string | null): string {
  const text = termination?.toLowerCase() ?? "";
  const endings: [string, string][] = [
    ["checkmate", "checkmate"], ["resignation", "resignation"], ["on time", "time"], ["stalemate", "stalemate"],
    ["repetition", "repetition"], ["insufficient", "insufficient material"], ["agreement", "agreement"],
    ["abandoned", "abandoned"], ["50-move", "50-move rule"],
  ];
  return endings.find(([key]) => text.includes(key))?.[1] ?? "unknown";
}

/** Orders scores without the ten-pawn cap; any forced mate beats any centipawn score. */
function rank(score: Score, me: Color): number {
  if (score.type === "mate") return (score.winner === me ? 1 : -1) * (1_000_000 - score.moves);
  return me === "w" ? score.cp : -score.cp;
}

export function buildContext(input: {
  game: StoredGame;
  parsed: ParsedGame;
  analysis: Analysis;
  patterns: Patterns;
  recentLessons: Lesson[];
  guess?: Guess | null;
}) {
  const { game, parsed, analysis, patterns, recentLessons, guess = null } = input;
  const me = game.myColor;
  const candidates = selectCandidates(parsed.moves, analysis, me);
  const mine = me === "w" ? analysis.white : analysis.black;
  const theirs = me === "w" ? analysis.black : analysis.white;
  const best = analysis.evals.reduce(
    (top, entry, index) => {
      const value = rank(entry.score, me);
      return value > top.value ? { value, index } : top;
    },
    { value: -Infinity, index: 0 },
  );
  const bestEval = analysis.evals[best.index];
  return {
    candidates,
    context: {
      game: {
        you_played: me === "w" ? "White" : "Black",
        result: OUTCOME_LABEL[game.outcome],
        ended_by: endingOf(game.termination),
        your_rating: me === "w" ? game.whiteRating : game.blackRating,
        opponent_rating: me === "w" ? game.blackRating : game.whiteRating,
        // In a pasted PGN this is free text written by someone else.
        opening: game.source === "pgn" ? null : game.opening,
        your_analysis: mine,
        opponent_analysis: theirs,
        your_best_evaluation: bestEval && {
          evaluation: describeScore(bestEval.score, me), after_move: Math.ceil(best.index / 2),
        },
      },
      moves: parsed.moves.map((move) => {
        const entry = analysis.evals[move.ply];
        return `${moveLabel(move.ply, move.san)} [${entry ? describeScore(entry.score, me) : "?"}]`;
      }),
      candidates: candidates.map((ply) => momentFacts(parsed.moves, analysis, ply, me)),
      your_guesses: guessFacts(parsed.moves, analysis, guess, me),
      time: timeFacts(parsed.moves, game.timeControl, candidates, me),
      history: historyFacts(patterns, recentLessons),
    },
  };
}
