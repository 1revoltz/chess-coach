import { useState } from "preact/hooks";
import type { RatingSeries } from "../shared/types.js";
import { useData } from "./api.js";
import { formatDate, formatTimeClass, plural } from "./format.js";
import { GameChart } from "./game-chart.js";

const STEP = 50;

const keyOf = ({ source, timeClass }: RatingSeries) => `${source}/${timeClass}`;
const labelOf = ({ source, timeClass }: RatingSeries) =>
  `${formatTimeClass(timeClass)}${source === "lichess" ? " (Lichess)" : ""}`;

/** Rating after every imported game, one site and time class at a time. */
export function RatingCard() {
  const { data: series } = useData<RatingSeries[]>("/api/ratings");
  const [chosen, setChosen] = useState<string | null>(null);
  const shown = series?.find((entry) => keyOf(entry) === chosen) ?? series?.[0];
  if (!series || !shown) return null;
  const ratings = shown.points.map(({ rating }) => rating);
  const low = Math.floor(Math.min(...ratings) / STEP) * STEP;
  const high = Math.max(Math.ceil(Math.max(...ratings) / STEP) * STEP, low + STEP);
  return (
    <section class="rating">
      <div class="toolbar">
        <h2>Rating</h2>
        {series.map((entry) => (
          <button
            key={keyOf(entry)} class={entry === shown ? "primary" : ""} aria-pressed={entry === shown}
            onClick={() => setChosen(keyOf(entry))}
          >
            {labelOf(entry)}
          </button>
        ))}
        <span class="muted">{plural(ratings.length, "game", "games")}, now {ratings.at(-1)}</span>
      </div>
      <GameChart
        key={keyOf(shown)} title={`${labelOf(shown)} rating after each game`} points={shown.points}
        pick={(point) => point.rating} range={[low, high]} formatPointDate={formatDate} width={1160}
      />
      <p class="muted small">All imported games, evenly spaced: long breaks between games do not show.</p>
    </section>
  );
}
