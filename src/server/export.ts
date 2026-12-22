import { JUDGMENT_LABEL, JUDGMENT_NAG, OUTCOME_LABEL } from "../shared/labels.js";
import { type Color, evalTag, formatScore } from "../shared/score.js";
import type { Analysis, GameMove, SideSummary } from "../shared/types.js";
import type { StoredGame } from "./db.js";
import { formatClock, moveLabel, type ParsedGame } from "./pgn.js";

const HEADERS = [
  "Event", "Site", "Date", "Round", "White", "Black", "Result", "WhiteElo", "BlackElo", "TimeControl", "ECO",
  "Termination", "SetUp", "FEN", "Link",
];

const quote = (value: string) => value.replace(/[\r\n]+/g, " ").replaceAll("\\", "\\\\").replaceAll('"', '\\"');
/** A PGN comment ends at the first `}`. */
const comment = (value: string) => value.replace(/[{}]/g, "");

function numbered(line: string[], firstPly: number): string {
  return line
    .map((san, index) => {
      const ply = firstPly + index;
      const white = ply % 2 === 1;
      return white || index === 0 ? `${Math.ceil(ply / 2)}${white ? "." : "..."} ${san}` : san;
    })
    .join(" ");
}

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

function sideLine(label: string, side: SideSummary, moves: GameMove[], color: Color): string {
  const own = moves.filter((move) => move.color === color);
  const timed = own.filter((move) => move.spent !== null);
  const average = timed.reduce((sum, move) => sum + (move.spent ?? 0), 0) / (timed.length || 1);
  const clock = own.at(-1)?.clock ?? null;
  return [
    `${label}: ACPL ${side.acpl}`,
    count(side.blunders, "capivarada", "capivaradas"),
    count(side.mistakes, "erro", "erros"),
    count(side.inaccuracies, "imprecisão", "imprecisões"),
    ...(timed.length > 0 ? [`${average.toFixed(1)} s por lance`] : []),
    ...(clock === null ? [] : [`relógio final ${formatClock(clock)}`]),
  ].join(", ");
}

function summary(game: StoredGame, { moves }: ParsedGame, analysis: Analysis): string {
  const me = game.myColor;
  const mine = me === "w" ? analysis.white : analysis.black;
  const theirs = me === "w" ? analysis.black : analysis.white;
  const errors = analysis.moves.flatMap(({ ply, judgment }) => {
    const move = moves[ply - 1];
    const before = analysis.evals[ply - 1];
    const after = analysis.evals[ply];
    if (move?.color !== me || !before || !after || (judgment !== "blunder" && judgment !== "mistake")) return [];
    const best = before.line[0] ? `, melhor ${before.line[0]}` : "";
    const time = move.spent === null ? "" : `, ${move.spent} s`;
    return `${JUDGMENT_LABEL[judgment]} ${moveLabel(ply, move.san)} (${formatScore(before.score)} para ${formatScore(after.score)}${best}${time})`;
  });
  return [
    `RESUMO. Joguei de ${me === "w" ? "brancas" : "pretas"}. ${OUTCOME_LABEL[game.outcome]} (${game.result}).`,
    ...(game.opening ? [`Abertura: ${game.opening}.`] : []),
    `Análise: ${analysis.engine}, profundidade ${analysis.depth}. Avaliações do ponto de vista das brancas.`,
    `${sideLine("Eu", mine, moves, me)}.`,
    `${sideLine("Adversário", theirs, moves, me === "w" ? "b" : "w")}.`,
    errors.length > 0 ? `Meus erros: ${errors.join("; ")}.` : "Nenhum erro ou capivarada meu.",
  ].join("\n");
}

/**
 * PGN with `[%eval]` (White's point of view) and `[%clk]`, the best line as a variation on every error,
 * and a summary in the opening comment, so the whole text is still one valid PGN.
 */
export function annotatedPgn(game: StoredGame, parsed: ParsedGame, analysis: Analysis): string {
  const headers = HEADERS.flatMap((name) => {
    const value = name === "Link" ? (game.url ?? "") : parsed.headers[name];
    return value ? `[${name} "${quote(value)}"]` : [];
  });
  headers.push(`[Annotator "${quote(analysis.engine)}"]`);

  const body = parsed.moves.map((move) => {
    const judgment = analysis.moves[move.ply - 1]?.judgment ?? null;
    const before = analysis.evals[move.ply - 1];
    const after = analysis.evals[move.ply];
    const value = after && evalTag(after.score);
    const tags = [
      ...(value ? [`[%eval ${value}]`] : []),
      ...(move.clock === null ? [] : [`[%clk ${formatClock(move.clock)}]`]),
    ].join(" ");
    const best = judgment && before?.line[0];
    const note = best ? ` ${JUDGMENT_LABEL[judgment]}. Melhor era ${best}.` : "";
    const text = comment(tags + note).trim();
    const number = `${Math.ceil(move.ply / 2)}${move.color === "w" ? "." : "..."}`;
    return [
      `${number} ${move.san}${judgment ? JUDGMENT_NAG[judgment] : ""}`,
      ...(text ? [`{ ${text} }`] : []),
      ...(best ? [`(${numbered(before.line, move.ply)})`] : []),
    ].join(" ");
  });

  return `${headers.join("\n")}\n\n{ ${comment(summary(game, parsed, analysis))} }\n${body.join(" ")} ${game.result}\n`;
}
