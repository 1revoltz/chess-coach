import { useState } from "preact/hooks";
import { OUTCOME_LABEL } from "../shared/labels.js";
import type { AppStatus, GameSource, GameSummary, Outcome } from "../shared/types.js";
import { api, messageOf, useData } from "./api.js";
import { PgnImport } from "./pgn.js";
import { Reviews } from "./reviews.js";
import { formatDate, formatTimeClass, plural } from "./format.js";

const SOURCE_LABEL: Partial<Record<GameSource, string>> = { lichess: "Lichess", pgn: "PGN" };

function Welcome({ refresh }: { refresh: () => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: Event) => {
    event.preventDefault();
    try {
      await api("PUT", "/api/settings", { username });
      await api("POST", "/api/import");
      await refresh();
    } catch (failure) {
      setError(messageOf(failure));
    }
  };
  return (
    <section class="card welcome">
      <h1>Welcome to Chess Coach</h1>
      <p>Enter your Chess.com username. Your games stay on this computer.</p>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Chess.com username
          <input value={username} onInput={(event) => setUsername(event.currentTarget.value)} required autofocus />
        </label>
        <button class="primary">Import games</button>
      </form>
      {error && <p class="notice error" role="alert">{error}</p>}
    </section>
  );
}

export function GamesPage({ status, refresh }: { status: AppStatus; refresh: () => Promise<void> }) {
  // Games from a PGN do not show in the status.
  const [pasted, setPasted] = useState(0);
  // Reload when an import adds games or an analysis finishes.
  const version = [
    status.import.newGames, status.import.running, status.analysis.current?.gameId, status.usingSamples, pasted,
  ].join();
  const { data: games, error } = useData<GameSummary[]>("/api/games", version);
  const [outcome, setOutcome] = useState<Outcome | "all">("all");
  const [timeClass, setTimeClass] = useState("all");
  const [pasting, setPasting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!status.settings.username && !status.usingSamples) return <Welcome refresh={refresh} />;
  if (error) return <p class="notice error">{error}</p>;
  if (!games) return <p class="muted">Loading…</p>;

  const run = (url: string, body?: unknown) => {
    setActionError(null);
    api("POST", url, body).then(refresh, (failure: unknown) => setActionError(messageOf(failure)));
  };
  const classes = [...new Set(games.map((game) => game.timeClass))];
  const visible = games.filter(
    (game) =>
      (outcome === "all" || game.outcome === outcome) && (timeClass === "all" || game.timeClass === timeClass),
  );
  const pending = games.filter((game) => !game.analysis).length;
  const waiting = new Set(status.analysis.queued);

  return (
    <section>
      <div class="toolbar">
        <h1>Games</h1>
        <button class="primary" disabled={status.import.running} onClick={() => run("/api/import")}>
          {status.import.running ? "Importing…" : "Get new games"}
        </button>
        <button aria-expanded={pasting} onClick={() => setPasting(!pasting)}>Import PGN</button>
        {pending > 0 && (
          <button onClick={() => run("/api/analysis", { limit: 10 })}>
            Analyze {Math.min(10, pending)} more
          </button>
        )}
      </div>
      {actionError && <p class="notice error" role="alert">{actionError}</p>}
      {pasting && (
        <PgnImport
          onClose={() => setPasting(false)}
          onDone={() => {
            setPasted((count) => count + 1);
            return refresh();
          }}
        />
      )}
      <Reviews status={status} brief />
      <div class="filters">
        <label>
          Result{" "}
          <select value={outcome} onChange={(event) => setOutcome(event.currentTarget.value as Outcome | "all")}>
            <option value="all">All</option>
            <option value="win">Wins</option>
            <option value="loss">Losses</option>
            <option value="draw">Draws</option>
          </select>
        </label>
        <label>
          Time control{" "}
          <select value={timeClass} onChange={(event) => setTimeClass(event.currentTarget.value)}>
            <option value="all">All</option>
            {classes.map((value) => <option key={value} value={value}>{formatTimeClass(value)}</option>)}
          </select>
        </label>
        <span class="muted">{plural(visible.length, "game", "games")}</span>
      </div>
      {visible.length === 0 ? (
        <p class="card muted">No games here yet.</p>
      ) : (
        <div class="table-scroll">
          <table class="games">
            <thead>
              <tr>
                <th>Date</th><th>Result</th><th>Opponent</th><th>Opening</th><th>Time control</th>
                <th class="num">ACPL</th><th class="num">Blunders</th><th class="num">Mistakes</th><th>Coach</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((game) => {
                const white = game.myColor === "w";
                const rating = white ? game.blackRating : game.whiteRating;
                return (
                  <tr key={game.id} onClick={() => (location.hash = `#/game/${game.id}`)}>
                    <td>{formatDate(game.endTime)}</td>
                    <td><span class={`badge ${game.outcome}`}>{OUTCOME_LABEL[game.outcome]}</span></td>
                    <td>
                      <a href={`#/game/${game.id}`}>{white ? game.black : game.white}</a>{" "}
                      <span class="muted">{rating ?? ""} · you played {white ? "White" : "Black"}</span>
                    </td>
                    <td>{game.opening ?? "—"}</td>
                    <td>
                      {formatTimeClass(game.timeClass)}
                      {SOURCE_LABEL[game.source] && <span class="muted"> · {SOURCE_LABEL[game.source]}</span>}
                    </td>
                    {game.analysis ? (
                      <>
                        <td class="num">{game.analysis.myAcpl}</td>
                        <td class="num">{game.analysis.myBlunders}</td>
                        <td class="num">{game.analysis.myMistakes}</td>
                      </>
                    ) : (
                      <td colSpan={3} class="muted center">
                        {status.analysis.current?.gameId === game.id
                          ? "analyzing…"
                          : waiting.has(game.id) ? "queued" : "not analyzed"}
                      </td>
                    )}
                    <td>{game.hasLesson ? "✓ lesson" : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
