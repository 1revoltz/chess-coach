import { Chess, type Square } from "chess.js";
import { JUDGMENT_LABEL, OUTCOME_LABEL, PHASE_LABEL } from "../../shared/labels.js";
import { type Color, opposite, type Score, winningChances } from "../../shared/score.js";
import type { Analysis, GameMove, Lesson, Patterns } from "../../shared/types.js";
import type { StoredGame } from "../db.js";
import { moveLabel, type ParsedGame, parseTimeControl } from "../pgn.js";

const MAX_CANDIDATES = 6;
const PIECES: Record<string, string> = {
  p: "peão", n: "cavalo", b: "bispo", r: "torre", q: "dama", k: "rei",
};
const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

const who = (color: Color, me: Color) => (color === me ? "você" : "adversário");

/** From the player's side: positive is good for the player. */
export function describeScore(score: Score, me: Color): string {
  if (score.type === "mate") {
    if (score.moves === 0) return score.winner === me ? "xeque-mate dado por você" : "xeque-mate sofrido";
    return `mate em ${score.moves} ${score.winner === me ? "a seu favor" : "contra você"}`;
  }
  const pawns = (me === "w" ? score.cp : -score.cp) / 100;
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`;
}

function piecesOf(fen: string, me: Color) {
  const lists: Record<"você" | "adversário", string[]> = { você: [], adversário: [] };
  for (const piece of new Chess(fen).board().flat()) {
    if (piece) lists[who(piece.color, me)].push(`${PIECES[piece.type]} ${piece.square}`);
  }
  return lists;
}

/**
 * Every piece under attack, with who attacks and who defends it. Computed here because a language model
 * gets this wrong when it works it out alone. Attacks are geometric: pins are not considered.
 */
export function describeAttacks(fen: string, me: Color): string[] {
  const chess = new Chess(fen);
  const names = (squares: Square[]) =>
    squares.map((square) => `${PIECES[chess.get(square)?.type ?? ""]} ${square}`).join(", ");
  return chess.board().flat().flatMap((piece) => {
    if (!piece) return [];
    const attackers = chess.attackers(piece.square, opposite(piece.color));
    if (attackers.length === 0) return [];
    const defenders = chess.attackers(piece.square, piece.color);
    const defense =
      piece.type === "k" ? "em xeque" : defenders.length > 0 ? `defendido por ${names(defenders)}` : "sem defesa";
    return `${PIECES[piece.type]} ${piece.square} (${who(piece.color, me)}): atacado por ${names(attackers)}; ${defense}`;
  });
}

/** Says in words what an engine line does, so the coach does not have to replay it. */
export function describeLine(fen: string, line: string[], me: Color) {
  const chess = new Chess(fen);
  let material = 0;
  let endsInExchange = false;
  const steps = line.map((san) => {
    const move = chess.move(san);
    const side = move.color === me ? 1 : -1;
    const notes: string[] = [];
    if (move.captured) {
      material += side * (VALUES[move.captured] ?? 0);
      notes.push(`${PIECES[move.piece]} captura ${PIECES[move.captured]} em ${move.to}`);
    }
    if (move.promotion) {
      material += side * ((VALUES[move.promotion] ?? 0) - 1);
      notes.push(`promove a ${PIECES[move.promotion]}`);
    }
    if (chess.isCheckmate()) notes.push("xeque-mate");
    else if (chess.isCheck()) notes.push("xeque");
    // Lines are cut at a fixed length, so the piece just taken may be about to be recaptured.
    endsInExchange = Boolean(move.captured ?? move.promotion) && chess.isAttacked(move.to, chess.turn());
    return `${who(move.color, me)}: ${san}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
  });
  return {
    lances: steps,
    saldo_de_material_para_voce:
      endsInExchange && !chess.isGameOver() ? "indefinido: a linha termina no meio de uma troca" : material,
  };
}

/** The player's mistakes and blunders, worst first, limited to what is worth talking about. */
export function selectCandidates(moves: GameMove[], analysis: Analysis, me: Color): number[] {
  return analysis.moves
    .filter(({ ply, judgment }) => moves[ply - 1]?.color === me && (judgment === "mistake" || judgment === "blunder"))
    .sort((a, b) => b.chanceLoss - a.chanceLoss || b.cpLoss - a.cpLoss)
    .slice(0, MAX_CANDIDATES)
    .map(({ ply }) => ply)
    .sort((a, b) => a - b);
}

/** Everything the engine knows about one move of the game. */
export function momentFacts(moves: GameMove[], analysis: Analysis, ply: number, me: Color) {
  const move = moves[ply - 1];
  const before = analysis.evals[ply - 1];
  const after = analysis.evals[ply];
  const judged = analysis.moves[ply - 1];
  if (!move || !before || !after || !judged) return null;
  const [best] = before.line;
  const chess = new Chess(move.fenBefore);
  if (best) chess.move(best);
  return {
    ply,
    lance: moveLabel(ply, move.san),
    quem_jogou: who(move.color, me),
    fase: PHASE_LABEL[move.phase],
    classificacao: judged.judgment ? JUDGMENT_LABEL[judged.judgment] : "sem erro relevante",
    lance_anterior_do_outro_lado: moves[ply - 2]?.san ?? null,
    pecas_antes_do_lance: piecesOf(move.fenBefore, me),
    pecas_atacadas_antes: describeAttacks(move.fenBefore, me),
    pecas_atacadas_depois_do_lance_jogado: describeAttacks(move.fenAfter, me),
    pecas_atacadas_depois_do_melhor_lance: best ? describeAttacks(chess.fen(), me) : null,
    avaliacao_antes: describeScore(before.score, me),
    avaliacao_depois: describeScore(after.score, me),
    melhor_lance: best ?? null,
    linha_do_melhor_lance: describeLine(move.fenBefore, before.line, me),
    resposta_ao_lance_jogado: describeLine(move.fenAfter, after.line, me),
    segundos_gastos: move.spent,
    relogio_depois_segundos: move.clock,
  };
}

