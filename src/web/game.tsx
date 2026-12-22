import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { JUDGMENT_LABEL, JUDGMENT_NAG, OUTCOME_LABEL } from "../shared/labels.js";
import { type Color, formatScore, type Score, winningChances } from "../shared/score.js";
import type { AppStatus, GameDetail, GameMove, SideSummary } from "../shared/types.js";
import { api, messageOf, useData } from "./api.js";
import { Board, type BoardArrow } from "./board.js";
import { CoachPanel } from "./coach.js";
import { EvalChart, TimeChart } from "./charts.js";
import { formatClockShort, formatDate, formatSeconds, formatTimeClass } from "./format.js";

function EvalBar({ score, orientation }: { score: Score; orientation: Color }) {
  const white = 50 + 50 * winningChances(score, "w");
  return (
    <div class={`eval-bar ${orientation === "b" ? "flipped" : ""}`} title={formatScore(score)}>
      <div style={{ height: `${white}%` }} />
    </div>
  );
}

function CopyButton({ gameId }: { gameId: string }) {
  const [state, setState] = useState<{ label: string; fallback: string | null }>({ label: "Copiar para o coach", fallback: null });
  const copy = async () => {
    let pgn: string;
    try {
      ({ pgn } = await api<{ pgn: string }>("GET", `/api/games/${gameId}/pgn`));
    } catch (error) {
      setState({ label: messageOf(error), fallback: null });
      return;
    }
    try {
      await navigator.clipboard.writeText(pgn);
      setState({ label: "Copiado ✓", fallback: null });
      window.setTimeout(() => setState({ label: "Copiar para o coach", fallback: null }), 2500);
    } catch {
      // The browser may block the clipboard; show the text so it can be copied by hand.
      setState({ label: "Copiar para o coach", fallback: pgn });
    }
  };
  return (
    <>
      <button onClick={() => void copy()} title="Copia o PGN com avaliações, relógio, melhores lances e resumo">
        {state.label}
      </button>
      {state.fallback && (
        <label class="copy-fallback">
          O navegador bloqueou a cópia. Selecione tudo e copie:
          <textarea rows={6} readOnly value={state.fallback} onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
    </>
  );
}

function MoveList(props: { detail: GameDetail; ply: number; onSelect: (ply: number) => void }) {
  const { detail, ply, onSelect } = props;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = list.current;
    const active = container?.querySelector<HTMLElement>("[aria-current]");
    if (!container || !active) return;
    // Scroll the list only, never the page.
    const offset = active.offsetTop - container.clientHeight / 2;
    container.scrollTo({ top: offset, behavior: "smooth" });
  }, [ply]);

  const cell = (move: GameMove | undefined) => {
    if (!move) return <span />;
    const judgment = detail.analysis?.moves[move.ply - 1]?.judgment;
    const entry = detail.analysis?.evals[move.ply];
    return (
      <button
        class={`move ${judgment ?? ""}`}
        aria-current={move.ply === ply ? "true" : undefined}
        title={judgment ? JUDGMENT_LABEL[judgment] : undefined}
        onClick={() => onSelect(move.ply)}
      >
        <b>{move.san}{judgment ? JUDGMENT_NAG[judgment] : ""}</b>
        <small>
          {entry ? formatScore(entry.score) : ""}
          {move.spent !== null ? ` · ${Math.round(move.spent)}s` : ""}
        </small>
      </button>
    );
  };
  const first = detail.moves[0]?.color === "b" ? 1 : 0;
  const rows = Math.ceil((detail.moves.length + first) / 2);
  return (
    <div class="moves" ref={list}>
      {Array.from({ length: rows }, (_, row) => (
        <div class="row" key={row}>
          <span class="muted">{row + 1}.</span>
          {cell(detail.moves[row * 2 - first])}
          {cell(detail.moves[row * 2 + 1 - first])}
        </div>
      ))}
    </div>
  );
}

