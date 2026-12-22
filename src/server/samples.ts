import { readFileSync } from "node:fs";
import path from "node:path";
import { toStoredGame } from "./chesscom.js";
import { ROOT } from "./config.js";
import { SAMPLE_USER, type Store } from "./db.js";

/** Player name used inside samples/games.json. */
const SAMPLE_PLAYER = "sample-player";

/** Synthetic games in the same format as the Chess.com API. */
export function loadSamples(store: Store) {
  const { games } = JSON.parse(readFileSync(path.join(ROOT, "samples", "games.json"), "utf8")) as {
    games: unknown[];
  };
  store.transaction(() => {
    for (const raw of games) {
      const game = toStoredGame(raw, SAMPLE_PLAYER);
      if (game) store.addGame({ ...game, source: "sample", username: SAMPLE_USER });
    }
  });
}
