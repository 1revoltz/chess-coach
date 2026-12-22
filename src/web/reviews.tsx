import { useState } from "preact/hooks";
import { PUZZLE_THEMES } from "../shared/labels.js";
import type { AppStatus, Review, ReviewStatus } from "../shared/types.js";
import { api, messageOf, useData } from "./api.js";
import { formatDate, plural } from "./format.js";

function ReviewCard({ review }: { review: Review }) {
  return (
    <div class="review-text">
      {review.simulated && <p class="notice warning">This review came from the simulated coach.</p>}
      {review.unverifiedMoves.length > 0 && (
        <p class="notice warning">
          Careful: the coach mentioned {review.unverifiedMoves.join(", ")}, but reviews are not checked against any game.
        </p>
      )}
      <ol>
        {review.patterns.map((pattern) => (
          <li key={pattern.observation}>
            <b>{pattern.fact}</b>
            <p>{pattern.explanation}</p>
            <p class="check">{pattern.advice}</p>
          </li>
        ))}
      </ol>
      {review.progress && <p><b>Since the last review:</b> {review.progress}</p>}
      <p class="takeaway"><b>Focus:</b> {review.focus}</p>
      <p><b>Goal:</b> {review.goal}</p>
      {review.puzzleThemes.length > 0 && (
        <p>
          <b>Practice on Lichess:</b>{" "}
          {review.puzzleThemes.map((theme, index) => (
            <span key={theme}>
              {index > 0 && ", "}
              <a href={`https://lichess.org/training/${theme}`} target="_blank" rel="noreferrer">
                {PUZZLE_THEMES[theme] ?? theme}
              </a>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/** `brief` shows only the current focus and the notice; otherwise every review is listed. */
export function Reviews({ status, brief = false }: { status: AppStatus; brief?: boolean }) {
  const { data, error, reload } = useData<ReviewStatus>("/api/reviews", status.analysis.current?.gameId);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (error) return <p class="notice error">{error}</p>;
  if (!data) return null;
  const { reviews, pending, needed, busy } = data;
  const [current, ...older] = reviews;
  const due = pending >= needed;

  const ask = async () => {
    setAsking(true);
    setFailure(null);
    try {
      await api("POST", "/api/reviews");
      if (brief) location.hash = "#/patterns";
      else reload();
    } catch (problem) {
      setFailure(messageOf(problem));
    } finally {
      setAsking(false);
    }
  };

  const notice = due && (
    <div class="notice">
      <b>{plural(pending, "analyzed game", "analyzed games")} without a review.</b>{" "}
      <button class="primary" disabled={asking || busy} onClick={() => void ask()}>
        {asking || busy ? "The coach is reviewing…" : "Review them"}
      </button>{" "}
      {busy && !asking
        ? <button onClick={reload}>Refresh</button>
        : <span class="muted small">Uses your Claude plan, and only when you click.</span>}
      {status.coach.simulated && <span class="muted small"> Simulated coach.</span>}
    </div>
  );
  const problem = failure && <p class="notice error" role="alert">{failure}</p>;

  if (brief) {
    return (
      <>
        {notice}
        {problem}
        {current && (
          <p class="card focus"><b>Current focus:</b> {current.focus} <a href="#/patterns">See the review</a></p>
        )}
      </>
    );
  }
  return (
    <section class="card">
      <h2>Reviews</h2>
      {notice}
      {problem}
      {!due && (
        <p class="muted">
          {plural(pending, "new analyzed game", "new analyzed games")} of the {needed} needed for {current ? "the next" : "a"} review.
        </p>
      )}
      {current && (
        <>
          <p class="muted small">
            {formatDate(current.createdAt / 1000)}, {plural(current.gameIds.length, "game", "games")}, model: {current.model}
          </p>
          <ReviewCard review={current} />
        </>
      )}
      {older.map((review) => (
        <details key={review.createdAt}>
          <summary>{formatDate(review.createdAt / 1000)}: {review.focus}</summary>
          <ReviewCard review={review} />
        </details>
      ))}
    </section>
  );
}
