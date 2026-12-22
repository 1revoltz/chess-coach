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
  if (!data) return <p class="muted">Carregando…</p>;
  const { position, total } = data;
  if (!position) {
    return (
      <section class="card narrow">
        <h1>Treino</h1>
        <p>
          {total === 0
            ? "Ainda não há posições. Elas saem dos erros e capivaradas das suas partidas analisadas."
            : `Tudo em dia! Suas ${total} posições voltam nos próximos dias.`}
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
        <h1>Treino</h1>
        <span class="muted">{plural(position.dueCount, "posição para hoje", "posições para hoje")}</span>
      </div>
      <div class="review">
        <Board fen={shownFen} orientation={color} arrows={arrows} onMove={attempt ? undefined : (uci) => void submit(uci)} />
        <div class="card" aria-live="polite">
          <p>
            Partida contra <b>{position.opponent}</b>, {formatDate(position.endTime)}, lance {Math.ceil(ply / 2)}.
          </p>
          <p><b>Você joga de {color === "w" ? "brancas" : "pretas"}.</b> Encontre um lance melhor que o da partida.</p>
          {!attempt && <p class="muted">Antes de jogar: o que o adversário ameaça? Que peça está sem defesa?</p>}
          {attempt && !result && <p class="muted">Conferindo com o Stockfish…</p>}
          {error && <p class="notice error" role="alert">{error}</p>}
          {result && (
            <>
              <h2 class={`badge ${result.correct ? "win" : "loss"}`}>
                {result.exact ? "✓ Isso! É o melhor lance." : result.correct ? "✓ Bom lance! Também funciona." : "✗ Ainda não."}
              </h2>
              <p>
                Você jogou <b>{result.attemptSan}</b>.
                {!result.exact && <> O Stockfish prefere <b>{result.bestSan}</b>.</>}{" "}
                Na partida você jogou {position.playedSan} ({JUDGMENT_LABEL[position.judgment].toLowerCase()}).
              </p>
              <p class="muted">Linha do Stockfish: {result.line.join(" ")}</p>
              <div class="controls">
                <button class="primary" onClick={next}>Próxima posição</button>
                <a href={`#/game/${gameId}`}>Ver a partida</a>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