function timeFacts(moves: GameMove[], timeControl: string, candidates: number[], me: Color) {
  const own = moves.filter((move) => move.color === me && move.spent !== null);
  if (own.length === 0) return null;
  const base = parseTimeControl(timeControl)?.base ?? null;
  const spent = own.map((move) => move.spent ?? 0);
  const onErrors = own.filter((move) => candidates.includes(move.ply)).map((move) => move.spent ?? 0);
  const mean = (values: number[]) =>
    values.length > 0 ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null;
  const lowTime = base === null ? undefined : own.find((move) => (move.clock ?? base) < base * 0.1);
  const checkpoints = [10, 20, 30, 40].flatMap((number) => {
    const move = own.find((entry) => Math.ceil(entry.ply / 2) === number);
    return move?.clock == null ? [] : [{ depois_do_lance: number, segundos_restantes: move.clock }];
  });
  const longest = own.reduce((best, move) => ((move.spent ?? 0) > (best.spent ?? 0) ? move : best));
  return {
    tempo_inicial_segundos: base,
    seu_relogio: checkpoints,
    media_por_lance: mean(spent),
    media_nos_erros: mean(onErrors),
    lance_mais_demorado: { lance: moveLabel(longest.ply, longest.san), segundos: longest.spent },
    entrou_em_apuro_de_tempo_no_lance: lowTime ? Math.ceil(lowTime.ply / 2) : null,
    relogio_final_seu: own.at(-1)?.clock ?? null,
    relogio_final_adversario: moves.filter((move) => move.color !== me).at(-1)?.clock ?? null,
  };
}

function historyFacts(patterns: Patterns, lessons: Lesson[]) {
  if (!patterns.data) return null;
  const { acpl, blundersPerGame, mistakesPerGame, record, phases } = patterns.data;
  return {
    partidas_analisadas: patterns.analyzedGames,
    acpl_medio: acpl,
    capivaradas_por_partida: blundersPerGame,
    erros_por_partida: mistakesPerGame,
    vitorias: record.wins,
    empates: record.draws,
    derrotas: record.losses,
    por_fase: phases.map((entry) => ({
      fase: PHASE_LABEL[entry.phase], lances: entry.moves, acpl: entry.acpl, capivaradas: entry.blunders,
    })),
    licoes_recentes: lessons.map((entry) => ({
      licao: entry.lesson, tipos_de_erro: entry.moments.map((moment) => moment.category),
    })),
  };
}

/** How the game ended, from the fixed vocabulary only: the PGN text itself is never forwarded. */
function endingOf(termination: string | null): string {
  const text = termination?.toLowerCase() ?? "";
  const endings: [string, string][] = [
    ["checkmate", "xeque-mate"], ["resignation", "abandono"], ["on time", "tempo"], ["stalemate", "afogamento"],
    ["repetition", "repetição"], ["insufficient", "material insuficiente"], ["agreement", "acordo"],
    ["abandoned", "desconexão"], ["50-move", "regra dos 50 lances"],
  ];
  return endings.find(([key]) => text.includes(key))?.[1] ?? "não informado";
}

export function buildContext(input: {
  game: StoredGame;
  parsed: ParsedGame;
  analysis: Analysis;
  patterns: Patterns;
  recentLessons: Lesson[];
}) {
  const { game, parsed, analysis, patterns, recentLessons } = input;
  const me = game.myColor;
  const candidates = selectCandidates(parsed.moves, analysis, me);
  const mine = me === "w" ? analysis.white : analysis.black;
  const theirs = me === "w" ? analysis.black : analysis.white;
  const best = analysis.evals.reduce(
    (top, entry, index) => {
      const chances = winningChances(entry.score, me);
      return chances > top.chances ? { chances, index } : top;
    },
    { chances: -2, index: 0 },
  );
  const bestEval = analysis.evals[best.index];
  return {
    candidates,
    context: {
      partida: {
        voce_jogou_de: me === "w" ? "brancas" : "pretas",
        resultado: OUTCOME_LABEL[game.outcome],
        terminou_por: endingOf(game.termination),
        seu_rating: me === "w" ? game.whiteRating : game.blackRating,
        rating_do_adversario: me === "w" ? game.blackRating : game.whiteRating,
        abertura: game.opening,
        sua_analise: mine,
        analise_do_adversario: theirs,
        sua_melhor_avaliacao: bestEval && {
          avaliacao: describeScore(bestEval.score, me), depois_do_lance: Math.ceil(best.index / 2),
        },
      },
      lances: parsed.moves.map((move) => {
        const entry = analysis.evals[move.ply];
        return `${moveLabel(move.ply, move.san)} [${entry ? describeScore(entry.score, me) : "?"}]`;
      }),
      candidatos: candidates.map((ply) => momentFacts(parsed.moves, analysis, ply, me)),
      tempo: timeFacts(parsed.moves, game.timeControl, candidates, me),
      historico: historyFacts(patterns, recentLessons),
    },
  };
}
