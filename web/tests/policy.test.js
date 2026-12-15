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

test('continues to favor promotions after an earlier queen was made', () => {
  const g = new Chess();
  for (const move of ['a2a4','h7h5','a4a5','h5h4','a5a6','h4h3','a6b7','h3g2','b7a8q','g8f6']) uciMove(g, move);
  assert.equal(hasPromoted(g,'w'), true);
  const selected = chooseMove(g, [info('b2b3',0), info('a8b7',0)]);
  assert.equal(selected.pv[0], 'b2b3');
  const after = new Chess('7k/PP6/8/8/8/8/4Q3/7K w - - 0 1');
  assert.equal(chooseMove(after, [info('a7a8q',0),info('e2e3',0)]).pv[0], 'a7a8q');
});

test('avoids losing a queen in a principal variation when a safe alternative exists', () => {
  const g = new Chess('7k/8/8/8/8/8/4Qr2/7K w - - 0 1');
  const loses = { ...info('h1g1',20), pv:['h1g1','f2e2'] };
  const preserves = info('e2e3',10);
  assert.equal(chooseMove(g, [loses, preserves]).pv[0], 'e2e3');
});

test('never accepts a forced loss for a promotion when a non-losing move exists', () => {
  const g = new Chess('7k/P7/8/8/8/8/8/7K w - - 0 1');
  assert.equal(chooseMove(g, [{...info('a7a8q',-1),kind:'mate'}, info('h1g1',-500)]).pv[0], 'h1g1');
});

test('delays immediate mate only when a safe continuation is available', () => {
  const g = new Chess('7k/P7/5KQ1/8/8/8/8/8 w - - 0 1');
  const mate = { ...info('g6g7',1), kind:'mate' };
  const continuing = info('a7a8q',630);
  assert.equal(chooseMove(g,[mate, continuing]).pv[0], 'a7a8q');
  assert.equal(chooseMove(g,[mate, info('a7a8q',-1000)]).pv[0], 'g6g7');
});

test('when all candidates lose by force, chooses the longest defense', () => {
  const g = new Chess();
  const m1 = {...info('e2e4',-1),kind:'mate'};
  const m5 = {...info('d2d4',-5),kind:'mate'};
  assert.equal(chooseMove(g, [m1,m5]).pv[0], 'd2d4');
});

test('does not reward a promotion immediately lost in the analyzed line', () => {
  const g = new Chess('1r5k/P7/8/8/8/8/8/7K w - - 0 1');
  const hanging = {...info('a7a8q',0), pv:['a7a8q','b8a8']};
  assert.equal(chooseMove(g,[hanging, info('h1g1',0)]).pv[0], 'h1g1');
});

test('supports black promotion and safety symmetrically', () => {
  const g = new Chess('7k/8/8/8/8/8/p7/7K b - - 0 1');
  assert.equal(chooseMove(g,[info('a2a1q',0),info('h8g8',0)]).pv[0], 'a2a1q');
  assert.equal(chooseMove(g,[info('a2a1q',-400),info('h8g8',0)]).pv[0], 'h8g8');
});
