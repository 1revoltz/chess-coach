import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { compareGuesses, MAX_GUESSES } from "../shared/guesses.js";
import type { GameDetail, GameMove } from "../shared/types.js";
import { api, messageOf } from "./api.js";
import { plural } from "./format.js";

const label = (move: GameMove | undefined) =>
  move ? `${Math.ceil(move.ply / 2)}${move.color === "w" ? "." : "..."}${move.san}` : "?";

/** Shown instead of the analysis until the player marks some moves or skips. */
export function GuessCard(props: {
  detail: GameDetail;
  ply: number;
  marked: number[];
  onToggle: (ply: number) => void;
  onSelect: (ply: number) => void;
  onDone: () => void;
}) {
  const { detail, ply, marked, onToggle, onSelect, onDone } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const move = detail.moves[ply - 1];
  const mine = move?.color === detail.game.myColor;
  const isMarked = marked.includes(ply);

  const send = async (plies: number[]) => {
    setBusy(true);
    setError(null);
    try {
      await api("POST", `/api/games/${detail.game.id}/guess`, { plies });
      onDone();
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  };

  return (
    <div class="card guess">
      <h2>Where did you go wrong?</h2>
      <p>
        The analysis is ready but hidden. Go through the game and mark up to {MAX_GUESSES} of your own moves that you think
        were mistakes. Then compare with Stockfish.
      </p>
      <div class="controls">
        <button disabled={!mine || (!isMarked && marked.length >= MAX_GUESSES)} onClick={() => onToggle(ply)}>
          {mine ? `${isMarked ? "Unmark" : "Mark"} ${label(move)}` : "Go to one of your moves"}
        </button>
        {marked.map((entry) => (
          <button key={entry} class="marked" onClick={() => onSelect(entry)}>⚑ {label(detail.moves[entry - 1])}</button>
        ))}
      </div>
      <div class="controls">
        <button class="primary" disabled={busy || marked.length === 0} onClick={() => void send(marked)}>
          Compare with Stockfish
        </button>
        <button disabled={busy} onClick={() => void send([])}>Skip</button>
        <span class="muted small">You can turn this off in Settings.</span>
      </div>
      {error && <p class="notice error" role="alert">{error}</p>}
    </div>
  );
}

/** How the marked moves compare with the analysis. Nothing when the player skipped. */
export function GuessReport({ detail, onSelect }: { detail: GameDetail; onSelect: (ply: number) => void }) {
  const { analysis, guess, moves, game } = detail;
  if (!analysis || !guess || guess.plies.length === 0) return null;
  const { found, small, fine, missed } = compareGuesses(guess.plies, moves, analysis.moves, game.myColor);
  const row = (title: ComponentChildren, plies: number[]) =>
    plies.length > 0 && (
      <p class="controls">
        {title}
        {plies.map((ply) => <button key={ply} onClick={() => onSelect(ply)}>{label(moves[ply - 1])}</button>)}
      </p>
    );
  return (
    <div class="card guess">
      <h2>Your guesses</h2>
      <p>
        {found.length + missed.length === 0
          ? "Stockfish found no mistakes or blunders of yours in this game."
          : `${found.length} of the ${plural(guess.plies.length, "move", "moves")} you marked ${found.length === 1 ? "was a real error" : "were real errors"}. ` +
            `The game had ${plural(found.length + missed.length, "error", "errors")} of yours in all.`}
      </p>
      {row(<b class="badge win">✓ Found</b>, found)}
      {row(<b>Only an inaccuracy</b>, small)}
      {row(<b>Not an error</b>, fine)}
      {row(<b class="badge loss">✗ Missed</b>, missed)}
    </div>
  );
}
