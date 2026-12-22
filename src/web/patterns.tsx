import { Reviews } from "./reviews.js";
import { useState } from "preact/hooks";
import { OUTCOME_LABEL, PHASE_LABEL } from "../shared/labels.js";
import type { AppStatus, PatternPoint, Patterns } from "../shared/types.js";
import { useData } from "./api.js";
import { Tooltip } from "./charts.js";
import { formatNumber, formatShortDate, plural } from "./format.js";

const WIDTH = 560;
const HEIGHT = 170;
const LEFT = 36;
const TOP = 10;
const BOTTOM = 24;

/** One measure per game, oldest to newest. Clicking a column opens the game. */
function GameChart(props: { title: string; points: PatternPoint[]; pick: (point: PatternPoint) => number; bars?: boolean }) {
  const { title, points, pick, bars = false } = props;
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...points.map(pick));
  const step = (WIDTH - LEFT) / points.length;
  const x = (index: number) => LEFT + step * (index + 0.5);
  const y = (value: number) => TOP + (1 - value / max) * (HEIGHT - TOP - BOTTOM);
  const point = hover === null ? undefined : points[hover];
  const barWidth = Math.min(22, step - 2);
  const line = points.map((entry, index) => `${index ? "L" : "M"}${x(index)},${y(pick(entry))}`).join("");
  return (
    <figure class="chart">
      <figcaption>{title}</figcaption>
      <div class="plot">
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`${title}, from the oldest game to the newest`} onPointerLeave={() => setHover(null)}>
          {[0, max].map((value) => (
            <g key={value}>
              <line class={value === 0 ? "axis" : "gridline"} x1={LEFT} x2={WIDTH} y1={y(value)} y2={y(value)} />
              <text class="tick" x={LEFT - 6} y={y(value) + 4} text-anchor="end">{formatNumber(value)}</text>
            </g>
          ))}
          {bars
            ? points.map((entry, index) => (
                <rect
                  key={entry.gameId} class="bar mine" x={x(index) - barWidth / 2} y={y(pick(entry))}
                  width={barWidth} height={y(0) - y(pick(entry))} rx={Math.min(3, barWidth / 2)}
                />
              ))
            : (
              <>
                <path class="series" d={line} />
                {points.map((entry, index) => <circle key={entry.gameId} class="mark point" cx={x(index)} cy={y(pick(entry))} r={4.5} />)}
              </>
            )}
          {[0, points.length - 1].map((index) => {
            const entry = points[index];
            return entry && (
              <text key={index} class="tick" x={index === 0 ? LEFT : WIDTH} y={HEIGHT - 6} text-anchor={index === 0 ? "start" : "end"}>
                {formatShortDate(entry.endTime)}
              </text>
            );
          })}
          {hover !== null && <line class="crosshair" x1={x(hover)} x2={x(hover)} y1={TOP} y2={y(0)} />}
          {points.map((entry, index) => (
            <rect
              key={entry.gameId} class="hit" x={LEFT + step * index} y={0} width={step} height={HEIGHT}
              onPointerEnter={() => setHover(index)} onClick={() => (location.hash = `#/game/${entry.gameId}`)}
            />
          ))}
        </svg>
        {point && hover !== null && (
          <Tooltip left={(x(hover) / WIDTH) * 100}>
            <strong>{pick(point)}</strong> against {point.opponent}
            <div>{formatShortDate(point.endTime)} · {OUTCOME_LABEL[point.outcome]}</div>
          </Tooltip>
        )}
      </div>
    </figure>
  );
}

export function PatternsPage({ status }: { status: AppStatus }) {
  const { data: patterns, error } = useData<Patterns>("/api/patterns");
  if (error) return <p class="notice error">{error}</p>;
  if (!patterns) return <p class="muted">Loading…</p>;
  const { data, analyzedGames, minimumGames } = patterns;
  if (!data) {
    return (
      <section class="card narrow">
        <h1>Patterns</h1>
        <p>
          It is too early to talk about patterns: {plural(analyzedGames, "analyzed game", "analyzed games")} of the{" "}
          {minimumGames} needed. <a href="#/">Analyze more games</a>.
        </p>
      </section>
    );
  }
  const tiles: [string, string][] = [
    ["Average ACPL", formatNumber(data.acpl)],
    ["Blunders per game", formatNumber(data.blundersPerGame)],
    ["Mistakes per game", formatNumber(data.mistakesPerGame)],
    ["Wins / draws / losses", `${data.record.wins} / ${data.record.draws} / ${data.record.losses}`],
  ];
  const worst = Math.max(...data.phases.map((phase) => phase.acpl), 1);
  return (
    <section class="patterns">
      <div class="toolbar">
        <h1>Patterns</h1>
        <span class="muted">{analyzedGames} analyzed games, all time controls</span>
      </div>
      <div class="tiles">
        {tiles.map(([label, value]) => (
          <div class="card" key={label}><span class="muted small">{label}</span><strong>{value}</strong></div>
        ))}
      </div>
      <div class="pair">
        <GameChart title="ACPL per game (lower is better)" points={data.recent} pick={(point) => point.acpl} />
        <GameChart title="Blunders per game" points={data.recent} pick={(point) => point.blunders} bars />
      </div>
      <Reviews status={status} />
      <h2>By game phase</h2>
      <div class="table-scroll">
        <table class="games plain">
          <thead><tr><th>Phase</th><th>ACPL</th><th class="num">Blunders</th><th class="num">Mistakes</th><th class="num">Moves</th></tr></thead>
          <tbody>
            {data.phases.map((phase) => (
              <tr key={phase.phase}>
                <td>{PHASE_LABEL[phase.phase]}</td>
                <td class="meter"><span>{phase.acpl}</span><i style={{ width: `${(70 * phase.acpl) / worst}%` }} /></td>
                <td class="num">{phase.blunders}</td><td class="num">{phase.mistakes}</td><td class="num">{phase.moves}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>By opening</h2>
      <div class="table-scroll">
        <table class="games plain">
          <thead>
            <tr><th>Opening</th><th class="num">Games</th><th class="num">W / D / L</th><th class="num">ACPL</th><th class="num">Blunders per game</th></tr>
          </thead>
          <tbody>
            {data.openings.map((opening) => (
              <tr key={opening.key}>
                <td>{opening.key}</td><td class="num">{opening.games}</td>
                <td class="num">{opening.wins} / {opening.draws} / {opening.losses}</td>
                <td class="num">{opening.acpl}</td><td class="num">{formatNumber(opening.blundersPerGame)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p class="muted small">Openings with 1 or 2 games say little. Compare only the ones you played more often.</p>
    </section>
  );
}
