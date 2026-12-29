import { useEffect, useRef, useState } from "preact/hooks";
import { DECISIVE_PHASES, MAIN_ERRORS, MOMENT_CATEGORIES, PUZZLE_THEMES } from "../shared/labels.js";
import type { AppStatus, GameDetail } from "../shared/types.js";
import { api, messageOf } from "./api.js";
import { numbered, type useTrial } from "./explore.js";
import { describeUsage } from "./usage.js";

function Unverified({ moves }: { moves: string[] }) {
  if (moves.length === 0) return null;
  return (
    <p class="notice warning">
      Careful: the coach mentioned {moves.join(", ")}, which {moves.length === 1 ? "is" : "are"} not in the game or in the
      Stockfish analysis. Do not trust that part.
    </p>
  );
}

export function CoachPanel(props: {
  detail: GameDetail;
  status: AppStatus;
  ply: number;
  /** Moves being tried on the board: a question is about them. */
  tried: ReturnType<typeof useTrial>;
  /** Opens the position before this ply on the board. */
  onSelect: (ply: number) => void;
  reload: () => void;
}) {
  const { detail, status, ply, tried, onSelect, reload } = props;
  const { lesson, messages, moves, game, analysis, usage } = detail;
  const [busy, setBusy] = useState<"lesson" | "question" | null>(null);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const waiting = busy !== null || detail.coachBusy;
  const viewed = moves[ply - 1];

  // A new answer scrolls the panel, never the page, to the question it belongs to.
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef(messages.length);
  useEffect(() => {
    if (messages.length > shown.current) {
      const asked = [...(scroller.current?.querySelectorAll<HTMLElement>(".message.user") ?? [])].at(-1);
      if (asked) scroller.current?.scrollTo({ top: asked.offsetTop, behavior: "smooth" });
    }
    shown.current = messages.length;
  }, [messages.length]);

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
    if (lesson && !confirm("A new lesson replaces this one and deletes the conversation. Continue?")) return;
    void run("lesson", `/api/games/${game.id}/coach`);
  };

  return (
    <section class="card coach">
      <div class="toolbar">
        <h2>Coach</h2>
        {analysis && (
          <button class={lesson ? "" : "primary"} disabled={waiting} onClick={askLesson}>
            {busy === "lesson" ? "The coach is analyzing…" : lesson ? "Ask for a new lesson" : "Explain my mistakes"}
          </button>
        )}
        {lesson && <span class="muted small">model: {lesson.model}</span>}
        {usage && <span class="muted small">this game: {describeUsage(usage)}</span>}
      </div>
      <div class="coach-scroll" ref={scroller}>
        {!analysis && <p class="muted">The coach needs the Stockfish analysis first.</p>}
        {status.coach.simulated && <p class="notice warning"><b>Simulated coach.</b> The answers are test data, not from Claude.</p>}
        {analysis && !lesson && !waiting && (
          <p class="muted">Uses your Claude plan, and only when you click. It can take about a minute.</p>
        )}
        {detail.coachBusy && busy === null && (
          <p class="muted">The coach is still answering. <button onClick={reload}>Refresh</button></p>
        )}
        {lesson && (
          <div class="lesson">
            {lesson.simulated && !status.coach.simulated && <p class="notice warning">This lesson came from the simulated coach.</p>}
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
                        Move {Math.ceil(moment.ply / 2)}: I played {move?.san}{best ? `, best was ${best}` : ""}
                      </button>{" "}
                      <span class="muted small">{MOMENT_CATEGORIES[moment.category]}</span>
                    </h3>
                    <p>{moment.explanation}</p>
                    <p>{moment.betterWhy}</p>
                    <p class="check"><b>Ask yourself:</b> {moment.checkQuestion}</p>
                  </li>
                );
              })}
            </ol>
            {lesson.timeUsage && <p><b>Clock:</b> {lesson.timeUsage}</p>}
            <p class="takeaway"><b>Lesson:</b> {lesson.lesson}</p>
            {(lesson.decisivePhase || lesson.mainError) && (
              <p>
                {lesson.decisivePhase && <><b>Decisive phase:</b> {DECISIVE_PHASES[lesson.decisivePhase]}{" "}</>}
                {lesson.mainError && <><b>Main error:</b> {MAIN_ERRORS[lesson.mainError]}</>}
              </p>
            )}
            <p>
              <b>Practice:</b>{" "}
              <a href={`https://lichess.org/training/${lesson.puzzleTheme}`} target="_blank" rel="noreferrer">
                {PUZZLE_THEMES[lesson.puzzleTheme] ?? lesson.puzzleTheme} puzzles on Lichess
              </a>
            </p>
            <div class="chat" aria-live="polite">
              {messages.map((message, index) => (
                <div key={index} class={`message ${message.role}`}>
                  <b>{message.role === "user" ? "You" : "Coach"}</b>
                  {message.tried && <span class="muted small"> about {message.tried.label}</span>}
                <p>{message.text}</p>
                  <Unverified moves={message.unverifiedMoves} />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {error && <p class="notice error" role="alert">{error}</p>}
      {lesson && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run("question", `/api/games/${game.id}/coach/messages`, {
                question,
                ply: ply || null,
                tried: tried.trial && { ply: tried.trial.ply, moves: tried.trial.steps.map(({ uci }) => uci) },
              });
          }}
        >
          <label>
            Ask the coach
            <textarea
              rows={2} maxLength={2000} required value={question}
              onInput={(event) => setQuestion(event.currentTarget.value)}
            />
            {tried.trial ? (
              <small class="muted">The coach also sees the line you are trying: {numbered(tried.trial)}</small>
            ) : viewed && (
              <small class="muted">
                The coach also sees the move open on the board: {Math.ceil(viewed.ply / 2)}
                {viewed.color === "w" ? "." : "..."}{viewed.san}
              </small>
            )}
          </label>
          <button class="primary" disabled={waiting || tried.busy}>{busy === "question" ? "Answering…" : "Ask"}</button>
        </form>
      )}
    </section>
  );
}
