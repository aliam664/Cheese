// A single, serialized Web Worker speaks UCI. Terminating the worker cancels
// in-flight analysis so a stale result can never make a move in a new game.

export class BrowserEngine {
  constructor(kind = 'lite', onProgress = () => {}) {
    this.kind = kind;
    this.onProgress = onProgress;
    this.progressPort = null;
    this.started = false;
    this.worker = null;
    this.pending = null;
    this.waiter = null;
  }
  async start() {
    const name = this.kind === 'full' ? 'stockfish-19-single.js' : 'stockfish-19-lite-single.js';
    this.onProgress({phase: 'loading'});
    this.worker = new Worker(new URL(`./vendor/${name}`, document.baseURI));
    // Stockfish.js streams its own WASM and reports actual bytes via a MessagePort.
    // A missing port means indeterminate progress, not a second download.
    if (typeof MessageChannel !== 'undefined') {
      const channel = new MessageChannel();
      this.progressPort = channel.port1;
      channel.port1.onmessage = ({data}) => {
        if (this.started || !this.worker || !Number.isFinite(data?.loaded) || !Number.isFinite(data?.total) || data.total <= 0) return;
        this.onProgress({phase: data.loaded >= data.total ? 'initializing' : 'loading', loaded: data.loaded, total: data.total});
      };
      this.worker.postMessage({progressPort: channel.port2}, [channel.port2]);
    }
    this.worker.onmessage = event => this.receive(String(event.data));
    this.worker.onmessageerror = () => this.fail(new Error('پیام موتور دریافت نشد. دوباره تلاش کنید.'));
    this.worker.onerror = () => this.fail(new Error('موتور بارگیری نشد. اتصال اینترنت و سازگاری مرورگر را بررسی کنید.'));
    await this.commandUntil('uci', 'uciok', this.kind === 'full' ? 600000 : 180000);
    this.worker.postMessage('setoption name Hash value 16');
    await this.commandUntil('isready', 'readyok', 15000);
    this.started = true;
    this.progressPort?.close(); this.progressPort = null;
    this.onProgress({phase: 'ready'});
  }
  fail(error) {
    if (this.waiter) { clearTimeout(this.waiter.timer); this.waiter.reject(error); this.waiter = null; }
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(error); this.pending = null; }
  }
  stop() {
    this.fail(new Error('جست‌وجو لغو شد'));
    this.progressPort?.close(); this.progressPort = null;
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
    const pawns = legal.filter(m => m.piece === 'p').map(m => m.lan);
    const queens = legal.filter(m => m.piece === 'q').map(m => m.lan);
    // Search the main lines deeply, then broaden coverage of pawn and queen moves.
    // Promotion continues to matter after the first promoted queen.
    const phases = [{roots: null, share: .65, count: Math.min(5, legal.length)}];
    if (pawns.length) phases.push({roots: pawns, share: .25, count: Math.min(4, pawns.length)});
    if (queens.length) phases.push({roots: queens, share: .10, count: Math.min(3, queens.length)});
    const totalShare = phases.reduce((sum, phase) => sum + phase.share, 0);
    const lines = [];
    for (const phase of phases) {
      if (!this.worker) throw new Error('جست‌وجو لغو شد');
      lines.push(...await this.pass(game, phase.roots, ms * phase.share / totalShare, phase.count));
    }
    return lines;
  }
}
