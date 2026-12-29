import type { RatingSeries } from "../shared/types.js";
import type { StoredGame } from "./db.js";

/**
 * The player's rating after each game, one series per site and time class, the most played first. Those are all
 * separate scales, and the scale of a pasted PGN is unknown. `games` must be sorted from newest to oldest.
 */
export function ratingSeries(games: StoredGame[]): RatingSeries[] {
  const rated = games.flatMap((game) => {
    const mine = game.myColor === "w";
    const rating = mine ? game.whiteRating : game.blackRating;
    if (rating === null || game.source === "pgn") return [];
    const opponent = mine ? game.black : game.white;
    return [{ source: game.source, timeClass: game.timeClass, point: { gameId: game.id, endTime: game.endTime, opponent, outcome: game.outcome, rating } }];
  });
  return [...Map.groupBy(rated, ({ source, timeClass }) => `${source}/${timeClass}`)]
    .flatMap(([, entries]) => {
      const [first] = entries;
      return first ? [{ source: first.source, timeClass: first.timeClass, points: entries.map(({ point }) => point).reverse() }] : [];
    })
    .sort((a, b) => b.points.length - a.points.length || a.timeClass.localeCompare(b.timeClass) || a.source.localeCompare(b.source));
}
