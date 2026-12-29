import { z } from "zod";
import { DECISIVE_PHASES, MAIN_ERRORS, PHASE_LABEL, PUZZLE_THEMES } from "../../shared/labels.js";
import type { Lesson, PatternBucket, Review } from "../../shared/types.js";
import { type AnalyzedGame, openingFamily } from "../patterns.js";
import { parseGame, parseTimeControl } from "../pgn.js";

/** New analyzed games needed before a review is offered. */
export const REVIEW_EVERY = 5;
const MAX_PATTERNS = 3;
const MAX_THEMES = 3;
const MAX_LESSONS = 10;
const MINIMUM_OPENING_GAMES = 3;
const MINIMUM_PHASE_MOVES = 20;
const FAST_SECONDS = 5;
/** Shares of the starting time. */
const CALM_CLOCK = 0.2;
const LOW_CLOCK = 0.1;
const MINIMUM_RATE_MOVES = 20;
const MINIMUM_RATE_BLUNDERS = 5;
const CLEAR_DIFFERENCE = 1.5;

export interface ReviewedGame extends AnalyzedGame {
  lesson: Lesson | null;
}

/** A fact computed here. The coach refers to it by id, and the screen shows the text as it is. */
export interface Observation {
  id: string;
  text: string;
}

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const round = (value: number) => Math.round(value * 10) / 10;
const sideOf = ({ game, analysis }: AnalyzedGame) => (game.myColor === "w" ? analysis.white : analysis.black);
const acplOf = (games: AnalyzedGame[]) => Math.round(average(games.map((entry) => sideOf(entry).acpl)));
const blundersOf = (games: AnalyzedGame[]) => round(average(games.map((entry) => sideOf(entry).blunders)));

function record(games: AnalyzedGame[]): Pick<PatternBucket, "wins" | "draws" | "losses"> {
  const count = (outcome: string) => games.filter(({ game }) => game.outcome === outcome).length;
  return { wins: count("win"), draws: count("draw"), losses: count("loss") };
}

/** The most frequent value, only when it repeats and nothing ties with it. */
function mostFrequent<T>(values: T[]): { value: T; count: number } | null {
  const [first, second] = [...Map.groupBy(values, (value) => value)]
    .map(([value, group]) => ({ value, count: group.length }))
    .sort((a, b) => b.count - a.count);
  return first && first.count >= 2 && first.count > (second?.count ?? 0) ? first : null;
}

/**
 * Blunder rates of two groups of moves, or null unless the first is clearly worse. A count alone misleads:
 * "most blunders were fast" says nothing when most moves are fast.
 */
function compareBlunders(group: { blunder: boolean }[], others: { blunder: boolean }[]) {
  if (group.length < MINIMUM_RATE_MOVES || others.length < MINIMUM_RATE_MOVES) return null;
  const blunders = group.filter((move) => move.blunder).length;
  const rate = blunders / group.length;
  const otherRate = others.filter((move) => move.blunder).length / others.length;
  if (blunders < MINIMUM_RATE_BLUNDERS || rate < otherRate * CLEAR_DIFFERENCE) return null;
  return { rate: Math.round(100 * rate), otherRate: Math.round(100 * otherRate) };
}

/** The player's own moves of a game with their judgment and clock. */
function ownMoves({ game, analysis }: AnalyzedGame) {
  const base = parseTimeControl(game.timeControl)?.base ?? null;
  return parseGame(game.pgn, game.timeControl).moves
    .filter((move) => move.color === game.myColor)
    .map((move) => ({
      phase: move.phase,
      cpLoss: analysis.moves[move.ply - 1]?.cpLoss ?? 0,
      blunder: analysis.moves[move.ply - 1]?.judgment === "blunder",
      spent: move.spent,
      clockShare: base && move.clock !== null ? move.clock / base : null,
    }));
}

/**
 * Facts about the games under review. `reviewed` are the new games and `earlier` the analyzed games before
 * them, both from newest to oldest.
 */
