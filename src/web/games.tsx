import { useState } from "preact/hooks";
import { OUTCOME_LABEL } from "../shared/labels.js";
import type { AppStatus, GameSummary, Outcome } from "../shared/types.js";
import { api, messageOf, useData } from "./api.js";
import { formatDate, formatTimeClass, plural } from "./format.js";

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
      <h1>Bem-vindo ao Chess Coach</h1>
      <p>Digite seu usuário do Chess.com. Suas partidas ficam só neste computador.</p>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Usuário do Chess.com
          <input value={username} onInput={(event) => setUsername(event.currentTarget.value)} required autofocus />
        </label>
        <button class="primary">Importar partidas</button>
      </form>
      {error && <p class="notice error" role="alert">{error}</p>}
    </section>
  );
}

export function GamesPage({ status, refresh }: { status: AppStatus; refresh: () => Promise<void> }) {
  // Reload when an import adds games or an analysis finishes.
  const version = [
    status.import.newGames, status.import.running, status.analysis.current?.gameId, status.usingSamples,
  ].join();
  const { data: games, error } = useData<GameSummary[]>("/api/games", version);
  const [outcome, setOutcome] = useState<Outcome | "all">("all");
  const [timeClass, setTimeClass] = useState("all");
  const [actionError, setActionError] = useState<string | null>(null);

  if (!status.settings.username && !status.usingSamples) return <Welcome refresh={refresh} />;
  if (error) return <p class="notice error">{error}</p>;
  if (!games) return <p class="muted">Carregando…</p>;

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
        <h1>Partidas</h1>
        <button class="primary" disabled={status.import.running} onClick={() => run("/api/import")}>
          {status.import.running ? "Importando…" : "Buscar partidas novas"}
        </button>
        {pending > 0 && (
          <button onClick={() => run("/api/analysis", { limit: 10 })}>
            Analisar mais {Math.min(10, pending)}
          </button>
        )}
      </div>
      {actionError && <p class="notice error" role="alert">{actionError}</p>}
      <div class="filters">
        <label>
          Resultado{" "}
          <select value={outcome} onChange={(event) => setOutcome(event.currentTarget.value as Outcome | "all")}>
            <option value="all">Todos</option>
            <option value="win">Vitórias</option>
            <option value="loss">Derrotas</option>
            <option value="draw">Empates</option>
          </select>
        </label>
        <label>
          Ritmo{" "}
          <select value={timeClass} onChange={(event) => setTimeClass(event.currentTarget.value)}>
            <option value="all">Todos</option>
            {classes.map((value) => <option key={value} value={value}>{formatTimeClass(value)}</option>)}
          </select>
        </label>
        <span class="muted">{plural(visible.length, "partida", "partidas")}</span>
      </div>
      {visible.length === 0 ? (
        <p class="card muted">Nenhuma partida aqui ainda.</p>
      ) : (
        <div class="table-scroll">
          <table class="games">
            <thead>
              <tr>
                <th>Data</th><th>Resultado</th><th>Adversário</th><th>Abertura</th><th>Ritmo</th>
                <th class="num">ACPL</th><th class="num">Capivaradas</th><th class="num">Erros</th><th>Coach</th>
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
                      <span class="muted">{rating ?? ""} · você de {white ? "brancas" : "pretas"}</span>
                    </td>
                    <td>{game.opening ?? "—"}</td>
                    <td>{formatTimeClass(game.timeClass)}</td>
                    {game.analysis ? (
                      <>
                        <td class="num">{game.analysis.myAcpl}</td>
                        <td class="num">{game.analysis.myBlunders}</td>
                        <td class="num">{game.analysis.myMistakes}</td>
                      </>
                    ) : (
                      <td colSpan={3} class="muted center">
                        {status.analysis.current?.gameId === game.id
                          ? "analisando…"
                          : waiting.has(game.id) ? "na fila" : "sem análise"}
                      </td>
                    )}
                    <td>{game.hasLesson ? "✓ lição" : ""}</td>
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
