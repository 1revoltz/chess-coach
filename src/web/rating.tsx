import { useState } from "preact/hooks";
import type { RatingSeries } from "../shared/types.js";
import { useData } from "./api.js";
import { formatDate, formatTimeClass, plural } from "./format.js";
import { GameChart } from "./game-chart.js";

const STEP = 50;

/** Rating after every imported game, one time class at a time. */
export function RatingCard() {
  const { data: series } = useData<RatingSeries[]>("/api/ratings");
  const [chosen, setChosen] = useState<string | null>(null);
  const shown = series?.find(({ timeClass }) => timeClass === chosen) ?? series?.[0];
  if (!series || !shown) return null;
  const ratings = shown.points.map(({ rating }) => rating);
  const low = Math.floor(Math.min(...ratings) / STEP) * STEP;
  const high = Math.max(Math.ceil(Math.max(...ratings) / STEP) * STEP, low + STEP);
  return (
    <section class="rating">
      <div class="toolbar">
        <h2>Rating</h2>
        {series.map(({ timeClass }) => (
          <button
            key={timeClass} class={timeClass === shown.timeClass ? "primary" : ""} aria-pressed={timeClass === shown.timeClass}
            onClick={() => setChosen(timeClass)}
          >
            {formatTimeClass(timeClass)}
          </button>
        ))}
        <span class="muted">{plural(ratings.length, "game", "games")}, now {ratings.at(-1)}</span>
      </div>
      <GameChart
        key={shown.timeClass} title={`${formatTimeClass(shown.timeClass)} rating after each game`} points={shown.points}
        pick={(point) => point.rating} range={[low, high]} formatPointDate={formatDate} width={1160}
      />
      <p class="muted small">All imported games, evenly spaced: long breaks between games do not show.</p>
    </section>
  );
}