export function buildObservations(reviewed: ReviewedGame[], earlier: AnalyzedGame[]): Observation[] {
  const observations: Observation[] = [];
  const add = (id: string, text: string) => observations.push({ id, text });

  const { wins, draws, losses } = record(reviewed);
  add("overall",
    `${reviewed.length} games: ${wins} won, ${draws} drawn, ${losses} lost. ` +
    `Average ACPL ${acplOf(reviewed)}, ${blundersOf(reviewed)} blunders per game.`);

  const errors = reviewed.flatMap(({ lesson }) => lesson?.mainError ?? []);
  const error = mostFrequent(errors);
  if (error) {
    add("main_error", `Most frequent main error: ${MAIN_ERRORS[error.value]}, in ${error.count} of ${errors.length} games with one named by the coach.`);
  }
  const decided = reviewed.flatMap(({ lesson }) => lesson?.decisivePhase ?? []);
  const phase = mostFrequent(decided);
  if (phase) {
    add("decisive_phase", `Most frequent decisive phase: ${DECISIVE_PHASES[phase.value]}, in ${phase.count} of ${decided.length} games with one named by the coach.`);
  }

  const moves = reviewed.flatMap(ownMoves);
  const phases = [...Map.groupBy(moves, (move) => move.phase)]
    .filter(([, group]) => group.length >= MINIMUM_PHASE_MOVES)
    .map(([key, group]) => ({
      label: PHASE_LABEL[key],
      moves: group.length,
      acpl: Math.round(average(group.map((move) => move.cpLoss))),
      blunders: group.filter((move) => move.blunder).length,
    }))
    .sort((a, b) => b.acpl - a.acpl);
  const [worst, ...others] = phases;
  if (worst && others.length > 0) {
    add("weakest_phase",
      `Weakest phase: ${worst.label}, with ACPL ${worst.acpl} and ${worst.blunders} blunders in ${worst.moves} moves ` +
      `(${others.map((other) => `${other.label} ${other.acpl}`).join(", ")}).`);
  }

  // Openings need every analyzed game: five new ones rarely repeat an opening three times.
  const all = [...reviewed, ...earlier];
  const overall = acplOf(all);
  // The opening of a pasted PGN is free text, so it never reaches the coach.
  const named = all.filter(({ game }) => game.source !== "pgn");
  const [opening] = [...Map.groupBy(named, ({ game }) => `${openingFamily(game.opening)} (${game.myColor === "w" ? "White" : "Black"})`)]
    .filter(([, group]) => group.length >= MINIMUM_OPENING_GAMES && acplOf(group) > overall)
    .sort(([, a], [, b]) => acplOf(b) - acplOf(a));
  if (opening) {
    const [name, group] = opening;
    const score = record(group);
    add("weakest_opening",
      `Weakest opening: ${name}, ACPL ${acplOf(group)} in ${group.length} games against ${overall} in all analyzed games ` +
      `(${score.wins} won, ${score.draws} drawn, ${score.losses} lost).`);
  }

  // Only within one time class: rapid games against blitz games would show a trend that is not there.
  const timeClass = [...Map.groupBy(reviewed, ({ game }) => game.timeClass)].sort(([, a], [, b]) => b.length - a.length)[0]?.[0];
  const sameClass = all.filter(({ game }) => game.timeClass === timeClass);
  const [latest, before] = [sameClass.slice(0, REVIEW_EVERY), sameClass.slice(REVIEW_EVERY)];
  if (timeClass && before.length >= REVIEW_EVERY) {
    add("trend",
      `Last ${latest.length} ${timeClass} games against the ${before.length} before them: ACPL ${acplOf(latest)} against ` +
      `${acplOf(before)}, ${blundersOf(latest)} blunders per game against ${blundersOf(before)}.`);
  }

  for (const [key, games] of Map.groupBy(reviewed, ({ game }) => game.timeClass)) {
    // Opening moves are fast and rarely lose anything, so they would hide the difference.
    const timed = games.flatMap(ownMoves).flatMap(({ phase: part, blunder, spent, clockShare }) =>
      part !== "opening" && spent !== null && clockShare !== null ? [{ blunder, spent, clockShare }] : [],
    );
    const calm = timed.filter((move) => move.clockShare >= CALM_CLOCK);
    const fast = compareBlunders(calm.filter((move) => move.spent < FAST_SECONDS), calm.filter((move) => move.spent >= FAST_SECONDS));
    if (fast) {
      add(`fast_moves_${key}`,
        `In ${key} games, with time on the clock, ${fast.rate}% of the moves played in under ${FAST_SECONDS} seconds were ` +
        `blunders, against ${fast.otherRate}% of the slower ones.`);
    }
    const late = compareBlunders(
      timed.filter((move) => move.clockShare < LOW_CLOCK), timed.filter((move) => move.clockShare >= LOW_CLOCK),
    );
    if (late) {
      add(`time_trouble_${key}`,
        `In ${key} games, ${late.rate}% of the moves with less than a tenth of the starting time left were blunders, ` +
        `against ${late.otherRate}% of the others.`);
    }
  }
  return observations;
}

