import type { RatingSeries } from "../shared/types.js";
import type { StoredGame } from "./db.js";

/**
 * The player's rating after each game, one series per time class, the most played first. Ratings of different
 * time classes are separate scales. `games` must be sorted from newest to oldest.
 */
export function ratingSeries(games: StoredGame[]): RatingSeries[] {
  const rated = games.flatMap((game) => {
    const mine = game.myColor === "w";
    const rating = mine ? game.whiteRating : game.blackRating;
    if (rating === null) return [];
    const opponent = mine ? game.black : game.white;
    return [{ timeClass: game.timeClass, point: { gameId: game.id, endTime: game.endTime, opponent, outcome: game.outcome, rating } }];
  });
  return [...Map.groupBy(rated, ({ timeClass }) => timeClass)]
    .map(([timeClass, entries]) => ({ timeClass, points: entries.map(({ point }) => point).reverse() }))
    .sort((a, b) => b.points.length - a.points.length || a.timeClass.localeCompare(b.timeClass));
}
