import { Chess } from "chess.js";
import { useMemo, useState } from "preact/hooks";
import { JUDGMENT_LABEL } from "../shared/labels.js";
import type { TrainingPosition, TrainingResult } from "../shared/types.js";
import { api, messageOf, useData } from "./api.js";
import { Board, type BoardArrow } from "./board.js";
import { formatDate, plural } from "./format.js";

function toUci(fen: string, san: string): string | null {
  try {
    return new Chess(fen).move(san).lan;
  } catch {
    return null;
  }
}

export function TrainingPage() {
  const { data, error, reload } = useData<{ position: TrainingPosition | null; total: number }>("/api/training");
  if (error) return <p class="notice error">{error}</p>;
  if (!data) return <p class="muted">Loading…</p>;
  const { position, total } = data;
  if (!position) {
    return (
      <section class="card narrow">
        <h1>Training</h1>
        <p>
          {total === 0
            ? "No positions yet. They come from the mistakes and blunders in your analyzed games."
            : `All done! Your ${total} positions come back over the next days.`}
        </p>
      </section>
    );
  }
  return <Exercise key={`${position.gameId}/${position.ply}`} position={position} next={reload} />;
}

function Exercise({ position, next }: { position: TrainingPosition; next: () => void }) {
  const { gameId, ply, fen, color } = position;
  const [attempt, setAttempt] = useState<string | null>(null);
  const [result, setResult] = useState<TrainingResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const shownFen = useMemo(() => {
    if (!attempt || result) return fen;
    const chess = new Chess(fen);
    chess.move(attempt);
    return chess.fen();
  }, [fen, attempt, result]);

  const submit = async (uci: string) => {
    setAttempt(uci);
    setError(null);
    try {
      setResult(await api<TrainingResult>("POST", "/api/training", { gameId, ply, uci }));
    } catch (failure) {
      setAttempt(null);
      setError(messageOf(failure));
    }
  };

  const arrows: BoardArrow[] = [];
  if (result && attempt) {
    const best = toUci(fen, result.bestSan);
    if (!result.exact) arrows.push({ uci: attempt, kind: result.correct ? "info" : "danger" });
    if (best) arrows.push({ uci: best, kind: "success" });
  }

  return (
    <section>
      <div class="toolbar">
        <h1>Training</h1>
        <span class="muted">{plural(position.dueCount, "position for today", "positions for today")}</span>
      </div>
      <div class="review">
        <Board fen={shownFen} orientation={color} arrows={arrows} onMove={attempt ? undefined : (uci) => void submit(uci)} />
        <div class="card" aria-live="polite">
          <p>
            Game against <b>{position.opponent}</b>, {formatDate(position.endTime)}, move {Math.ceil(ply / 2)}.
          </p>
          <p><b>You play {color === "w" ? "White" : "Black"}.</b> Find a better move than the one in the game.</p>
          {!attempt && <p class="muted">Before you move: what is your opponent threatening? Which piece is undefended?</p>}
          {attempt && !result && <p class="muted">Checking with Stockfish…</p>}
          {error && <p class="notice error" role="alert">{error}</p>}
          {result && (
            <>
              <h2 class={`badge ${result.correct ? "win" : "loss"}`}>
                {result.exact ? "✓ Yes! That is the best move." : result.correct ? "✓ Good move! It works too." : "✗ Not yet."}
              </h2>
              <p>
                You played <b>{result.attemptSan}</b>.
                {!result.exact && <> Stockfish prefers <b>{result.bestSan}</b>.</>}{" "}
                In the game you played {position.playedSan} ({JUDGMENT_LABEL[position.judgment].toLowerCase()}).
              </p>
              <p class="muted">Stockfish line: {result.line.join(" ")}</p>
              <div class="controls">
                <button class="primary" onClick={next}>Next position</button>
                <a href={`#/game/${gameId}`}>See the game</a>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
