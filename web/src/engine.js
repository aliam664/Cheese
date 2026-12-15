// A single, serialized Web Worker speaks UCI. Terminating the worker cancels
// in-flight analysis so a stale result can never make a move in a new game.
import { hasPromoted } from './policy.js';

export class BrowserEngine {
  constructor(kind = 'lite') {
    this.kind = kind;
    this.worker = null;
    this.pending = null;
    this.waiter = null;
  }
  async start() {
    const name = this.kind === 'full' ? 'stockfish-19-single.js' : 'stockfish-19-lite-single.js';
    this.worker = new Worker(new URL(`./vendor/${name}`, document.baseURI));
    this.worker.onmessage = event => this.receive(String(event.data));
    this.worker.onerror = () => this.fail(new Error('موتور بارگیری نشد. اتصال اینترنت و سازگاری مرورگر را بررسی کنید.'));
    await this.commandUntil('uci', 'uciok', 90000);
    this.worker.postMessage('setoption name Hash value 16');
    await this.commandUntil('isready', 'readyok', 15000);
  }
  fail(error) {
    if (this.waiter) { clearTimeout(this.waiter.timer); this.waiter.reject(error); this.waiter = null; }
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(error); this.pending = null; }
  }
  stop() {
    this.fail(new Error('جست‌وجو لغو شد'));
    this.worker?.terminate();
    this.worker = null;
  }
  receive(text) {
    for (const line of text.split('\n')) {
      if (this.waiter && line.trim() === this.waiter.target) {
        const waiter = this.waiter; this.waiter = null; clearTimeout(waiter.timer); waiter.resolve();
      }
      if (!this.pending) continue;
      const info = line.match(/^info\s+.*?depth\s+(\d+).*?multipv\s+(\d+).*?score\s+(cp|mate)\s+(-?\d+)(.*?)(?:\s+pv\s+)(.+)$/);
      if (info && !/\b(?:lowerbound|upperbound)\b/.test(info[5])) {
        const candidate = {depth: Number(info[1]), multipv: Number(info[2]), kind: info[3], score: Number(info[4]), pv: info[6].trim().split(/\s+/)};
        const prev = this.pending.lines.get(candidate.multipv);
        if (!prev || candidate.depth >= prev.depth) this.pending.lines.set(candidate.multipv, candidate);
      }
      if (line.startsWith('bestmove ')) {
        const pending = this.pending; this.pending = null; clearTimeout(pending.timer);
        pending.resolve([...pending.lines.values()]);
      }
      if (line.startsWith('info string CRITICAL ERROR')) this.fail(new Error(line));
    }
  }
  commandUntil(command, target, timeout) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiter = null; reject(new Error('زمان انتظار برای آماده شدن موتور تمام شد.')); }, timeout);
      this.waiter = {target, resolve, reject, timer};
      this.worker.postMessage(command);
    });
  }
  async pass(game, roots, ms, count) {
    if (!this.worker || this.pending) throw new Error('موتور آماده نیست.');
    this.worker.postMessage(`setoption name MultiPV value ${count}`);
    const moves = game.history({verbose: true}).map(m => m.lan);
    this.worker.postMessage('position startpos' + (moves.length ? ' moves ' + moves.join(' ') : ''));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending = null; reject(new Error('جست‌وجوی موتور متوقف شد.')); }, Math.max(30000, ms * 5));
      this.pending = {resolve, reject, timer, lines: new Map()};
      this.worker.postMessage(`go movetime ${Math.max(30, Math.floor(ms))}` + (roots?.length ? ' searchmoves ' + roots.join(' ') : ''));
    });
  }
  async analyze(game, ms) {
    const legal = game.moves({verbose: true});
    if (!legal.length) return [];
    const active = !hasPromoted(game, game.turn()) && game.board().flat().some(p => p?.type === 'p' && p.color === game.turn());
    const first = await this.pass(game, null, active ? ms * .6 : ms, active ? Math.min(8, legal.length) : 1);
    const pawns = legal.filter(m => m.piece === 'p').map(m => m.lan);
    if (!active || !pawns.length) return first;
    return first.concat(await this.pass(game, pawns, ms * .4, Math.min(8, pawns.length)));
  }
}
