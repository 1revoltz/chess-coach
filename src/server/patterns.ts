import type { Color } from "../shared/score.js";
import type { Analysis, Outcome, PatternBucket, Patterns, Phase } from "../shared/types.js";
import type { StoredGame } from "./db.js";
import { parseGame } from "./pgn.js";

/** Below this, any "pattern" would be noise. */
export const MINIMUM_GAMES = 5;
const RECENT_GAMES = 30;

export interface AnalyzedGame {
  game: StoredGame;
  analysis: Analysis;
}

const PHASES: Phase[] = ["opening", "middlegame", "endgame"];
const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
const round = (value: number) => Math.round(value * 10) / 10;

/** Groups variations: `Pirc Defense Classical Variation` and `Pirc Defense: Classical Variation` become `Pirc Defense`. */
export function openingFamily(name: string | null): string {
  const main = name?.split(":")[0];
  return main?.match(/^.*?\b(?:Defense|Opening|Game|Gambit|System|Attack)\b/)?.[0] ?? main ?? "Unnamed";
}

function record(outcomes: Outcome[]) {
  const count = (kind: Outcome) => outcomes.filter((outcome) => outcome === kind).length;
  return { wins: count("win"), draws: count("draw"), losses: count("loss") };
}

/** `games` must be sorted from newest to oldest. */
export function computePatterns(games: AnalyzedGame[]): Patterns {
  if (games.length < MINIMUM_GAMES) {
    return { minimumGames: MINIMUM_GAMES, analyzedGames: games.length, data: null };
  }
  const mine = ({ game, analysis }: AnalyzedGame) => (game.myColor === "w" ? analysis.white : analysis.black);

  const byPhase = new Map(PHASES.map((phase) => [phase, { losses: [] as number[], blunders: 0, mistakes: 0 }]));
  for (const { game, analysis } of games) {
    for (const move of parseGame(game.pgn, game.timeControl).moves) {
      const judged = analysis.moves[move.ply - 1];
      const bucket = byPhase.get(move.phase);
      if (move.color !== (game.myColor satisfies Color) || !judged || !bucket) continue;
      bucket.losses.push(judged.cpLoss);
      if (judged.judgment === "blunder") bucket.blunders++;
      if (judged.judgment === "mistake") bucket.mistakes++;
    }
  }

  const byOpening = Map.groupBy(
    games,
    ({ game }) => `${openingFamily(game.opening)} (${game.myColor === "w" ? "White" : "Black"})`,
  );
  const openings = [...byOpening].map(([key, group]): PatternBucket => ({
    key,
    games: group.length,
    ...record(group.map(({ game }) => game.outcome)),
    acpl: Math.round(average(group.map((entry) => mine(entry).acpl))),
    blundersPerGame: round(average(group.map((entry) => mine(entry).blunders))),
  }));

  return {
    minimumGames: MINIMUM_GAMES,
    analyzedGames: games.length,
    data: {
      acpl: Math.round(average(games.map((entry) => mine(entry).acpl))),
      blundersPerGame: round(average(games.map((entry) => mine(entry).blunders))),
      mistakesPerGame: round(average(games.map((entry) => mine(entry).mistakes))),
      record: record(games.map(({ game }) => game.outcome)),
      recent: games
        .slice(0, RECENT_GAMES)
        .reverse()
        .map((entry) => ({
          gameId: entry.game.id,
          endTime: entry.game.endTime,
          opponent: entry.game.myColor === "w" ? entry.game.black : entry.game.white,
          outcome: entry.game.outcome,
          acpl: mine(entry).acpl,
          blunders: mine(entry).blunders,
        })),
      phases: PHASES.map((phase) => {
        const bucket = byPhase.get(phase) ?? { losses: [], blunders: 0, mistakes: 0 };
        return {
          phase,
          moves: bucket.losses.length,
          acpl: Math.round(average(bucket.losses)),
          blunders: bucket.blunders,
          mistakes: bucket.mistakes,
        };
      }),
      openings: openings.sort((a, b) => b.games - a.games || a.key.localeCompare(b.key)),
    },
  };
}
