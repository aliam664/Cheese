import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { BrowserEngine } from '../src/engine.js';

let latestWorker;
class FakePort {
  constructor() { this.closed = false; }
  close() { this.closed = true; }
  emit(data) { if (!this.closed) this.onmessage?.({data}); }
}
class FakeChannel {
  constructor() { this.port1 = new FakePort(); this.port2 = {peer: this.port1}; }
}
class FakeWorker {
  constructor(url) { this.url = url; this.commands = []; this.terminated = false; latestWorker = this; }
  postMessage(message) {
    if (typeof message === 'object') { this.progress = message.progressPort.peer; return; }
    this.commands.push(message);
    if (message === 'uci') queueMicrotask(() => this.onmessage?.({data:'uciok'}));
    if (message === 'isready') queueMicrotask(() => this.onmessage?.({data:'readyok'}));
    if (message.startsWith('go ')) queueMicrotask(() => {
      this.onmessage?.({data:'info depth 4 multipv 1 score cp 20 pv e2e4 e7e5'});
      this.onmessage?.({data:'bestmove e2e4'});
    });
  }
  terminate() { this.terminated = true; }
}
globalThis.document = {baseURI:'https://example.com/Cheese/'};
globalThis.Worker = FakeWorker;
globalThis.MessageChannel = FakeChannel;

test('reports actual progress, initialization, ready and closes the progress port', async () => {
  const states = [];
  const e = new BrowserEngine('full', value => states.push(value));
  const start = e.start();
  assert.match(String(latestWorker.url), /\/Cheese\/vendor\/stockfish-19-single\.js$/);
  latestWorker.progress.emit({loaded:25,total:100});
  latestWorker.progress.emit({loaded:100,total:100});
  await start;
  assert.deepEqual(states.map(x=>x.phase), ['loading','loading','initializing','ready']);
  assert.equal(states[1].loaded,25);
  assert.equal(latestWorker.progress.closed,true);
  e.stop();
  assert.equal(latestWorker.terminated,true);
});

test('searches both pawn and queen moves, even after promotion', async () => {
  const engine = new BrowserEngine('lite');
  await engine.start();
  const game = new Chess();
  for (const move of ['a4','h5','a5','h4','a6','h3','axb7','hxg2','bxa8=Q','Nf6']) game.move(move);
  await engine.analyze(game, 3000);
  const searches = latestWorker.commands.filter(x => x.startsWith('go '));
  assert.equal(searches.length, 3);
  assert.match(searches[1], /searchmoves.*b2b4/);
  assert.match(searches[2], /searchmoves.*a8/);
  engine.stop();
});

test('cancellation rejects an in-flight startup and prevents late progress', async () => {
  const original = FakeWorker.prototype.postMessage;
  FakeWorker.prototype.postMessage = function(message) {
    if (typeof message === 'object') this.progress = message.progressPort.peer;
    else this.commands.push(message);
  };
  try {
    const states=[]; const e = new BrowserEngine('lite', x => states.push(x));
    const starting = e.start();
    const port = latestWorker.progress;
    e.stop();
    await assert.rejects(starting, /لغو/);
    port.emit({loaded:10,total:100});
    assert.equal(states.length,1);
    assert.equal(latestWorker.terminated,true);
  } finally { FakeWorker.prototype.postMessage = original; }
});
