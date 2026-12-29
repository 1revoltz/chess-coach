import { useState } from "preact/hooks";
import { COACH_LANGUAGES } from "../shared/labels.js";
import type { AppStatus } from "../shared/types.js";
import { api, messageOf } from "./api.js";
import { UsageCard } from "./usage.js";

function BackupCard({ refresh }: { refresh: () => Promise<void> }) {
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const save = async () => {
    try {
      const data = await api<unknown>("GET", "/api/backup");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `chess-coach-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (failure) {
      setMessage({ text: messageOf(failure), error: true });
    }
  };
  const load = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      let content: unknown;
      try {
        content = JSON.parse(await file.text());
      } catch {
        throw new Error("This file is not valid JSON.");
      }
      const added = await api<{ games: number; analyses: number; lessons: number; reviews: number }>("POST", "/api/backup", content);
      await refresh();
      setMessage({
        text: `Imported: ${added.games} new games, ${added.analyses} analyses, ${added.lessons} lessons and ${added.reviews} reviews.`,
        error: false,
      });
    } catch (failure) {
      setMessage({ text: messageOf(failure), error: true });
    } finally {
      input.value = "";
    }
  };
  return (
    <div class="card">
      <h2>Backup</h2>
      <p>A JSON file with games, analyses, lessons, reviews and training. Importing only adds: nothing of yours is replaced.</p>
      <div class="controls">
        <button onClick={() => void save()}>Export JSON</button>
        <label>
          Import JSON{" "}
          <input type="file" accept=".json,application/json" onChange={(event) => void load(event.currentTarget)} />
        </label>
      </div>
      {message && <p class={`notice ${message.error ? "error" : ""}`} role="status">{message.text}</p>}
    </div>
  );
}

export function SettingsPage({ status, refresh }: { status: AppStatus; refresh: () => Promise<void> }) {
  const [form, setForm] = useState(status.settings);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const save = async (event: Event) => {
    event.preventDefault();
    try {
      const { username, ...rest } = form;
      await api("PUT", "/api/settings", { ...rest, ...(username ? { username } : {}) });
      await refresh();
      setMessage({ text: "Settings saved.", error: false });
    } catch (failure) {
      setMessage({ text: messageOf(failure), error: true });
    }
  };
  return (
    <section class="narrow">
      <h1>Settings</h1>
      <form class="card" onSubmit={(event) => void save(event)}>
        <label>
          Chess.com username
          <input value={form.username} onInput={(event) => setForm({ ...form, username: event.currentTarget.value })} />
        </label>
        <label>
          Lichess username (optional)
          <input
            value={form.lichessUsername}
            onInput={(event) => setForm({ ...form, lichessUsername: event.currentTarget.value })}
          />
          <small class="muted">
            Games from both sites count together. The first import can take a while: Lichess sends at most 25 games per second.
          </small>
        </label>
        <label>
          Stockfish depth (8 to 24)
          <input
            type="number" min={8} max={24} value={form.depth}
            onInput={(event) => setForm({ ...form, depth: Number(event.currentTarget.value) })}
          />
          <small class="muted">16 is a good balance. Each extra point makes the analysis much slower.</small>
        </label>
        <label>
          Coach model
          <input
            list="models" value={form.coachModel}
            onInput={(event) => setForm({ ...form, coachModel: event.currentTarget.value })}
          />
          <datalist id="models"><option value="sonnet" /><option value="opus" /><option value="haiku" /></datalist>
          <small class="muted">sonnet, opus, haiku or a full model name.</small>
        </label>
        <label>
          Coach language
          <select
            value={form.coachLanguage}
            onChange={(event) => setForm({ ...form, coachLanguage: event.currentTarget.value as typeof form.coachLanguage })}
          >
            {Object.entries(COACH_LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
          <small class="muted">Used for new lessons and answers. Existing ones are not translated.</small>
        </label>
        <label class="inline">
          <input
            type="checkbox" checked={form.guessFirst}
            onChange={(event) => setForm({ ...form, guessFirst: event.currentTarget.checked })}
          />{" "}
          Think first: hide a new analysis until I mark my own mistakes or skip
        </label>
        <button class="primary">Save</button>
        {message && <p class={`notice ${message.error ? "error" : ""}`} role="status">{message.text}</p>}
      </form>
      <div class="card">
        <h2>Programs</h2>
        <p>
          <b>Stockfish:</b>{" "}
          {status.engine.found ? <code>{status.engine.path}</code> : (
            <>not found. Download it from stockfishchess.org/download and put the program in the <code>engines</code> folder,
              or set <code>STOCKFISH_PATH</code> in the <code>.env</code> file.</>
          )}
        </p>
        <p>
          <b>Claude Code:</b>{" "}
          {status.coach.simulated ? "simulated coach (CHESS_COACH_SIMULATED=1)" : status.coach.found ? <code>{status.coach.path}</code> : (
            <>not found. Install Claude Code and sign in, or set <code>CLAUDE_PATH</code> in the
              <code>.env</code> file.</>
          )}
        </p>
        <p class="muted small">For safety, program paths can only be changed in the .env file, not on this page.</p>
      </div>
      <UsageCard />
      <BackupCard refresh={refresh} />
    </section>
  );
}
