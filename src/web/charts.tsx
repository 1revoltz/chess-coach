import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { JUDGMENT_LABEL } from "../shared/labels.js";
import { type Color, formatScore, type Judgment, winningChances } from "../shared/score.js";
import type { Analysis, GameMove } from "../shared/types.js";
import { formatSeconds } from "./format.js";

const WIDTH = 720;
const LEFT = 52;
const RIGHT = 8;
const INNER = WIDTH - LEFT - RIGHT;

/** Maps the pointer to the nearest index and keeps the tooltip next to it. */
function useHover(count: number, xOf: (index: number) => number, inner: { left: number; width: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const indexAt = (event: PointerEvent | MouseEvent) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return 0;
    const x = ((event.clientX - box.left) / box.width) * WIDTH;
    const ratio = (x - inner.left) / inner.width;
    return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
  };
  return {
    ref,
    hover,
    indexAt,
    onPointerMove: (event: PointerEvent) => setHover(indexAt(event)),
    onPointerLeave: () => setHover(null),
    left: hover === null ? 0 : (xOf(hover) / WIDTH) * 100,
  };
}

export function Tooltip({ left, children }: { left: number; children: ComponentChildren }) {
  return (
    <div class="tooltip" style={{ left: `${left}%`, transform: `translateX(${left > 60 ? "-105%" : "5%"})` }}>
      {children}
    </div>
  );
}

const MARK: Record<Judgment, string> = { inaccuracy: "", mistake: "mistake", blunder: "blunder" };

/** Winning chances over the game, from the player's side: up is good for me. */
export function EvalChart(props: {
  analysis: Analysis;
  moves: GameMove[];
  myColor: Color;
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const { analysis, moves, myColor, ply, onSelect } = props;
  const height = 170;
  const top = 10;
  const inner = height - 2 * top;
  const count = analysis.evals.length;
  const x = (index: number) => LEFT + (count > 1 ? (index / (count - 1)) * INNER : 0);
  const y = (index: number) => {
    const entry = analysis.evals[index];
    return top + ((1 - (entry ? winningChances(entry.score, myColor) : 0)) / 2) * inner;
  };
  const middle = top + inner / 2;
  const line = analysis.evals.map((_, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(index).toFixed(1)}`).join("");
  const { ref, hover, indexAt, left, ...pointer } = useHover(count, x, { left: LEFT, width: INNER });
  const hovered = hover === null ? null : { move: moves[hover - 1], entry: analysis.evals[hover], mark: analysis.moves[hover - 1] };

  return (
    <figure class="chart">
      <figcaption>
        Avaliação <span class="muted">para cima é bom para você</span>
        <span class="legend">
          <i class="dot blunder" /> capivarada sua <i class="dot mistake" /> erro seu
        </span>
      </figcaption>
      <div class="plot">
        <svg
          ref={ref}
          viewBox={`0 0 ${WIDTH} ${height}`}
          role="img"
          aria-label="Gráfico de avaliação ao longo da partida. Os valores também estão na lista de lances."
          onClick={(event) => onSelect(indexAt(event))}
          {...pointer}
        >
          <text class="tick" x={LEFT - 6} y={top + 8} text-anchor="end">ganho</text>
          <text class="tick" x={LEFT - 6} y={middle + 4} text-anchor="end">igual</text>
          <text class="tick" x={LEFT - 6} y={height - top} text-anchor="end">perdido</text>
          <path class="area" d={`${line}L${x(count - 1)},${middle}L${LEFT},${middle}Z`} />
          <line class="axis" x1={LEFT} x2={WIDTH - RIGHT} y1={middle} y2={middle} />
          <path class="series" d={line} />
          {analysis.moves.map((entry) =>
            entry.judgment && MARK[entry.judgment] && moves[entry.ply - 1]?.color === myColor ? (
              <circle key={entry.ply} class={`mark ${MARK[entry.judgment]}`} cx={x(entry.ply)} cy={y(entry.ply)} r={5} />
            ) : null,
          )}
          <line class="cursor" x1={x(ply)} x2={x(ply)} y1={top} y2={height - top} />
          {hover !== null && <line class="crosshair" x1={x(hover)} x2={x(hover)} y1={top} y2={height - top} />}
        </svg>
        {hovered?.entry && (
          <Tooltip left={left}>
            <strong>{formatScore(hovered.entry.score)}</strong>{" "}
            {hovered.move ? `após ${Math.ceil(hovered.move.ply / 2)}${hovered.move.color === "w" ? "." : "..."}${hovered.move.san}` : "início"}
            {hovered.mark?.judgment && <div>{JUDGMENT_LABEL[hovered.mark.judgment]}</div>}
          </Tooltip>
        )}
      </div>
    </figure>
  );
}

/** Seconds per move: mine above the axis, the opponent's below. */
export function TimeChart(props: {
  moves: GameMove[];
  myColor: Color;
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const { moves, myColor, ply, onSelect } = props;
  const height = 120;
  const middle = height / 2;
  const half = middle - 8;
  const max = Math.max(10, ...moves.map((move) => move.spent ?? 0));
  const count = moves.length + 1;
  const x = (index: number) => LEFT + (index / (count - 1)) * INNER;
  const width = Math.max(1, Math.min(10, (2 * INNER) / count - 2));
  const { ref, hover, indexAt, left, ...pointer } = useHover(count, x, { left: LEFT, width: INNER });
  const hovered = hover ? moves[hover - 1] : undefined;
  if (moves.every((move) => move.spent === null)) return null;

  return (
    <figure class="chart">
      <figcaption>
        Tempo por lance
        <span class="legend">
          <i class="swatch mine" /> você <i class="swatch theirs" /> adversário
        </span>
      </figcaption>
      <div class="plot">
        <svg
          ref={ref}
          viewBox={`0 0 ${WIDTH} ${height}`}
          role="img"
          aria-label="Tempo gasto em cada lance. Os valores também estão na lista de lances."
          onClick={(event) => onSelect(indexAt(event))}
          {...pointer}
        >
          <text class="tick" x={LEFT - 6} y={14} text-anchor="end">{Math.round(max)} s</text>
          <text class="tick" x={LEFT - 6} y={middle + 4} text-anchor="end">0</text>
          {moves.map((move) => {
            const size = ((move.spent ?? 0) / max) * half;
            const mine = move.color === myColor;
            return size > 0 ? (
              <rect
                key={move.ply}
                class={mine ? "bar mine" : "bar theirs"}
                x={x(move.ply) - width / 2}
                y={mine ? middle - 1 - size : middle + 1}
                width={width}
                height={size}
                rx={Math.min(2, width / 2)}
              />
            ) : null;
          })}
          <line class="axis" x1={LEFT} x2={WIDTH - RIGHT} y1={middle} y2={middle} />
          <line class="cursor" x1={x(ply)} x2={x(ply)} y1={4} y2={height - 4} />
          {hover !== null && <line class="crosshair" x1={x(hover)} x2={x(hover)} y1={4} y2={height - 4} />}
        </svg>
        {hovered && hovered.spent !== null && (
          <Tooltip left={left}>
            <strong>{formatSeconds(hovered.spent)}</strong> em {hovered.san}
            <div>{hovered.color === myColor ? "você" : "adversário"}</div>
          </Tooltip>
        )}
      </div>
    </figure>
  );
}
