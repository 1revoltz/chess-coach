import { useState } from "preact/hooks";
import { OUTCOME_LABEL } from "../shared/labels.js";
import type { Outcome } from "../shared/types.js";
import { Tooltip } from "./charts.js";
import { formatNumber, formatShortDate } from "./format.js";

const HEIGHT = 170;
const LEFT = 36;
const TOP = 10;
const BOTTOM = 24;

/** With more games than this, dots would run into each other. */
const MAX_DOTS = 60;

interface ChartPoint {
  gameId: string;
  endTime: number;
  opponent: string;
  outcome: Outcome;
}

/** One measure per game, oldest to newest. Clicking a column opens the game. */
export function GameChart<Point extends ChartPoint>(props: {
  title: string;
  points: Point[];
  pick: (point: Point) => number;
  bars?: boolean;
  /** Lowest and highest value of the scale. From zero to the highest point when missing. */
  range?: [number, number];
  formatPointDate?: (seconds: number) => string;
  /** Drawing width: about the width on screen, so the text keeps its size. */
  width?: number;
}) {
  const { title, points, pick, bars = false, range, formatPointDate = formatShortDate, width = 560 } = props;
  const [hover, setHover] = useState<number | null>(null);
  const [min, max] = range ?? [0, Math.max(1, ...points.map(pick))];
  const step = (width - LEFT) / points.length;
  const x = (index: number) => LEFT + step * (index + 0.5);
  const y = (value: number) => TOP + (1 - (value - min) / (max - min)) * (HEIGHT - TOP - BOTTOM);
  const point = hover === null ? undefined : points[hover];
  const barWidth = Math.min(22, step - 2);
  const line = points.map((entry, index) => `${index ? "L" : "M"}${x(index)},${y(pick(entry))}`).join("");
  return (
    <figure class="chart">
      <figcaption>{title}</figcaption>
      <div class="plot">
        <svg viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={`${title}, from the oldest game to the newest`} onPointerLeave={() => setHover(null)}>
          {[min, max].map((value) => (
            <g key={value}>
              <line class={value === min ? "axis" : "gridline"} x1={LEFT} x2={width} y1={y(value)} y2={y(value)} />
              <text class="tick" x={LEFT - 6} y={y(value) + 4} text-anchor="end">{formatNumber(value)}</text>
            </g>
          ))}
          {bars
            ? points.map((entry, index) => (
                <rect
                  key={entry.gameId} class="bar mine" x={x(index) - barWidth / 2} y={y(pick(entry))}
                  width={barWidth} height={y(min) - y(pick(entry))} rx={Math.min(3, barWidth / 2)}
                />
              ))
            : (
              <>
                <path class="series" d={line} />
                {points.length <= MAX_DOTS && points.map((entry, index) => <circle key={entry.gameId} class="mark point" cx={x(index)} cy={y(pick(entry))} r={4.5} />)}
              </>
            )}
          {[0, points.length - 1].map((index) => {
            const entry = points[index];
            return entry && (
              <text key={index} class="tick" x={index === 0 ? LEFT : width} y={HEIGHT - 6} text-anchor={index === 0 ? "start" : "end"}>
                {formatPointDate(entry.endTime)}
              </text>
            );
          })}
          {hover !== null && <line class="crosshair" x1={x(hover)} x2={x(hover)} y1={TOP} y2={y(min)} />}
          {points.map((entry, index) => (
            <rect
              key={entry.gameId} class="hit" x={LEFT + step * index} y={0} width={step} height={HEIGHT}
              onPointerEnter={() => setHover(index)} onClick={() => (location.hash = `#/game/${entry.gameId}`)}
            />
          ))}
        </svg>
        {point && hover !== null && (
          <Tooltip left={(x(hover) / width) * 100}>
            <strong>{pick(point)}</strong> against {point.opponent}
            <div>{formatPointDate(point.endTime)} · {OUTCOME_LABEL[point.outcome]}</div>
          </Tooltip>
        )}
      </div>
    </figure>
  );
}
