// Fast reproducible legality/smoke check, NOT a strength or win-rate estimate.
// Usage: node tools/web-match-smoke.mjs [games=2] [movetime_ms=300] [max_plies=100]
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Chess } from 'chess.js';
import { BrowserEngine } from '../web/src/engine.js';
import { chooseMove, uciMove } from '../web/src/policy.js';

class NodeWorker {
  constructor(url) {
    const file = String(url).split('/').at(-1);
    this.proc = spawn(process.execPath, [`node_modules/stockfish/bin/${file}`]);
    this.proc.on('error', error => this.onerror?.(error));
    createInterface({input:this.proc.stdout}).on('line', line => this.onmessage?.({data:line}));
  }
  postMessage(message) { if (typeof message === 'string') this.proc.stdin.write(message + '\n'); }
  terminate() { this.proc.kill(); }
}
globalThis.Worker = NodeWorker;
globalThis.document = {baseURI:'http://localhost/'};
const count = Number(process.argv[2] ?? 2), ms = Number(process.argv[3] ?? 300), max = Number(process.argv[4] ?? 100);
if (![count,ms,max].every(n => Number.isInteger(n) && n > 0)) throw Error('Expected positive integer parameters');
let seed = 0x5eed1234;
const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
const results = [];
for (let i = 0; i < count; i++) {
  const game = new Chess(); const side = i % 2 ? 'b' : 'w';
  const backend = new BrowserEngine('lite');
  try {
    await backend.start();
    for (let ply = 0; ply < max && !game.isGameOver(); ply++) {
      if (game.turn() === side) {
        const lines = await backend.analyze(game, ms);
        const chosen = chooseMove(game, lines);
        uciMove(game, chosen.pv[0]);
      } else {
        const moves = game.moves({verbose:true});
        game.move(moves[Math.floor(rand() * moves.length)]);
      }
    }
    const history = game.history({verbose:true});
    const promotions = history.filter(m => m.color === side && m.promotion === 'q').length;
    const queens = game.board().flat().filter(p => p?.color === side && p.type === 'q').length;
    const outcome = game.isCheckmate() ? (game.turn() === side ? 'loss' : 'win') : game.isDraw() ? 'draw' : 'unfinished';
    results.push({game:i+1, cheese:side, plies:history.length, outcome, promotions, queens_remaining:queens, pgn:game.pgn()});
  } finally { backend.stop(); }
}
console.log(JSON.stringify({engine:'stockfish@19.0.2 lite', ms_per_cheese_move:ms, max_plies:max, seed:'0x5eed1234', opponent:'seeded random legal moves', warning:'Smoke test only; budget differs from browser defaults and sample is too small to measure strength.', games:results}, null, 2));
