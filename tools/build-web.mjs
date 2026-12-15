import { build } from 'esbuild';
import { cp, mkdir, rm, copyFile } from 'node:fs/promises';

await rm('dist', {recursive: true, force: true});
await mkdir('dist/vendor', {recursive: true});
await build({entryPoints: ['web/src/main.js'], bundle: true, minify: true, target: 'es2020', format: 'esm', outfile: 'dist/app.js'});
await cp('web/index.html', 'dist/index.html');
await cp('web/style.css', 'dist/style.css');
await cp('web/pieces', 'dist/pieces', {recursive: true});
for (const file of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm', 'stockfish-19-single.js', 'stockfish-19-single.wasm'])
  await copyFile(`node_modules/stockfish/bin/${file}`, `dist/vendor/${file}`);
await copyFile('node_modules/stockfish/Copying.txt', 'dist/vendor/STOCKFISH-COPYING.txt');
await copyFile('node_modules/chess.js/LICENSE', 'dist/vendor/CHESS-JS-LICENSE.txt');
console.log('Built dist/ (Lite and full Stockfish 19, single-threaded).');
