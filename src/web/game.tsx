import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { JUDGMENT_LABEL, JUDGMENT_NAG, OUTCOME_LABEL } from "../shared/labels.js";
import { type Color, formatScore, type Score, winningChances } from "../shared/score.js";
import type { AppStatus, GameDetail, GameMove, SideSummary } from "../shared/types.js";
import { api, messageOf, useData } from "./api.js";
import { Board, type BoardArrow } from "./board.js";
import { CoachPanel } from "./coach.js";
import { TrialCard, useTrial } from "./explore.js";
import { GuessCard, GuessReport } from "./guess.js";
import { EvalChart, TimeChart } from "./charts.js";
import { formatClockShort, formatDate, formatSeconds, formatTimeClass, siteOf } from "./format.js";

function EvalBar({ score, orientation }: { score: Score; orientation: Color }) {
  const white = 50 + 50 * winningChances(score, "w");
  return (
    <div class={`eval-bar ${orientation === "b" ? "flipped" : ""}`} title={formatScore(score)}>
      <div style={{ height: `${white}%` }} />
    </div>
  );
}

function CopyButton({ gameId }: { gameId: string }) {
  const [state, setState] = useState<{ label: string; fallback: string | null }>({ label: "Copy for the coach", fallback: null });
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
      setState({ label: "Copied ✓", fallback: null });
      window.setTimeout(() => setState({ label: "Copy for the coach", fallback: null }), 2500);
    } catch {
      // The browser may block the clipboard; show the text so it can be copied by hand.
      setState({ label: "Copy for the coach", fallback: pgn });
    }
  };
  return (
    <>
      <button onClick={() => void copy()} title="Copies the PGN with evaluations, clock, best moves and a summary">
        {state.label}
      </button>
      {state.fallback && (
        <label class="copy-fallback">
          The browser blocked copying. Select everything and copy it:
          <textarea rows={6} readOnly value={state.fallback} onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
    </>
  );
}

function MoveList(props: { detail: GameDetail; ply: number; marked: number[]; onSelect: (ply: number) => void }) {
  const { detail, ply, marked, onSelect } = props;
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
        <b>{move.san}{judgment ? JUDGMENT_NAG[judgment] : ""}{marked.includes(move.ply) ? " ⚑" : ""}</b>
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
      <thead><tr><td /><th>You</th><th>Opponent</th></tr></thead>
      <tbody>
        {row("ACPL (lower is better)", (value) => value.summary?.acpl)}
        {row("Blunders ??", (value) => value.summary?.blunders)}
        {row("Mistakes ?", (value) => value.summary?.mistakes)}
        {row("Inaccuracies ?!", (value) => value.summary?.inaccuracies)}
        {row("Average time per move", (value) => (value.timed ? formatSeconds(value.average) : undefined))}
        {row("Clock at the end", (value) => (value.left === null ? undefined : formatClockShort(value.left)))}
      </tbody>
    </table>
  );
}

