import { useState } from "preact/hooks";
import type { PgnImportResult } from "../shared/types.js";
import { api, messageOf } from "./api.js";
import { plural } from "./format.js";

/** Imports games pasted or opened from a PGN file. */
export function PgnImport({ onDone, onClose }: { onDone: () => Promise<void>; onClose: () => void }) {
  const [pgn, setPgn] = useState("");
  const [as, setAs] = useState<"name" | "w" | "b">("name");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PgnImportResult | null>(null);

  const submit = async (event: Event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const answer = await api<PgnImportResult>("POST", "/api/pgn", { pgn, as, name });
      setResult(answer);
      if (answer.rejected.length === 0 && answer.notFound.count === 0) setPgn("");
      await onDone();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };
  const open = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (file) setPgn(await file.text());
    input.value = "";
  };

  return (
    <div class="card pgn">
      <h2>Import PGN</h2>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Paste one or more games
          <textarea rows={8} required value={pgn} onInput={(event) => setPgn(event.currentTarget.value)} />
        </label>
        <label>
          Or open a file
          <input type="file" accept=".pgn,.txt" onChange={(event) => void open(event.currentTarget)} />
        </label>
        <label>
          Which side did you play?
          <select value={as} onChange={(event) => setAs(event.currentTarget.value as typeof as)}>
            <option value="name">Find me by name</option>
            <option value="w">White in every game</option>
            <option value="b">Black in every game</option>
          </select>
        </label>
        {as === "name" && (
          <label>
            Your name in these games
            <input value={name} maxLength={100} onInput={(event) => setName(event.currentTarget.value)} />
            <small class="muted">Your Chess.com and Lichess usernames are recognized without filling this in.</small>
          </label>
        )}
        <div class="controls">
          <button class="primary" disabled={busy}>{busy ? "Importing…" : "Import"}</button>
          <button type="button" onClick={onClose}>Close</button>
        </div>
      </form>
      {error && <p class="notice error" role="alert">{error}</p>}
      {result && (
        <div role="status">
          <p>
            <b>{plural(result.added, "game", "games")} added.</b>
            {result.duplicates > 0 && ` ${result.duplicates} already here.`}
          </p>
          {result.notFound.count > 0 && (
            <div class="notice warning">
              You were not found in {plural(result.notFound.count, "game", "games")}. Type your name as it is written there, or
              choose a side, and import again:
              <ul>{result.notFound.games.map((game, index) => <li key={index}>{game.white} × {game.black}</li>)}</ul>
            </div>
          )}
          {result.rejected.length > 0 && (
            <div class="notice warning">
              Not imported:
              <ul>{result.rejected.slice(0, 20).map(({ game, reason }) => <li key={game}>Game {game}: {reason}.</li>)}</ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
