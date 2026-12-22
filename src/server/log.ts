import { DECISIVE_PHASES, MAIN_ERRORS, OUTCOME_LABEL } from "../shared/labels.js";
import type { GameLog, LogRow } from "../shared/types.js";
import type { Store } from "./db.js";
import { parseGame } from "./pgn.js";

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const twoDigits = (value: number) => String(value).padStart(2, "0");

/** `600+5` becomes `10+5`; daily games keep the Chess.com notation. */
export function formatTimeControl(value: string): string {
  const match = value.match(/^(\d+)(?:\+(\d+))?$/);
  return match ? `${Math.round((Number(match[1]) / 60) * 100) / 100}+${match[2] ?? 0}` : value;
}

/** Local date, the same one the interface shows. */
export function isoDate(seconds: number): string {
  const date = new Date(seconds * 1000);
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
}

/** One row per analyzed game, newest first. What only the coach can tell stays empty without a lesson. */
export function buildLog(store: Store): GameLog {
  const rows = store.games(store.activeUser()).flatMap(({ game, analysis, hasLesson }): LogRow[] => {
    if (!analysis) return [];
    const white = game.myColor === "w";
    const mine = white ? analysis.white : analysis.black;
    const lesson = hasLesson ? store.lesson(game.id)?.lesson : undefined;
    const { moves } = parseGame(game.pgn, game.timeControl);
    return [{
      gameId: game.id,
      endTime: game.endTime,
      outcome: game.outcome,
      color: game.myColor,
      opening: game.opening,
      decisivePhase: lesson?.decisivePhase ?? null,
      mainError: lesson?.mainError ?? null,
      blunders: mine.blunders,
      mistakes: mine.mistakes,
      acpl: mine.acpl,
      myRating: white ? game.whiteRating : game.blackRating,
      opponentRating: white ? game.blackRating : game.whiteRating,
      timeControl: formatTimeControl(game.timeControl),
      lesson: lesson?.lesson ?? null,
      url: game.url,
      clockLeft: moves.findLast((move) => move.color === game.myColor)?.clock ?? null,
    }];
  });
  if (rows.length === 0) return { summary: null, rows };
  const points = { win: 1, draw: 0.5, loss: 0 };
  return {
    summary: {
      games: rows.length,
      scorePercent: Math.round(100 * average(rows.map((row) => points[row.outcome]))),
      blundersPerGame: Math.round(10 * average(rows.map((row) => row.blunders))) / 10,
      acpl: Math.round(average(rows.map((row) => row.acpl))),
    },
    rows,
  };
}

const HEADER = [
  "Date", "Result", "Color", "Opening", "Decisive phase", "Main error", "Blunders", "Mistakes", "ACPL",
  "My rating", "Opponent rating", "Time control", "Lesson", "Link", "Clock left",
];

/** Quotes a cell. Text a spreadsheet would run as a formula gets a leading apostrophe. */
function cell(value: string | number | null): string {
  if (value === null) return "";
  const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60].map(twoDigits).join(":");
}

/** The byte order mark makes Excel read the file as UTF-8. */
export function logToCsv({ rows }: GameLog): string {
  const lines = rows.map((row) => [
    isoDate(row.endTime), OUTCOME_LABEL[row.outcome], row.color === "w" ? "White" : "Black", row.opening,
    row.decisivePhase && DECISIVE_PHASES[row.decisivePhase], row.mainError && MAIN_ERRORS[row.mainError],
    row.blunders, row.mistakes, row.acpl, row.myRating, row.opponentRating, row.timeControl, row.lesson, row.url,
    row.clockLeft === null ? null : clock(row.clockLeft),
  ]);
  return `\uFEFF${[HEADER, ...lines].map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;
}
