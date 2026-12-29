import { Chess } from "chess.js";
import { useCallback, useRef, useState } from "preact/hooks";
import { JUDGMENT_LABEL, JUDGMENT_NAG } from "../shared/labels.js";
import { formatScore } from "../shared/score.js";
import type { TryResult } from "../shared/types.js";
import { api, messageOf } from "./api.js";

interface Step {
  uci: string;
  san: string;
  fen: string;
  /** Null while Stockfish is thinking. */
  result: TryResult | null;
}

interface Trial {
  /** Moves of the game before the first tried move. */
  ply: number;
  startFen: string;
  steps: Step[];
}

/** Moves tried on the board, starting from a position of the game. */
export function useTrial(gameId: string) {
  const [trial, setTrial] = useState<Trial | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Answers for a line that was already undone or closed are ignored.
  const request = useRef(0);

  const show = useCallback((next: Trial | null) => {
    request.current++;
    setError(null);
    setTrial(next && next.steps.length > 0 ? next : null);
  }, []);
  const clear = useCallback(() => show(null), [show]);

  const play = async (uci: string, start: { ply: number; fen: string }) => {
    const current = trial ?? { ply: start.ply, startFen: start.fen, steps: [] };
    const chess = new Chess(current.steps.at(-1)?.fen ?? current.startFen);
    const { san } = chess.move(uci);
    const step = { uci, san, fen: chess.fen(), result: null };
    show({ ...current, steps: [...current.steps, step] });
    const id = request.current;
    try {
      const moves = [...current.steps.map((entry) => entry.uci), uci];
      const result = await api<TryResult>("POST", `/api/games/${gameId}/try`, { ply: current.ply, moves });
      if (id === request.current) setTrial({ ...current, steps: [...current.steps, { ...step, result }] });
    } catch (failure) {
      if (id !== request.current) return;
      show(current);
      setError(messageOf(failure));
    }
  };
  const undo = () => trial && show({ ...trial, steps: trial.steps.slice(0, -1) });

  const last = trial?.steps.at(-1) ?? null;
  return { trial, last, busy: last !== null && last.result === null, error, play, undo, clear };
}

/** `12.Nf3 Nc6 13.Bb5`, numbered from the position where the line starts. */
export function numbered({ startFen, steps }: Trial): string {
  const fields = startFen.split(" ");
  const offset = (Number(fields[5]) - 1) * 2 + (fields[1] === "b" ? 1 : 0);
  return steps
    .map(({ san }, index) => {
      const half = offset + index;
      const number = Math.floor(half / 2) + 1;
      return half % 2 === 0 ? `${number}.${san}` : index === 0 ? `${number}...${san}` : san;
    })
    .join(" ");
}

export function TrialCard({ state, onReply }: { state: ReturnType<typeof useTrial>; onReply: (uci: string) => void }) {
  const { trial, last, undo, clear } = state;
  if (!trial || !last) return null;
  const { result } = last;
  const reply = result?.replyUci;
  return (
    <div class={`card verdict trial ${result?.judgment ?? ""}`}>
      <div>Trying: <b>{numbered(trial)}</b></div>
      <div aria-live="polite">
        {!result ? <span class="muted">Checking with Stockfish…</span> : (
          <>
            <strong>
              {result.judgment ? `${JUDGMENT_LABEL[result.judgment]} ${JUDGMENT_NAG[result.judgment]}`
                : result.bestSan === result.san ? "✓ Best move" : "✓ Good move"}
            </strong>
            {result.judgment && result.bestSan && <> Best was <b>{result.bestSan}</b>.</>}
            <div class="muted">
              Evaluation: {formatScore(result.before)} → {formatScore(result.after)}
              {result.line.length > 0 && <> · {result.judgment ? "Refutation" : "Stockfish continues"}: {result.line.join(" ")}</>}
            </div>
          </>
        )}
      </div>
      <div class="controls">
        {reply && <button onClick={() => onReply(reply)}>Play the reply {result.line[0]}</button>}
        <button onClick={undo}>Undo</button>
        <button onClick={clear}>Back to the game</button>
      </div>
    </div>
  );
}
