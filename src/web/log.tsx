import { DECISIVE_PHASES, MAIN_ERRORS, OUTCOME_LABEL } from "../shared/labels.js";
import type { GameLog } from "../shared/types.js";
import { useData } from "./api.js";
import { formatClockShort, formatDate, formatNumber, siteOf } from "./format.js";

export function LogPage() {
  const { data: log, error } = useData<GameLog>("/api/log");
  if (error) return <p class="notice error">{error}</p>;
  if (!log) return <p class="muted">Loading…</p>;
  const { summary, rows } = log;
  if (!summary) {
    return (
      <section class="card narrow">
        <h1>Log</h1>
        <p>Analyzed games show up here. <a href="#/">Analyze your games</a>.</p>
      </section>
    );
  }
  const tiles: [string, string][] = [
    ["Games", String(summary.games)],
    ["Score", `${summary.scorePercent}%`],
    ["Blunders per game", formatNumber(summary.blundersPerGame)],
    ["Average ACPL", String(summary.acpl)],
  ];
  return (
    <section class="patterns">
      <div class="toolbar">
        <h1>Log</h1>
        <span class="muted">Decisive phase, main error and lesson come from the coach.</span>
        <a class="button" href="/api/log.csv" download>Export CSV</a>
      </div>
      <div class="tiles">
        {tiles.map(([label, value]) => (
          <div class="card" key={label}><span class="muted small">{label}</span><strong>{value}</strong></div>
        ))}
      </div>
      <div class="table-scroll">
        <table class="games plain log">
          <thead>
            <tr>
              <th>Date</th><th>Result</th><th>Color</th><th>Opening</th><th>Decisive phase</th><th>Main error</th>
              <th class="num">Blunders</th><th class="num">Mistakes</th><th class="num">ACPL</th>
              <th class="num">My rating</th><th class="num">Opponent</th><th class="num">Time control</th>
              <th class="num">Clock left</th><th>Lesson</th><th>Link</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.gameId}>
                <td><a href={`#/game/${row.gameId}`}>{formatDate(row.endTime)}</a></td>
                <td><span class={`badge ${row.outcome}`}>{OUTCOME_LABEL[row.outcome]}</span></td>
                <td>{row.color === "w" ? "White" : "Black"}</td>
                <td>{row.opening ?? ""}</td>
                <td>{row.decisivePhase ? DECISIVE_PHASES[row.decisivePhase] : ""}</td>
                <td>{row.mainError ? MAIN_ERRORS[row.mainError] : ""}</td>
                <td class="num">{row.blunders}</td>
                <td class="num">{row.mistakes}</td>
                <td class="num">{row.acpl}</td>
                <td class="num">{row.myRating ?? ""}</td>
                <td class="num">{row.opponentRating ?? ""}</td>
                <td class="num">{row.timeControl}</td>
                <td class="num">{row.clockLeft === null ? "" : formatClockShort(row.clockLeft)}</td>
                <td class="wide">{row.lesson ?? ""}</td>
                <td>{row.url && <a href={row.url} target="_blank" rel="noreferrer">{siteOf(row.url)}</a>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
