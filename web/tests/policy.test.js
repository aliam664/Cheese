import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { chooseMove, hasPromoted, pawnFeatures, safetyScore, uciMove } from '../src/policy.js';

const info = (move, score, depth = 8) => ({ pv:[move], kind:'cp', score, depth });
test('passed pawns gain value when advancing', () => {
  const a = new Chess('7k/8/8/8/4P3/8/8/K7 w - - 0 1');
  const b = new Chess('7k/8/8/4P3/8/8/8/K7 w - - 0 1');
  assert.ok(pawnFeatures(b, 'w') > pawnFeatures(a, 'w'));
});
test('promotes when safe and avoids an unsafe promotion', () => {
  const board = new Chess('7k/P7/8/8/8/8/8/7K w - - 0 1');
  assert.equal(chooseMove(board, [info('h1g1',20), info('a7a8q',10)]).pv[0], 'a7a8q');
  assert.equal(chooseMove(board, [info('h1g1',200), info('a7a8q',-800)]).pv[0], 'h1g1');
});
test('tracks actual promotion separately for each color', () => {
  const game = new Chess();
  for (const move of ['a2a4','h7h5','a4a5','h5h4','a5a6','h4h3','a6b7','h3g2','b7a8q']) uciMove(game, move);
  assert.equal(hasPromoted(game,'w'), true);
  assert.equal(hasPromoted(game,'b'), false);
});
test('clamps winning scores but never hides negative mate', () => {
  assert.equal(safetyScore({kind:'cp',score:1200}),650);
  assert.equal(safetyScore({kind:'mate',score:-2}),-30000);
});
test('rejects illegal engine output instead of inventing a move', () => {
  assert.throws(() => chooseMove(new Chess(), [info('e2e5', 100)]));
});
