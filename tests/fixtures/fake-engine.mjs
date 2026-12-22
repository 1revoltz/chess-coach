// Minimal UCI engine for tests: plays the first legal move and scores by material.
// FAKE_ENGINE_MODE: "crash" exits on the first search, "hang" never answers it.
import { createInterface } from "node:readline";
import { Chess } from "chess.js";

const VALUES = { p: 100, n: 300, b: 300, r: 500, q: 900, k: 0 };
let chess = new Chess();

createInterface({ input: process.stdin }).on("line", (line) => {
  if (line === "uci") console.log("id name Fake Engine\nuciok");
  else if (line === "isready") console.log("readyok");
  else if (line.startsWith("position fen ")) {
    const [fen, moves] = line.slice(13).split(" moves ");
    chess = new Chess(fen);
    for (const move of moves?.split(" ") ?? []) chess.move(move);
  } else if (line.startsWith("go ")) {
    if (process.env.FAKE_ENGINE_MODE === "crash") process.exit(3);
    if (process.env.FAKE_ENGINE_MODE === "hang") return;
    let score = 0;
    for (const piece of chess.board().flat()) {
      if (piece) score += piece.color === chess.turn() ? VALUES[piece.type] : -VALUES[piece.type];
    }
    const best = chess.moves({ verbose: true })[0].lan;
    console.log(`info depth 1 score cp ${score} nodes 1 pv ${best}`);
    console.log(`bestmove ${best}`);
  }
});
