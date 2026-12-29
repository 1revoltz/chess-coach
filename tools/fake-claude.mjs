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
const usage = { input_tokens: 2, cache_creation_input_tokens: 900, cache_read_input_tokens: 98, output_tokens: 200 };
const print = (fields) =>
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: session, usage, ...fields }));
const fail = (result) => {
  print({ is_error: true, result });
  process.exit(1);
};

if (mode === "limit") fail("You've hit your limit · resets 3pm (UTC)");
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
  const data = (tag) => JSON.parse(prompt.match(new RegExp(`<${tag}>\\n(.*)\\n</${tag}>`))?.[1] ?? "null");
  const tried = data("tried_line");
  if (mode === "echo") print({ result: data("player_question") });
  else if (tried) print({ result: `[Simulated answer] You tried ${tried.line}. Look at the best reply before you move.` });
  else print({ result: "[Simulated answer] Before you move, look at what your opponent's last move attacks." });
} else if (prompt.includes("<review_data>")) {
  const { observations, previous_review: previous } = JSON.parse(prompt.match(/<review_data>\n(.*)\n<\/review_data>/)[1]);
  const cited = observations.slice(0, 3).map(({ id }) => id);
  if (mode === "invented") cited.splice(0, cited.length, "made_up", cited[0], cited[0]);
  if (mode === "all_invented") cited.splice(0, cited.length, "made_up");
  const review = {
    patterns: cited.map((observation) => ({
      observation,
      explanation: `[Simulated] What ${observation} means.${mode === "invented" ? " Try Nf5." : ""}`,
      advice: "[Simulated] Check every capture before you move.",
    })),
    progress: previous ? `[Simulated] The last focus was: ${previous.focus}` : "[Simulated] Nothing to compare with.",
    focus: "[Simulated] Look for undefended pieces before every move.",
    goal: "[Simulated] At most two blunders per game in the next five games.",
    puzzle_themes: ["hangingPiece", "fork"],
  };
  print({ result: "", structured_output: review });
} else {
  const data = JSON.parse(prompt.match(/<game_data>\n(.*)\n<\/game_data>/)[1]);
  const invented = mode === "invented";
  const moments = data.candidates.slice(0, 3).map((candidate) => ({
    ply: candidate.ply,
    category: "hanging_piece",
    explanation: `[Simulated] After ${candidate.move}, the evaluation went from ${candidate.evaluation_before} to ${candidate.evaluation_after}.`,
    better_why: `[Simulated] Stockfish preferred ${candidate.best_move}.${invented ? " Then Qh9 or 99. a1=Q with Bxa8." : ""}`,
    check_question: "[Simulated] What does my opponent's last move attack?",
  }));
  if (invented) moments.unshift({ ...moments[0], ply: 9999 });
  const lesson = {
    summary: "[Simulated] The game was decided by a few moves.",
    moments,
    time_usage: `[Simulated] You spent ${data.time?.average_per_move ?? "?"} seconds per move on average.`,
    lesson: "[Simulated] Before each move, check whether you left a piece undefended.",
    puzzle_theme: "hangingPiece",
    decisive_phase: "middlegame",
    main_error: moments.length > 0 ? "hanging_piece" : "none",
  };
  print(mode === "incomplete" ? { structured_output: { summary: "x" } } : { result: "", structured_output: lesson });
}
