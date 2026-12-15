// Browser-only multi-queen policy; Stockfish evaluations are estimates, not
// proof that a move is safe. This is distinct from the Python UCI policy.
import { Chess } from 'chess.js';

export const WEIGHTS = Object.freeze({ safetyMargin: 120, promotionBonus: 1000, queenLossPenalty: 1400,
  passer: [0, 0, 8, 18, 45, 120, 300, 0], pawnValue: 30,
  doubledPenalty: 24, isolatedPenalty: 14, promotionStrength: 100 });

export function pawnFeatures(game, color, weights = WEIGHTS) {
  const pawns = [], enemies = [], counts = Array(8).fill(0);
  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      const piece = game.get('abcdefgh'[file] + (rank + 1));
      if (piece?.type === 'p') {
        if (piece.color === color) { pawns.push({file, rank}); counts[file]++; }
        else enemies.push({file, rank});
      }
    }
  }
  let score = pawns.length * weights.pawnValue;
  for (let f = 0; f < 8; f++) {
    score -= Math.max(0, counts[f] - 1) * weights.doubledPenalty;
    if (counts[f] && !(counts[f - 1] || counts[f + 1])) score -= counts[f] * weights.isolatedPenalty;
  }
  for (const pawn of pawns) {
    const progress = color === 'w' ? pawn.rank : 7 - pawn.rank;
    const passed = !enemies.some(e => Math.abs(e.file - pawn.file) <= 1 &&
      (color === 'w' ? e.rank > pawn.rank : e.rank < pawn.rank));
    score += passed ? weights.passer[progress] : progress * 3;
  }
  return score;
}

export function uciMove(game, uci) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error('حرکت موتور نامعتبر است');
  return game.move({from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4]});
}

export function hasPromoted(game, color) {
  return game.history({verbose: true}).some(m => m.color === color && m.piece === 'p' && m.promotion === 'q');
}

function cloneGame(game) {
  const copy = new Chess();
  copy.loadPgn(game.pgn());
  return copy;
}

function queenCount(game, color) {
  return game.board().flat().filter(p => p?.color === color && p.type === 'q').length;
}

// Follow legal PV moves, accounting for newly promoted queens as well as
// existing ones. A queen loss later in the PV is weaker evidence, but useful.
function pvQueenFeatures(game, pv, color) {
  const copy = new Chess(game.fen());
  let previous = queenCount(copy, color), losses = 0, promotions = 0;
  for (const uci of pv) {
    try {
      const turn = copy.turn();
      const move = uciMove(copy, uci);
      const count = queenCount(copy, color);
      if (count < previous) losses += previous - count;
      if (turn === color && move.promotion === 'q') promotions++;
      previous = count;
    } catch { break; }
  }
  return {losses, promotions};
}

export function safetyScore(info) {
  if (info.kind === 'mate') return info.score > 0 ? 650 : -30000;
  return Math.max(-2000, Math.min(650, info.score));
}

export function chooseMove(game, analyses, weights = WEIGHTS) {
  const color = game.turn();
  const legal = new Map(game.moves({verbose: true}).map(m => [m.lan, m]));
  const candidates = new Map();
  for (const item of analyses) {
    if (!item.pv?.length || !legal.has(item.pv[0]) || !Number.isFinite(item.score)) continue;
    const previous = candidates.get(item.pv[0]);
    if (!previous || item.depth > previous.depth) candidates.set(item.pv[0], item);
  }
  if (!candidates.size) throw new Error('موتور حرکت معتبری ارائه نکرد. دوباره تلاش کنید.');
  const values = [...candidates.values()];
  const best = Math.max(...values.map(safetyScore));
  // Never choose a reported forced loss over a non-losing alternative merely
  // because the promotion heuristic has a large reward.
  let safe = values.filter(x => safetyScore(x) >= best - weights.safetyMargin);
  const nonLosingMate = safe.filter(x => !(x.kind === 'mate' && x.score <= 0));
  if (nonLosingMate.length) safe = nonLosingMate;
  else if (safe.every(x => x.kind === 'mate' && x.score < 0)) {
    // With only forced losses, prefer the line that survives longest.
    return safe.reduce((a, b) => b.score < a.score ? b : a);
  }
  // Do not prefer a drawn game over a safe continuation (including a win).
  const continuing = safe.filter(item => {
    const copy = cloneGame(game);
    uciMove(copy, item.pv[0]);
    return !copy.isDraw();
  });
  if (continuing.length) safe = continuing;
  const base = pawnFeatures(game, color, weights);
  const hasPawns = game.board().flat().some(p => p?.type === 'p' && p.color === color);
  const rank = item => {
    const copy = cloneGame(game);
    const move = uciMove(copy, item.pv[0]);
    const projected = pvQueenFeatures(game, item.pv, color);
    let feature = pawnFeatures(copy, color, weights) - base;
    if (move.promotion === 'q') feature += weights.promotionBonus;
    else if (projected.promotions) feature += 300;
    // Protect all queens, including promoted ones. Never treat a single PV as proof.
    feature -= projected.losses * weights.queenLossPenalty;
    // Delay mate while our pawns remain only if another candidate survives the
    // safety filter; avoid draws where a non-draw alternative is available.
    if (hasPawns && copy.isCheckmate()) feature -= 900;
    if (copy.isDraw()) feature -= 700;
    return safetyScore(item) + feature * weights.promotionStrength / 100;
  };
  return safe.reduce((a, b) => rank(b) > rank(a) ? b : a);
}
