import { useState } from "preact/hooks";
import type { AppStatus } from "../shared/types.js";
import { api, messageOf } from "./api.js";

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
        throw new Error("Este arquivo não é um JSON válido.");
      }
      const added = await api<{ games: number; analyses: number; lessons: number }>("POST", "/api/backup", content);
      await refresh();
      setMessage({
        text: `Importado: ${added.games} partidas, ${added.analyses} análises e ${added.lessons} lições novas.`,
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
      <p>Um arquivo JSON com partidas, análises, lições e treino. Importar só acrescenta: nada seu é substituído.</p>
      <div class="controls">
        <button onClick={() => void save()}>Exportar JSON</button>
        <label>
          Importar JSON{" "}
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
      setMessage({ text: "Configurações salvas.", error: false });
    } catch (failure) {
      setMessage({ text: messageOf(failure), error: true });
    }
  };
  return (
    <section class="narrow">
      <h1>Configurações</h1>
      <form class="card" onSubmit={(event) => void save(event)}>
        <label>
          Usuário do Chess.com
          <input value={form.username} onInput={(event) => setForm({ ...form, username: event.currentTarget.value })} />
        </label>
        <label>
          Profundidade do Stockfish (8 a 24)
          <input
            type="number" min={8} max={24} value={form.depth}
            onInput={(event) => setForm({ ...form, depth: Number(event.currentTarget.value) })}
          />
          <small class="muted">16 é um bom equilíbrio. Cada ponto a mais deixa a análise bem mais lenta.</small>
        </label>
        <label>
          Modelo do coach
          <input
            list="models" value={form.coachModel}
            onInput={(event) => setForm({ ...form, coachModel: event.currentTarget.value })}
          />
          <datalist id="models"><option value="sonnet" /><option value="opus" /><option value="haiku" /></datalist>
          <small class="muted">sonnet, opus, haiku ou o nome completo de um modelo.</small>
        </label>
        <button class="primary">Salvar</button>
        {message && <p class={`notice ${message.error ? "error" : ""}`} role="status">{message.text}</p>}
      </form>
      <div class="card">
        <h2>Programas</h2>
        <p>
          <b>Stockfish:</b>{" "}
          {status.engine.found ? <code>{status.engine.path}</code> : (
            <>não encontrado. Baixe em stockfishchess.org/download e coloque o programa na pasta <code>engines</code>,
              ou defina <code>STOCKFISH_PATH</code> no arquivo <code>.env</code>.</>
          )}
        </p>
        <p>
          <b>Claude Code:</b>{" "}
          {status.coach.simulated ? "coach simulado (CHESS_COACH_SIMULATED=1)" : status.coach.found ? <code>{status.coach.path}</code> : (
            <>não encontrado. Instale o Claude Code e entre com sua conta, ou defina <code>CLAUDE_PATH</code> no
              arquivo <code>.env</code>.</>
          )}
        </p>
        <p class="muted small">Por segurança, os caminhos dos programas só mudam no arquivo .env, não por esta página.</p>
      </div>
      <BackupCard refresh={refresh} />
    </section>
  );
}