function Stats({ detail }: { detail: GameDetail }) {
  const { game, analysis, moves } = detail;
  const side = (color: Color) => {
    const summary: SideSummary | null = analysis && (color === "w" ? analysis.white : analysis.black);
    const own = moves.filter((move) => move.color === color);
    const spent = own.reduce((sum, move) => sum + (move.spent ?? 0), 0);
    const left = own.at(-1)?.clock ?? null;
    return { summary, average: own.length ? spent / own.length : 0, left, timed: own.some((m) => m.spent !== null) };
  };
  const mine = side(game.myColor);
  const theirs = side(game.myColor === "w" ? "b" : "w");
  const row = (label: string, pick: (value: typeof mine) => string | number | undefined) => (
    <tr><th>{label}</th><td>{pick(mine) ?? "—"}</td><td>{pick(theirs) ?? "—"}</td></tr>
  );
  return (
    <table class="stats">
      <thead><tr><td /><th>Você</th><th>Adversário</th></tr></thead>
      <tbody>
        {row("ACPL (menor é melhor)", (value) => value.summary?.acpl)}
        {row("Capivaradas ??", (value) => value.summary?.blunders)}
        {row("Erros ?", (value) => value.summary?.mistakes)}
        {row("Imprecisões ?!", (value) => value.summary?.inaccuracies)}
        {row("Tempo médio por lance", (value) => (value.timed ? formatSeconds(value.average) : undefined))}
        {row("Relógio no fim", (value) => (value.left === null ? undefined : formatClockShort(value.left)))}
      </tbody>
    </table>
  );
}

