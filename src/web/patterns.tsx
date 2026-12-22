import { Reviews } from "./reviews.js";
import { PHASE_LABEL } from "../shared/labels.js";
import type { AppStatus, Patterns } from "../shared/types.js";
import { useData } from "./api.js";
import { formatNumber, plural } from "./format.js";
import { GameChart } from "./game-chart.js";
import { RatingCard } from "./rating.js";

export function PatternsPage({ status }: { status: AppStatus }) {
  const { data: patterns, error } = useData<Patterns>("/api/patterns");
  if (error) return <p class="notice error">{error}</p>;
  if (!patterns) return <p class="muted">Loading…</p>;
  const { data, analyzedGames, minimumGames } = patterns;
  if (!data) {
    return (
      <section class="patterns">
        <div class="card">
          <h1>Patterns</h1>
          <p>
            It is too early to talk about patterns: {plural(analyzedGames, "analyzed game", "analyzed games")} of the{" "}
            {minimumGames} needed. <a href="#/">Analyze more games</a>.
          </p>
        </div>
        <RatingCard />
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
      <RatingCard />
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
