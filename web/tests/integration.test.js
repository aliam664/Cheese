import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { JSDOM } from 'jsdom';

// jsdom emulates the page; a real Stockfish.js Node process emulates the
// browser Worker's UCI transport. A real-browser smoke test is still valuable.
class StockfishWorker {
  constructor(url) {
    const filename = String(url).split('/').at(-1);
    this.proc = spawn(process.execPath, [`node_modules/stockfish/bin/${filename}`]);
    this.proc.on('error', error => this.onerror?.(error));
    createInterface({input:this.proc.stdout}).on('line', line => this.onmessage?.({data:line}));
  }
  postMessage(message) { if (typeof message === 'string') this.proc.stdin.write(message + '\n'); }
  terminate() { this.proc.kill(); }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (fn()) return; await sleep(30); }
  throw new Error('UI did not reach the expected state');
}
function setup(saved) {
  const html = readFileSync('dist/index.html', 'utf8');
  const dom = new JSDOM(html, {url:'http://localhost:4173/', runScripts:'outside-only', pretendToBeVisual:true});
  dom.window.Worker = StockfishWorker;
  dom.window.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function() { this.open = false; };
  if (saved) dom.window.localStorage.setItem('cheese-mobile-game-v1', JSON.stringify(saved));
  dom.window.eval(readFileSync('dist/app.js','utf8'));
  return dom;
}

test('board, legal moves, real engine suggestion and reload', {timeout:30000}, async () => {
  const dom = setup();
  const d = dom.window.document;
  assert.equal(d.querySelectorAll('.square').length,64);
  d.querySelector('[data-square="e2"]').click();
  assert.ok(d.querySelector('[data-square="e4"]').classList.contains('legal'));
  d.querySelector('[data-square="e4"]').click();
  assert.match(d.querySelector('#moves').textContent,/e4/);
  assert.match(d.querySelector('#status-title').textContent,/سیاه/);
  d.querySelector('#thinking-time').value = '3000';
  d.querySelector('#hint').click();
  await until(() => !d.querySelector('#suggestion-result').hidden || !!d.querySelector('#engine-message').textContent && !d.querySelector('#hint').disabled);
  assert.equal(d.querySelector('#engine-message').textContent,'');
  assert.ok(d.querySelector('#suggestion-move').textContent.length);
  assert.equal(d.querySelectorAll('.square.hint').length,2);
  const saved = JSON.parse(dom.window.localStorage.getItem('cheese-mobile-game-v1'));
  assert.deepEqual(saved.moves,['e2e4']);
  d.querySelector('#new-game').click(); // closes the Stockfish process
  dom.window.close();
  const reopened = setup(saved);
  assert.match(reopened.window.document.querySelector('#moves').textContent,/e4/);
  reopened.window.close();
});

test('promotion dialog permits underpromotion without counting a queen', () => {
  const saved = {moves:['a2a4','h7h5','a4a5','h5h4','a5a6','h4h3','a6b7','h3g2'],mode:'analysis',type:'lite',flipped:false};
  const dom = setup(saved);
  const d = dom.window.document;
  d.querySelector('[data-square="b7"]').click();
  d.querySelector('[data-square="a8"]').click();
  assert.equal(d.querySelector('#promotion-dialog').open,true);
  d.querySelector('[aria-label="اسب"]').click();
  assert.equal(d.querySelector('#white-promotions').textContent,'۰');
  assert.match(d.querySelector('#moves').textContent,/a8=N/);
  dom.window.close();
});

test('download status displays actual progress and cancel ignores stale updates', async () => {
  let instance;
  class Port { close() { this.closed = true; } emit(data) { if (!this.closed) this.onmessage?.({data}); } }
  class Channel { constructor() { this.port1 = new Port(); this.port2 = {peer:this.port1}; } }
  class SlowWorker {
    constructor() { instance = this; }
    postMessage(message) { if (typeof message === 'object') this.port = message.progressPort.peer; }
    terminate() { this.terminated = true; }
  }
  const html = readFileSync('dist/index.html', 'utf8');
  const dom = new JSDOM(html, {url:'http://localhost:4173/', runScripts:'outside-only', pretendToBeVisual:true});
  dom.window.Worker = SlowWorker; dom.window.MessageChannel = Channel;
  dom.window.eval(readFileSync('dist/app.js','utf8'));
  const d=dom.window.document;
  d.querySelector('#engine-type').value='full';
  d.querySelector('#hint').click();
  instance.port.emit({loaded:25,total:100});
  assert.equal(d.querySelector('#engine-progress-percent').textContent,'۲۵٪');
  assert.equal(d.querySelector('#engine-progress-bar').value,25);
  assert.equal(d.querySelector('#engine-progress').hidden,false);
  const oldPort=instance.port;
  d.querySelector('#cancel-engine').click();
  await sleep(0);
  assert.equal(instance.terminated,true);
  oldPort.emit({loaded:50,total:100});
  assert.equal(d.querySelector('#engine-progress').hidden,true);
  assert.match(d.querySelector('#engine-message').textContent,/لغو/);
  assert.equal(d.querySelector('#hint').disabled,false);
  dom.window.close();
});
