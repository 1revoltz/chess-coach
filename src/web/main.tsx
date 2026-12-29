import "./style.css";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { AppStatus } from "../shared/types.js";
import { api, useStatus } from "./api.js";
import { GamePage } from "./game.js";
import { GamesPage } from "./games.js";
import { LogPage } from "./log.js";
import { PatternsPage } from "./patterns.js";
import { SettingsPage } from "./settings.js";
import { TrainingPage } from "./training.js";

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => {
      setHash(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return hash.replace(/^#\/?/, "");
}

function Activity(props: { status: AppStatus; refresh: () => Promise<void>; home: boolean }) {
  const { status, refresh, home } = props;
  const { import: imported, analysis } = status;
  return (
    <div class="activity" aria-live="polite">
      {status.usingSamples && (
        <p class="notice warning">
          <b>Sample games.</b> They are not yours. They disappear once your own games are imported.
        </p>
      )}
      {imported.running && (
        <p class="notice">
          Importing from {imported.site}:{" "}
          {imported.site === "Chess.com" && `month ${imported.monthsDone} of ${imported.monthsTotal || "?"}, `}
          {imported.newGames} new.
        </p>
      )}
      {home && !imported.running && imported.error && <p class="notice error">{imported.error} {imported.message}</p>}
      {home && !imported.running && !imported.error && imported.message && <p class="notice">{imported.message}</p>}
      {analysis.current && (
        <p class="notice">
          Analyzing with Stockfish: {Math.round((100 * analysis.current.done) / analysis.current.total)}%
          {analysis.queued.length > 0 && ` · ${analysis.queued.length} queued`}{" "}
          <progress max={analysis.current.total} value={analysis.current.done} />{" "}
          <button onClick={() => void api("POST", "/api/analysis/cancel").then(refresh)}>Stop</button>
        </p>
      )}
      {analysis.error && <p class="notice error">{analysis.error}</p>}
    </div>
  );
}

const PAGES = [["", "Games"], ["log", "Log"], ["training", "Training"], ["patterns", "Patterns"], ["settings", "Settings"]] as const;

function Root() {
  const route = useHash();
  const { status, offline, refresh } = useStatus();
  const [page, id] = route.split("/");
  return (
    <>
      <header>
        <a class="brand" href="#/">Chess Coach</a>
        <nav>
          {PAGES.map(([path, label]) => (
            <a key={path} href={`#/${path}`} aria-current={page === path ? "page" : undefined}>{label}</a>
          ))}
        </nav>
      </header>
      <main>
        {offline && <p class="notice error" role="alert">{offline}</p>}
        {status && <Activity status={status} refresh={refresh} home={page === ""} />}
        {!status ? <p class="muted">Loading…</p>
          : page === "game" && id ? <GamePage key={id} id={id} status={status} refresh={refresh} />
          : page === "training" ? <TrainingPage />
          : page === "log" ? <LogPage />
          : page === "patterns" ? <PatternsPage status={status} />
          : page === "settings" ? <SettingsPage status={status} refresh={refresh} />
          : <GamesPage status={status} refresh={refresh} />}
      </main>
    </>
  );
}

const root = document.getElementById("app");
if (root) render(<Root />, root);