export function GamePage(props: { id: string; status: AppStatus; refresh: () => Promise<void> }) {
  const { id, status, refresh } = props;
  const progress = status.analysis.current?.gameId === id ? status.analysis.current : null;
  const queued = status.analysis.queued.includes(id);
  const { data: detail, error, reload } = useData<GameDetail>(`/api/games/${id}`, progress !== null || queued);
  const [ply, setPly] = useState(0);
  const [before, setBefore] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [showBest, setShowBest] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const last = detail?.moves.length ?? 0;
  const select = useCallback((next: number, showBefore = false) => {
    setPly(Math.max(0, Math.min(last, next)));
    setBefore(showBefore);
  }, [last]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
      const target = { ArrowLeft: ply - 1, ArrowRight: ply + 1, Home: 0, End: last }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      select(target);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ply, last, select]);

  const errors = useMemo(
    () =>
      detail?.analysis?.moves
        .filter((entry) => {
          const mine = detail.moves[entry.ply - 1]?.color === detail.game.myColor;
          return mine && (entry.judgment === "mistake" || entry.judgment === "blunder");
        })
        .map((entry) => entry.ply) ?? [],
    [detail],
  );

  if (error) return <p class="notice error">{error}</p>;
  if (!detail) return <p class="muted">Carregando…</p>;

  const { game, moves, analysis } = detail;
  const move = moves[ply - 1];
  const judged = analysis?.moves[ply - 1];
  const previous = analysis?.evals[ply - 1];
  const showingBefore = before && move !== undefined;
  const fen = showingBefore ? move.fenBefore : (move?.fenAfter ?? detail.startFen);
  const position = analysis?.evals[showingBefore ? ply - 1 : ply];
  const orientation: Color = (game.myColor === "w") !== flipped ? "w" : "b";
  const nextError = errors.find((entry) => entry > ply) ?? errors[0];

  const arrows: BoardArrow[] = [];
  if (showingBefore) {
    arrows.push({ uci: move.uci, kind: "danger" });
    if (previous?.bestUci) arrows.push({ uci: previous.bestUci, kind: "success" });
  } else if (showBest && position?.bestUci) {
    arrows.push({ uci: position.bestUci, kind: "info" });
  }

  const analyze = () => {
    setActionError(null);
    api("POST", `/api/games/${id}/analyze`).then(refresh, (failure: unknown) => setActionError(messageOf(failure)));
  };

  return (
    <section class="game">
      <div class="toolbar">
        <a href="#/">← Partidas</a>
        <h1>{game.white} × {game.black}</h1>
        <span class={`badge ${game.outcome}`}>{OUTCOME_LABEL[game.outcome]}</span>
        <span class="muted">
          {[formatDate(game.endTime), formatTimeClass(game.timeClass), game.opening].filter(Boolean).join(" · ")}
        </span>
        {game.url && <a href={game.url} target="_blank" rel="noreferrer">Ver no Chess.com</a>}
        {analysis && <CopyButton gameId={id} />}
      </div>
      <div class="review">
        <div class="board-column">
          <div class="board-row">
            {position && <EvalBar score={position.score} orientation={orientation} />}
            <Board
              fen={fen}
              orientation={orientation}
              lastMove={showingBefore ? (moves[ply - 2]?.uci ?? null) : (move?.uci ?? null)}
              arrows={arrows}
            />
          </div>
          <div class="controls">
            <button onClick={() => select(0)} aria-label="Início">⏮</button>
            <button onClick={() => select(ply - 1)} aria-label="Lance anterior">◀</button>
            <button onClick={() => select(ply + 1)} aria-label="Próximo lance">▶</button>
            <button onClick={() => select(last)} aria-label="Fim">⏭</button>
            <button onClick={() => setFlipped(!flipped)}>Girar</button>
            {analysis && (
              <label><input type="checkbox" checked={showBest} onChange={() => setShowBest(!showBest)} /> Melhor lance</label>
            )}
            {nextError !== undefined && <button onClick={() => select(nextError, true)}>Próximo erro meu</button>}
          </div>
          {move && judged?.judgment && previous && (
            <div class={`card verdict ${judged.judgment}`}>
              <strong>{JUDGMENT_LABEL[judged.judgment]} {JUDGMENT_NAG[judged.judgment]}</strong>{" "}
              {move.color === game.myColor ? "Você jogou" : "O adversário jogou"} <b>{move.san}</b>
              {previous.line[0] && <>. Melhor era <b>{previous.line[0]}</b></>}.
              <div class="muted">
                Avaliação: {formatScore(previous.score)} → {analysis?.evals[ply] ? formatScore(analysis.evals[ply].score) : "?"}
                {previous.line.length > 1 && <> · Linha do Stockfish: {previous.line.join(" ")}</>}
              </div>
              <button onClick={() => setBefore(!before)}>
                {before ? "Ver posição depois do lance" : "Ver posição antes do lance"}
              </button>
              {before && <span class="muted"> vermelho: jogado · verde: melhor</span>}
            </div>
          )}
        </div>
        <div class="side-column">
          {!analysis && (
            <div class="card">
              {progress ? (
                <>
                  <p>Analisando… posição {progress.done} de {progress.total}</p>
                  <progress max={progress.total} value={progress.done} />
                </>
              ) : queued ? (
                <p>Esta partida está na fila de análise.</p>
              ) : (
                <><p>Esta partida ainda não foi analisada.</p>
                  <button class="primary" onClick={analyze}>Analisar com Stockfish</button></>
              )}
            </div>
          )}
          {actionError && <p class="notice error" role="alert">{actionError}</p>}
          {analysis && <EvalChart analysis={analysis} moves={moves} myColor={game.myColor} ply={ply} onSelect={select} />}
          <TimeChart moves={moves} myColor={game.myColor} ply={ply} onSelect={select} />
          <div class="columns">
            <MoveList detail={detail} ply={ply} onSelect={select} />
            <div>
              <Stats detail={detail} />
              {analysis && (
                <p class="muted small">
                  {analysis.engine}, profundidade {analysis.depth}{" "}
                  {!progress && !queued && <button onClick={analyze}>Analisar de novo</button>}
                  {progress && `· analisando de novo: ${progress.done} de ${progress.total}`}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
      <CoachPanel
        detail={detail}
        status={status}
        ply={ply}
        reload={reload}
        onSelect={(target) => {
          select(target, true);
          document.querySelector(".review")?.scrollIntoView({ behavior: "smooth" });
        }}
      />
    </section>
  );
}
