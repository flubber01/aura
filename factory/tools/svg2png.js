#!/usr/bin/env node
/*
 * AURA 2.0 · SVG→PNG Werkzeug (Bind-In, keine App-Dependency).
 * Nutzung: node svg2png.js <input.svg> <output.png> <width> <height>
 * Sucht @resvg/resvg-js in: AURA_RESVG_LIB (Pfad zur .js) → ./pngtool → global.
 */
'use strict';
const fs = require('fs');

function loadResvg() {
  const candidates = [];
  if (process.env.AURA_RESVG_LIB) candidates.push(process.env.AURA_RESVG_LIB);
  candidates.push('/home/user/tools/pngtool/node_modules/@resvg/resvg-js');
  candidates.push('/home/user/aura/.tools/pngtool/node_modules/@resvg/resvg-js');
  candidates.push(require('path').join(__dirname, '..', '..', 'pngtool', 'node_modules', '@resvg', 'resvg-js'));
  candidates.push('@resvg/resvg-js');
  for (const c of candidates) {
    try { return require(c).Resvg; } catch (e) { /* weiter */ }
  }
  throw new Error('resvg nicht gefunden — factory/tools/setup-tools.sh ausführen oder AURA_RESVG_LIB setzen.');
}

const [inFile, outFile, w, h] = process.argv.slice(2);
if (!inFile || !outFile) {
  console.error('usage: node svg2png.js <in.svg> <out.png> [width] [height]');
  process.exit(2);
}
const Resvg = loadResvg();
const svg = fs.readFileSync(inFile, 'utf8');
const opts = w ? { fitTo: { mode: 'width', value: Number(w) } } : {};
const r = new Resvg(svg, opts);
fs.writeFileSync(outFile, r.render().asPng());
process.stdout.write('ok ' + outFile + '\n');