export function GamePage(props: { id: string; status: AppStatus; refresh: () => Promise<void> }) {
  const { id, status, refresh } = props;
  const progress = status.analysis.current?.gameId === id ? status.analysis.current : null;
  const queued = status.analysis.queued.includes(id);
  const { data, error, reload } = useData<GameDetail>(`/api/games/${id}`, progress !== null || queued);
  // A lesson already gave the answers away, so there is nothing left to guess.
  const guessing = Boolean(status.settings.guessFirst && data?.analysis && !data.guess && !data.lesson);
  const detail = useMemo(() => (guessing && data ? { ...data, analysis: null } : data), [data, guessing]);
  const [marked, setMarked] = useState<number[]>([]);
  const [ply, setPly] = useState(0);
  const [before, setBefore] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [showBest, setShowBest] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const tried = useTrial(id);
  const { trial, clear: closeTrial } = tried;

  const last = detail?.moves.length ?? 0;
  const select = useCallback((next: number, showBefore = false) => {
    setPly(Math.max(0, Math.min(last, next)));
    setBefore(showBefore);
    closeTrial();
  }, [last, closeTrial]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
      const target = { ArrowLeft: ply - 1, ArrowRight: ply + 1, Home: 0, End: last }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      if (trial && event.key === "ArrowLeft") tried.undo();
      else select(target);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ply, last, select, trial]);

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
  if (!detail) return <p class="muted">Loading…</p>;

  const { game, moves, analysis } = detail;
  const move = moves[ply - 1];
  const judged = analysis?.moves[ply - 1];
  const previous = analysis?.evals[ply - 1];
  const showingBefore = before && move !== undefined;
  const gameFen = showingBefore ? move.fenBefore : (move?.fenAfter ?? detail.startFen);
  const position = analysis?.evals[showingBefore ? ply - 1 : ply];
  const fen = tried.last?.fen ?? gameFen;
  const score = tried.last?.result?.after ?? position?.score;
  const play = (uci: string) => void tried.play(uci, { ply: showingBefore ? ply - 1 : ply, fen: gameFen });
  const orientation: Color = (game.myColor === "w") !== flipped ? "w" : "b";
  const nextError = errors.find((entry) => entry > ply) ?? errors[0];

  const arrows: BoardArrow[] = [];
  if (tried.last) {
    const { result } = tried.last;
    if (result?.replyUci) arrows.push({ uci: result.replyUci, kind: result.judgment ? "danger" : "info" });
  } else if (showingBefore) {
    arrows.push({ uci: move.uci, kind: "danger" });
    if (previous?.bestUci) arrows.push({ uci: previous.bestUci, kind: "success" });
  } else if (showBest && position?.bestUci) {
    arrows.push({ uci: position.bestUci, kind: "info" });
  }

  const analyze = () => {
    setActionError(null);
    api("POST", `/api/games/${id}/analyze`).then(refresh, (failure: unknown) => setActionError(messageOf(failure)));
  };

  const remove = () => {
    if (!confirm("Remove this game, with its analysis, lesson and training? It leaves your statistics too.")) return;
    setActionError(null);
    api("POST", `/api/games/${id}/remove`).then(
      () => (location.hash = "#/"), (failure: unknown) => setActionError(messageOf(failure)),
    );
  };

  // Beside the board until there is a lesson; then the coach needs the space.
  const guessReport = <GuessReport detail={detail} onSelect={(target) => select(target, true)} />;

  return (
    <section class="game">
      <div class="toolbar">
        <a href="#/">← Games</a>
        <h1>{game.white} × {game.black}</h1>
        <span class={`badge ${game.outcome}`}>{OUTCOME_LABEL[game.outcome]}</span>
        <span class="muted">
          {[formatDate(game.endTime), formatTimeClass(game.timeClass), game.opening].filter(Boolean).join(" · ")}
        </span>
        {game.url && <a href={game.url} target="_blank" rel="noreferrer">View on {siteOf(game.url)}</a>}
        {game.source === "pgn" && <button onClick={remove}>Remove game</button>}
        {analysis && <CopyButton gameId={id} />}
      </div>
      <div class="review">
        <div class="board-column">
          <div class="board-row">
            {score && <EvalBar score={score} orientation={orientation} />}
            <Board
              fen={fen}
              orientation={orientation}
              lastMove={tried.last ? tried.last.uci : showingBefore ? (moves[ply - 2]?.uci ?? null) : (move?.uci ?? null)}
              arrows={arrows}
              onMove={analysis && !tried.busy ? play : undefined}
            />
          </div>
          <div class="controls">
            <button onClick={() => select(0)} aria-label="Start">⏮</button>
            <button onClick={() => select(ply - 1)} aria-label="Previous move">◀</button>
            <button onClick={() => select(ply + 1)} aria-label="Next move">▶</button>
            <button onClick={() => select(last)} aria-label="End">⏭</button>
            <button onClick={() => setFlipped(!flipped)}>Flip</button>
            {analysis && (
              <label><input type="checkbox" checked={showBest} onChange={() => setShowBest(!showBest)} /> Best move</label>
            )}
            {nextError !== undefined && <button onClick={() => select(nextError, true)}>My next error</button>}
          </div>
          {tried.error && <p class="notice error" role="alert">{tried.error}</p>}
          <TrialCard state={tried} onReply={play} />
          {analysis && !trial && <p class="muted small hint">Drag a piece to try another move.</p>}
          {!trial && move && judged?.judgment && previous && (
            <div class={`card verdict ${judged.judgment}`}>
              <strong>{JUDGMENT_LABEL[judged.judgment]} {JUDGMENT_NAG[judged.judgment]}</strong>{" "}
              {move.color === game.myColor ? "You played" : "Your opponent played"} <b>{move.san}</b>
              {previous.line[0] && <>. Best was <b>{previous.line[0]}</b></>}.
              <div class="muted">
                Evaluation: {formatScore(previous.score)} → {analysis?.evals[ply] ? formatScore(analysis.evals[ply].score) : "?"}
                {previous.line.length > 1 && <> · Stockfish line: {previous.line.join(" ")}</>}
              </div>
              <button onClick={() => setBefore(!before)}>
                {before ? "Show the position after the move" : "Show the position before the move"}
              </button>
              {before && <span class="muted"> red: played · green: best</span>}
            </div>
          )}
          <MoveList detail={detail} ply={ply} marked={detail.guess?.plies ?? (guessing ? marked : [])} onSelect={select} />
        </div>
        <div class="side-column">
          {guessing && (
            <GuessCard
              detail={detail} ply={ply} marked={marked} onSelect={select} onDone={reload}
              onToggle={(target) => setMarked(
                marked.includes(target) ? marked.filter((entry) => entry !== target) : [...marked, target].sort((a, b) => a - b),
              )}
            />
          )}
          {!detail.lesson && guessReport}
          {!analysis && !guessing && (
            <div class="card">
              {progress ? (
                <>
                  <p>Analyzing… position {progress.done} of {progress.total}</p>
                  <progress max={progress.total} value={progress.done} />
                </>
              ) : queued ? (
                <p>This game is in the analysis queue.</p>
              ) : (
                <><p>This game has not been analyzed yet.</p>
                  <button class="primary" onClick={analyze}>Analyze with Stockfish</button></>
              )}
            </div>
          )}
          {actionError && <p class="notice error" role="alert">{actionError}</p>}
          {!guessing && (
            <CoachPanel
              detail={detail}
              status={status}
              ply={ply}
              tried={tried}
              reload={reload}
              onSelect={(target) => {
                select(target, true);
                document.querySelector(".review")?.scrollIntoView({ behavior: "smooth" });
              }}
            />
          )}
        </div>
      </div>
      <div class="game-numbers">
        {detail.lesson && guessReport}
        {analysis && <EvalChart analysis={analysis} moves={moves} myColor={game.myColor} ply={ply} onSelect={select} />}
        <TimeChart moves={moves} myColor={game.myColor} ply={ply} onSelect={select} />
        <div>
          <Stats detail={detail} />
          {analysis && (
            <p class="muted small">
              {analysis.engine}, depth {analysis.depth}{" "}
              {!progress && !queued && <button onClick={analyze}>Analyze again</button>}
              {progress && `· analyzing again: ${progress.done} of ${progress.total}`}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