export function buildReviewContext(reviewed: ReviewedGame[], observations: Observation[], previous: Review | null) {
  return {
    observations: observations.map(({ id, text }) => ({ id, fact: text })),
    lessons: reviewed.flatMap(({ lesson }) => (lesson ? [lesson.lesson] : [])).slice(0, MAX_LESSONS),
    previous_review: previous && { focus: previous.focus, goal: previous.goal },
  };
}

const replySchema = z.object({
  patterns: z.array(z.object({ observation: z.string(), explanation: z.string().trim().min(1), advice: z.string().trim().min(1) })),
  progress: z.string(),
  focus: z.string().trim().min(1),
  goal: z.string().trim().min(1),
  puzzle_themes: z.array(z.string()),
});

/** Patterns can only point to observations that were sent. */
export function reviewJsonSchema(observations: Observation[]) {
  const text = (description: string) => ({ type: "string", description });
  const object = (properties: Record<string, unknown>) => ({
    type: "object", additionalProperties: false, required: Object.keys(properties), properties,
  });
  return object({
    patterns: {
      type: "array", maxItems: MAX_PATTERNS, description: "The 2 or 3 observations that matter most.",
      items: object({
        observation: { type: "string", enum: observations.map(({ id }) => id), description: "id of the observation." },
        explanation: text("What it means for the player."),
        advice: text("What to do about it during a game."),
      }),
    },
    progress: text("One sentence comparing with the previous focus. Empty if there is no previous review."),
    focus: text("The one thing to train for the next one or two weeks, in one sentence."),
    goal: text("A simple goal the player can check in the next five games."),
    puzzle_themes: { type: "array", maxItems: MAX_THEMES, items: { type: "string", enum: Object.keys(PUZZLE_THEMES) } },
  });
}

type ReviewText = Pick<Review, "patterns" | "progress" | "focus" | "goal" | "puzzleThemes">;

/** Null when the reply does not follow the format or cites nothing that was sent. */
export function parseReview(raw: unknown, observations: Observation[], hasPrevious: boolean): ReviewText | null {
  const result = replySchema.safeParse(raw);
  if (!result.success) return null;
  const { data } = result;
  const facts = new Map(observations.map(({ id, text }) => [id, text]));
  const patterns = data.patterns.flatMap(({ observation, explanation, advice }) => {
    const fact = facts.get(observation);
    facts.delete(observation);
    return fact ? [{ observation, fact, explanation, advice }] : [];
  }).slice(0, MAX_PATTERNS);
  if (patterns.length === 0) return null;
  return {
    patterns,
    progress: hasPrevious && data.progress.trim() ? data.progress : null,
    focus: data.focus,
    goal: data.goal,
    puzzleThemes: [...new Set(data.puzzle_themes)].filter((theme) => theme in PUZZLE_THEMES).slice(0, MAX_THEMES),
  };
}
