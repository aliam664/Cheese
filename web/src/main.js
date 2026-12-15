import { Chess } from 'chess.js';
import { BrowserEngine } from './engine.js';
import { chooseMove, hasPromoted, uciMove } from './policy.js';

const $ = id => document.getElementById(id);
const boardEl = $('board');
const modeEl = $('mode');
const typeEl = $('engine-type');
const hintEl = $('hint');
const statusTitle = $('status-title');
const statusDetail = $('status-detail');
const engineMessage = $('engine-message');
const pieceNames = {p: 'پیاده', n: 'اسب', b: 'فیل', r: 'رخ', q: 'وزیر', k: 'شاه'};
const formatNumber = n => String(n).replace(/\d/g, x => '۰۱۲۳۴۵۶۷۸۹'[Number(x)]);
let game = new Chess();
let flipped = false;
let selected = null;
let suggestion = null;
let busy = false;
let engine = null;
let enginePromise = null;
let generation = 0;
let lastError = '';
const storageKey = 'cheese-mobile-game-v1';

function save() {
  try { localStorage.setItem(storageKey, JSON.stringify({moves: game.history({verbose: true}).map(m => m.lan), mode: modeEl.value, type: typeEl.value, flipped})); } catch { /* private browsing / quota */ }
}
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (!saved || !Array.isArray(saved.moves)) return;
    const restored = new Chess();
    for (const move of saved.moves) uciMove(restored, move);
    game = restored;
    if (['analysis', 'white', 'black'].includes(saved.mode)) modeEl.value = saved.mode;
    if (['lite', 'full'].includes(saved.type)) typeEl.value = saved.type;
    flipped = !!saved.flipped;
  } catch { game = new Chess(); }
}
function invalidate() {
  generation++;
  engine?.stop();
  engine = null;
  enginePromise = null;
  busy = false;
  lastError = '';
}
async function getEngine() {
  if (!enginePromise) {
    engine = new BrowserEngine(typeEl.value);
    enginePromise = engine.start();
  }
  await enginePromise;
  return engine;
}
function promotions(color) {
  return game.history({verbose:true}).filter(m => m.color === color && m.piece === 'p' && m.promotion === 'q').length;
}
function humanColor() { return modeEl.value === 'white' ? 'w' : modeEl.value === 'black' ? 'b' : null; }
function canMove() { return !busy && !game.isGameOver() && (!humanColor() || humanColor() === game.turn()); }
function statusText() {
  if (game.isCheckmate()) return `کیش و مات؛ ${game.turn() === 'w' ? 'سیاه' : 'سفید'} برنده شد.`;
  if (game.isStalemate()) return 'بازی با پات مساوی شد.';
  if (game.isThreefoldRepetition()) return 'بازی با تکرار موقعیت مساوی شد.';
  if (game.isDrawByFiftyMoves()) return 'بازی طبق قانون ۵۰ حرکت مساوی شد.';
  if (game.isInsufficientMaterial()) return 'بازی به علت کمبود مهره مساوی شد.';
  if (game.isDraw()) return 'بازی مساوی شد.';
  return `نوبت ${game.turn() === 'w' ? 'سفید' : 'سیاه'} است`;
}
function render() {
  const history = game.history({verbose: true});
  const last = history.at(-1);
  const legalTargets = selected ? game.moves({square:selected, verbose:true}).map(m => m.to) : [];
  const ranks = flipped ? [1,2,3,4,5,6,7,8] : [8,7,6,5,4,3,2,1];
  const files = flipped ? [...'hgfedcba'] : [...'abcdefgh'];
  const fragment = document.createDocumentFragment();
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const square = files[col] + ranks[row];
    const piece = game.get(square);
    const dark = (('abcdefgh'.indexOf(files[col]) + ranks[row] - 1) % 2) === 0;
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.square = square; button.setAttribute('role', 'gridcell');
    button.setAttribute('aria-label', `${square}: ${piece ? `${piece.color === 'w' ? 'سفید' : 'سیاه'} ${pieceNames[piece.type]}` : 'خانه خالی'}`);
    button.className = ['square', dark && 'dark', (last?.from === square || last?.to === square) && 'last', selected === square && 'selected', legalTargets.includes(square) && 'legal', piece && 'occupied', (suggestion?.from === square || suggestion?.to === square) && 'hint'].filter(Boolean).join(' ');
    if (piece) {
      const image = document.createElement('img');
      image.src = `./pieces/${piece.color}${piece.type.toUpperCase()}.svg`; image.alt = ''; image.draggable = false; button.append(image);
    }
    if (col === 0) { const c = document.createElement('span'); c.className = 'coord rank'; c.textContent = ranks[row]; button.append(c); }
    if (row === 7) { const c = document.createElement('span'); c.className = 'coord file'; c.textContent = files[col]; button.append(c); }
    fragment.append(button);
  }
  boardEl.replaceChildren(fragment);
  statusTitle.textContent = statusText();
  statusDetail.textContent = busy ? 'موتور در حال فکر کردن است…' : game.isGameOver() ? 'می‌توانید یک بازی جدید شروع کنید.' : game.isCheck() ? 'شاه در کیش است.' : 'روی مهره و سپس خانهٔ مقصد بزنید.';
  $('status-icon').textContent = busy ? '✦' : game.isGameOver() ? '♛' : '♟';
  $('white-promotions').textContent = formatNumber(promotions('w'));
  $('black-promotions').textContent = formatNumber(promotions('b'));
  const topColor = flipped ? 'w' : 'b', bottomColor = flipped ? 'b' : 'w';
  for (const [prefix, color] of [['top',topColor], ['bottom',bottomColor]]) {
    $(`${prefix}-name`).textContent = color === 'w' ? 'مهره‌های سفید' : 'مهره‌های سیاه';
    $(`${prefix}-sub`).textContent = color === 'w' ? 'WHITE PIECES' : 'BLACK PIECES';
    $(`${prefix}-turn`).textContent = color === 'w' ? 'سفید' : 'سیاه';
    $(`${prefix}-turn`).classList.toggle('active', !game.isGameOver() && game.turn() === color);
  }
  hintEl.disabled = busy || game.isGameOver();
  const retryComputer = humanColor() && game.turn() !== humanColor();
  hintEl.innerHTML = busy ? '<span class="button-sparkle">✦</span> در حال فکر کردن…' : retryComputer ? '<span class="button-sparkle">✦</span> تلاش دوباره برای حرکت موتور' : '<span class="button-sparkle">✦</span> پیشنهاد حرکت <span class="button-arrow">←</span>';
  $('suggestion-empty').hidden = !!suggestion;
  $('suggestion-result').hidden = !suggestion;
  if (suggestion) {
    $('suggestion-move').textContent = suggestion.san;
    $('suggestion-eval').textContent = suggestion.evaluation;
  }
  engineMessage.textContent = lastError || (busy ? (typeEl.value === 'full' ? 'بارگیری نخست نسخهٔ کامل ممکن است زمان‌بر باشد.' : 'در حال بررسی حرکت‌ها…') : '');
  const moves = $('moves');
  if (!history.length) moves.innerHTML = '<span class="empty-moves">هنوز حرکتی انجام نشده است.</span>';
  else {
    const spans = [];
    for (let i = 0; i < history.length; i += 2) {
      const span = document.createElement('span');
      span.textContent = `${Math.floor(i / 2) + 1}. ${history[i].san}${history[i+1] ? '  ' + history[i+1].san : ''}`;
      spans.push(span);
    }
    moves.replaceChildren(...spans);
    moves.scrollTop = moves.scrollHeight;
  }
}
function maybeComputerMove() {
  if (!busy && !game.isGameOver() && humanColor() && game.turn() !== humanColor()) void analyze(true);
}
async function analyze(play = false) {
  if (busy || game.isGameOver()) return;
  const run = generation;
  selected = null; suggestion = null; lastError = ''; busy = true; render();
  try {
    const backend = await getEngine();
    if (run !== generation) return;
    // A longer budget improves mobile results but still avoids blocking the UI.
    const lines = await backend.analyze(game, typeEl.value === 'full' ? 1800 : 1000);
    if (run !== generation) return;
    const choice = chooseMove(game, lines);
    const trial = new Chess(game.fen());
    const move = uciMove(trial, choice.pv[0]);
    const score = choice.kind === 'mate' ? `مات ${choice.score}` : `${choice.score >= 0 ? '+' : ''}${(choice.score / 100).toFixed(2)}`;
    if (play) {
      uciMove(game, choice.pv[0]);
      save();
    } else {
      suggestion = {from:move.from, to:move.to, san:move.san, evaluation:`ارزیابی Stockfish: ${score} · از دید نوبت بازی`};
    }
  } catch (err) {
    if (run === generation) { lastError = err?.message || 'خطا در اجرای موتور.'; engine?.stop(); engine = null; enginePromise = null; }
  } finally {
    if (run === generation) { busy = false; render(); }
  }
}
function applyMove(from, to, promotion) {
  try {
    game.move({from, to, promotion});
    selected = null; suggestion = null; lastError = '';
    save(); render(); maybeComputerMove();
  } catch { selected = null; render(); }
}
function askPromotion(from, to) {
  const dialog = $('promotion-dialog');
  const options = $('promotion-options');
  options.replaceChildren();
  const color = game.turn();
  for (const type of ['q','r','b','n']) {
    const button = document.createElement('button'); button.type = 'button'; button.setAttribute('aria-label', pieceNames[type]);
    const img = document.createElement('img'); img.src = `./pieces/${color}${type.toUpperCase()}.svg`; img.alt = pieceNames[type];
    button.append(img); button.addEventListener('click', () => { dialog.close(); applyMove(from, to, type); }); options.append(button);
  }
  dialog.showModal();
}
boardEl.addEventListener('click', event => {
  const square = event.target.closest('button[data-square]')?.dataset.square;
  if (!square || !canMove()) return;
  const piece = game.get(square);
  if (selected) {
    const possibilities = game.moves({square: selected, verbose:true}).filter(m => m.to === square);
    if (possibilities.length) {
      if (possibilities.some(m => m.promotion)) askPromotion(selected, square);
      else applyMove(selected, square);
      return;
    }
  }
  selected = piece?.color === game.turn() && selected !== square ? square : null;
  suggestion = null; render();
});
$('cancel-promotion').addEventListener('click', () => $('promotion-dialog').close());
$('hint').addEventListener('click', () => void analyze(!!humanColor() && game.turn() !== humanColor()));
$('flip').addEventListener('click', () => { flipped = !flipped; save(); render(); });
$('new-game').addEventListener('click', () => { invalidate(); game = new Chess(); selected = null; suggestion = null; save(); render(); maybeComputerMove(); });
$('undo').addEventListener('click', () => {
  invalidate();
  if (game.history().length) game.undo();
  if (humanColor() && game.turn() !== humanColor() && game.history().length) game.undo();
  selected = null; suggestion = null; save(); render();
});
modeEl.addEventListener('change', () => {
  invalidate(); selected = null; suggestion = null;
  if (modeEl.value === 'white') flipped = false;
  if (modeEl.value === 'black') flipped = true;
  save(); render(); maybeComputerMove();
});
typeEl.addEventListener('change', () => { invalidate(); suggestion = null; save(); render(); maybeComputerMove(); });
restore();
render();
maybeComputerMove();
