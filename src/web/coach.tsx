import { useState } from "preact/hooks";
import { MOMENT_CATEGORIES, PUZZLE_THEMES } from "../shared/labels.js";
import type { AppStatus, GameDetail } from "../shared/types.js";
import { api, messageOf } from "./api.js";

function Unverified({ moves }: { moves: string[] }) {
  if (moves.length === 0) return null;
  return (
    <p class="notice warning">
      Cuidado: o coach citou {moves.join(", ")}, que não {moves.length === 1 ? "está" : "estão"} na partida nem na
      análise do Stockfish. Desconfie dessa parte.
    </p>
  );
}

export function CoachPanel(props: {
  detail: GameDetail;
  status: AppStatus;
  ply: number;
  /** Opens the position before this ply on the board. */
  onSelect: (ply: number) => void;
  reload: () => void;
}) {
  const { detail, status, ply, onSelect, reload } = props;
  const { lesson, messages, moves, game, analysis } = detail;
  const [busy, setBusy] = useState<"lesson" | "question" | null>(null);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const waiting = busy !== null || detail.coachBusy;
  const viewed = moves[ply - 1];

  const run = async (kind: "lesson" | "question", url: string, body?: unknown) => {
    setBusy(kind);
    setError(null);
    try {
      await api("POST", url, body);
      if (kind === "question") setQuestion("");
      reload();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(null);
    }
  };
  const askLesson = () => {
    if (lesson && !confirm("Pedir uma lição nova apaga esta e a conversa. Continuar?")) return;
    void run("lesson", `/api/games/${game.id}/coach`);
  };

  return (
    <section class="card coach">
      <div class="toolbar">
        <h2>Coach</h2>
        {analysis && (
          <button class={lesson ? "" : "primary"} disabled={waiting} onClick={askLesson}>
            {busy === "lesson" ? "O coach está analisando…" : lesson ? "Pedir nova lição" : "Explicar meus erros"}
          </button>
        )}
        {lesson && <span class="muted small">modelo: {lesson.model}</span>}
      </div>
      {!analysis && <p class="muted">O coach precisa da análise do Stockfish primeiro.</p>}
      {status.coach.simulated && <p class="notice warning"><b>Coach simulado.</b> As respostas são de teste, não do Claude.</p>}
      {analysis && !lesson && !waiting && (
        <p class="muted">Usa o seu plano Claude, e só quando você clicar. Pode levar cerca de um minuto.</p>
      )}
      {detail.coachBusy && busy === null && (
        <p class="muted">O coach ainda está respondendo. <button onClick={reload}>Atualizar</button></p>
      )}
      {error && <p class="notice error" role="alert">{error}</p>}
      {lesson && (
        <div class="lesson">
          {lesson.simulated && !status.coach.simulated && <p class="notice warning">Esta lição veio do coach simulado.</p>}
          <p class="summary">{lesson.summary}</p>
          <Unverified moves={lesson.unverifiedMoves} />
          <ol>
            {lesson.moments.map((moment) => {
              const move = moves[moment.ply - 1];
              const best = analysis?.evals[moment.ply - 1]?.line[0];
              return (
                <li key={moment.ply}>
                  <h3>
                    <button onClick={() => onSelect(moment.ply)}>
                      Lance {Math.ceil(moment.ply / 2)}: joguei {move?.san}{best ? `, melhor era ${best}` : ""}
                    </button>{" "}
                    <span class="muted small">{MOMENT_CATEGORIES[moment.category]}</span>
                  </h3>
                  <p>{moment.explanation}</p>
                  <p>{moment.betterWhy}</p>
                  <p class="check"><b>Pergunte-se:</b> {moment.checkQuestion}</p>
                </li>
              );
            })}
          </ol>
          {lesson.timeUsage && <p><b>Tempo:</b> {lesson.timeUsage}</p>}
          <p class="takeaway"><b>Lição:</b> {lesson.lesson}</p>
          <p>
            <b>Treino:</b>{" "}
            <a href={`https://lichess.org/training/${lesson.puzzleTheme}`} target="_blank" rel="noreferrer">
              puzzles de {PUZZLE_THEMES[lesson.puzzleTheme] ?? lesson.puzzleTheme} no Lichess
            </a>
          </p>
          <div class="chat" aria-live="polite">
            {messages.map((message, index) => (
              <div key={index} class={`message ${message.role}`}>
                <b>{message.role === "user" ? "Você" : "Coach"}</b>
                <p>{message.text}</p>
                <Unverified moves={message.unverifiedMoves} />
              </div>
            ))}
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run("question", `/api/games/${game.id}/coach/messages`, { question, ply: ply || null });
            }}
          >
            <label>
              Pergunte ao coach
              <textarea
                rows={2} maxLength={2000} required value={question}
                onInput={(event) => setQuestion(event.currentTarget.value)}
              />
              {viewed && (
                <small class="muted">
                  O coach também vê o lance aberto no tabuleiro: {Math.ceil(viewed.ply / 2)}
                  {viewed.color === "w" ? "." : "..."}{viewed.san}
                </small>
              )}
            </label>
            <button class="primary" disabled={waiting}>{busy === "question" ? "Respondendo…" : "Perguntar"}</button>
          </form>
        </div>
      )}
    </section>
  );
}
