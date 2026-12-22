// Stand-in for `claude -p`, used by the tests and by CHESS_COACH_SIMULATED=1. It speaks the same
// protocol (arguments, prompt on stdin, one JSON result on stdout) and never calls any service.
//
// FAKE_CLAUDE_MODE picks a failure; FAKE_CLAUDE_LOG appends each call to a file for the tests.
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { text } from "node:stream/consumers";

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const mode = process.env.FAKE_CLAUDE_MODE ?? "";
const prompt = await text(process.stdin);

if (process.env.FAKE_CLAUDE_LOG) {
  const env = Object.keys(process.env).filter((key) => /^(ANTHROPIC|CLAUDE)/.test(key));
  appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ args, prompt, env, cwd: process.cwd() })}\n`);
}

const session = option("--resume") ?? randomUUID();
const print = (fields) =>
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: session, ...fields }));
const fail = (result) => {
  print({ is_error: true, result });
  process.exit(1);
};

if (mode === "limit") fail("You've hit your limit · resets 3pm (America/Sao_Paulo)");
if (mode === "login") fail("Not logged in · Please run /login");
if (mode === "hang") await new Promise((resolve) => setTimeout(resolve, 60_000));
if (mode === "garbage") {
  console.log("not json");
  process.exit(0);
}
if (mode === "stderr") {
  console.error("error: unknown option '--safe-mode'");
  process.exit(1);
}
if (mode === "lost" && option("--resume")) {
  console.error(`No conversation found with session ID: ${session}`);
  process.exit(1);
}

const schema = option("--json-schema");
if (!schema) {
  print({ result: "[Resposta simulada] Antes de jogar, olhe o que o último lance do adversário ataca." });
} else {
  const data = JSON.parse(prompt.match(/<dados_da_partida>\n(.*)\n<\/dados_da_partida>/)[1]);
  const invented = mode === "invented";
  const moments = data.candidatos.slice(0, 3).map((candidate) => ({
    ply: candidate.ply,
    category: "hanging_piece",
    explanation: `[Simulado] Depois de ${candidate.lance}, a avaliação foi de ${candidate.avaliacao_antes} para ${candidate.avaliacao_depois}.`,
    better_why: `[Simulado] O Stockfish preferia ${candidate.melhor_lance}.${invented ? " Depois viria Qh9 ou 99. a1=Q com Bxa8." : ""}`,
    check_question: "[Simulado] O que o último lance do adversário ataca?",
  }));
  if (invented) moments.unshift({ ...moments[0], ply: 9999 });
  const lesson = {
    summary: "[Simulado] A partida foi decidida por poucos lances.",
    moments,
    time_usage: `[Simulado] Você gastou em média ${data.tempo?.media_por_lance ?? "?"} segundos por lance.`,
    lesson: "[Simulado] Antes de cada lance, confira se alguma peça sua ficou sem defesa.",
    puzzle_theme: "hangingPiece",
  };
  print(mode === "incomplete" ? { structured_output: { summary: "x" } } : { result: "", structured_output: lesson });
}
