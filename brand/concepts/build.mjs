// Logo concept generator. Writes the concept SVGs, index.html and preview PNGs in brand/concepts/.
// Run: SHARP_FROM=$HOME/kyers-website node brand/concepts/build.mjs
// Every path below is hand-placed on a 64 unit grid (marks) or a 16 unit pixel grid (favicons).
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const here = new URL('.', import.meta.url).pathname;

// Proposed family palette. One mid-tone per chain that holds up on light and dark.
// Dingo moves from orange to teal so it no longer collides with Doge gold and Bells coral.
const CHAINS = {
  hub: { name: 'Scrypt', domain: 'scryptscan.com', color: '#8b98ae', glyph: 'S' },
  ltc: { name: 'Litecoin', domain: 'litecoinscan.com', color: '#3e74d6', glyph: 'L' },
  doge: { name: 'Dogecoin', domain: 'dogecoinscan.com', color: '#d29a0c', glyph: 'D' },
  bells: { name: 'Bellscoin', domain: 'bellscoinscan.com', color: '#e2513b', glyph: 'B' },
  pep: { name: 'Pepecoin', domain: 'pepecoinscan.com', color: '#2e9f58', glyph: 'P' },
  dingo: { name: 'Dingocoin', domain: 'dingocoinscan.com', color: '#119fae', glyph: 'd' },
  litvm: { name: 'LitVM', domain: 'litvmscan.com', color: '#7366ef', glyph: 'V' },
};
const IDS = Object.keys(CHAINS);
const L1 = ['ltc', 'doge', 'bells', 'pep', 'dingo'];
const THEMES = {
  light: { ink: '#0e1a2e', paper: '#ffffff', dim: 'rgba(14,26,46,.12)', bg: '#ffffff', panel: '#f3f5f9', text: '#0e1a2e', muted: '#5f6b80' },
  dark: { ink: '#eaf0fa', paper: '#0b1426', dim: 'rgba(234,240,250,.14)', bg: '#0b1426', panel: '#111d35', text: '#eaf0fa', muted: '#8b98ae' },
};

// ---------- Direction 1: Link. A stencil S made of two linked blocks. Top block is ink, bottom block is the chain.
const LINK_UPPER = 'M51 6H22A12 12 0 0 0 10 18v0a12 12 0 0 0 12 12h32v-8H22a4 4 0 0 1 0-8h32v-5a3 3 0 0 0-3-3z';
const LINK_UPPER_16 = 'M13 1H4a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h10V6H5V4h9V2a1 1 0 0 0-1-1z';
const link = {
  title: 'Link',
  idea: 'A stencil S built from two linked blocks. The top block is always ScryptScan ink; the bottom block takes the chain color. Family by shape, chain by color.',
  mark: (id, t) => {
    const c = id === 'hub' ? t.hubLow : CHAINS[id].color;
    return `<path class="ink" fill="${t.ink}" d="${LINK_UPPER}"/>
  <path fill="${c}" transform="rotate(180 32 32)" d="${LINK_UPPER}"/>`;
  },
  fav: (id, t) => {
    const c = id === 'hub' ? t.hubLow : CHAINS[id].color;
    return `<path class="ink" fill="${t.ink}" d="${LINK_UPPER_16}"/>
  <path fill="${c}" transform="rotate(180 8 8)" d="${LINK_UPPER_16}"/>`;
  },
  word: (id) => `<span class="w1">${CHAINS[id].name}<b style="color:var(--acc)">Scan</b></span>`,
};

// ---------- Direction 2: Viewfinder. Scan brackets frame a block that holds the chain glyph.
const BRACKETS = 'M5.5 21V13.5a8 8 0 0 1 8-8H21M43 5.5h7.5a8 8 0 0 1 8 8V21M58.5 43v7.5a8 8 0 0 1-8 8H43M21 58.5h-7.5a8 8 0 0 1-8-8V43';
const GLYPHS = {
  S: '<path d="M38.5 23.5H29.75a4.25 4.25 0 0 0 0 8.5h4.5a4.25 4.25 0 0 1 0 8.5H25.5"/>',
  L: '<path d="M27 23v18h11"/>',
  D: '<path d="M25.5 23v18h4a9 9 0 0 0 0-18z"/>',
  B: '<path d="M27 32h6a4.5 4.5 0 0 1 0 9h-6V23h5.5a4.5 4.5 0 0 1 0 9"/>',
  P: '<path d="M27.5 41V23h5.25a4.75 4.75 0 0 1 0 9.5H27.5"/>',
  d: '<circle cx="30.5" cy="35.5" r="5.5"/><path d="M36 22v19"/>',
  V: '<path d="M25.5 23.5 32 40.5l6.5-17"/>',
};
const view = {
  title: 'Viewfinder',
  idea: 'Four scan brackets (the family) frame a solid block carrying a drawn chain glyph: S, L, D, B, P, d, V. The most explicit per-chain identity; at 16px the glyph drops and the colored block carries it.',
  mark: (id, t) => {
    const hub = id === 'hub';
    const blockFill = hub ? t.ink : CHAINS[id].color;
    const glyphStroke = hub ? t.paper : '#ffffff';
    return `<path class="inks" fill="none" stroke="${t.ink}" stroke-width="6" stroke-linecap="round" d="${BRACKETS}"/>
  <rect${hub ? ' class="ink"' : ''} x="16" y="16" width="32" height="32" rx="8" fill="${blockFill}"/>
  <g${hub ? ' class="papers"' : ''} fill="none" stroke="${glyphStroke}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[CHAINS[id].glyph]}</g>`;
  },
  fav: (id, t) => {
    const hub = id === 'hub';
    return `<path class="ink" fill="${t.ink}" d="M0 0h5v2H2v3H0zM16 0v5h-2V2h-3V0zM16 16h-5v-2h3v-3h2zM0 16v-5h2v3h3v2z"/>
  <rect${hub ? ' class="ink"' : ''} x="4" y="4" width="8" height="8" rx="2" fill="${hub ? t.ink : CHAINS[id].color}"/>`;
  },
  word: (id) => `<span class="w2">${CHAINS[id].name.toLowerCase()}<i>/</i><b style="color:var(--acc)">scan</b></span>`,
};

// ---------- Direction 3: Lattice. A 3x3 block grid with an S path lit. Hub lights the path in all five L1 chain colors.
const CELLS = [];
for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) CELLS.push([r, c]);
// A snake through all nine cells, top right to bottom left. Linked neighbours get a bridge; the two missing
// vertical links are the counters of the S.
const S_PATH = ['0,2', '0,1', '0,0', '1,0', '1,1', '1,2', '2,2', '2,1', '2,0'];
const lattice = {
  title: 'Lattice',
  idea: 'Scrypt is a memory-hard hash that walks memory cell by cell. The mark is nine blocks chained in a snake that draws an S: a chain of blocks, a memory walk and the initial at once. Pixel native, so it is the sharpest at 16px. Chains recolor the blocks.',
  // g: ox/dx/w for columns, oy/dy/h for rows, rx corner, n = seam notch depth on in-row links.
  cells: (id, t, g) => {
    const fill = id === 'hub' ? t.ink : CHAINS[id].color;
    const cls = id === 'hub' ? ' class="ink"' : '';
    const X = (c) => g.ox + c * g.dx;
    const Y = (r) => g.oy + r * g.dy;
    const blocks = CELLS.map(([r, c]) => `<rect${cls} x="${X(c)}" y="${Y(r)}" width="${g.w}" height="${g.h}" rx="${g.rx}" fill="${fill}"/>`);
    // Links between consecutive cells: in-row links leave a small seam so each block still reads;
    // row-to-row links are full width so the S turns are solid and the two open gaps become its counters.
    const links = S_PATH.slice(1).map((k, i) => {
      const [r1, c1] = S_PATH[i].split(',').map(Number);
      const [r2, c2] = k.split(',').map(Number);
      if (r1 === r2) return `<rect${cls} x="${X(Math.min(c1, c2)) + g.w - g.rx}" y="${Y(r1) + g.n}" width="${g.dx - g.w + 2 * g.rx}" height="${g.h - 2 * g.n}" fill="${fill}"/>`;
      return `<rect${cls} x="${X(c1) + g.n}" y="${Y(Math.min(r1, r2)) + g.h - g.rx}" width="${g.w - 2 * g.n}" height="${g.dy - g.h + 2 * g.rx}" fill="${fill}"/>`;
    });
    return blocks.concat(links).join('\n  ');
  },
  mark: (id, t) => lattice.cells(id, t, { ox: 4, dx: 20, w: 16, oy: 4, dy: 21, h: 14, rx: 4, n: 3 }),
  fav: (id, t) => lattice.cells(id, t, { ox: 1, dx: 5, w: 4, oy: 0, dy: 6, h: 4, rx: 1, n: 0 }),
  word: (id) => `<span class="w3">${CHAINS[id].name.toLowerCase()}<b style="color:var(--acc)">scan</b></span>`,
};

const DIRS = { link, viewfinder: view, lattice };

// Standalone files carry a prefers-color-scheme block so browser tabs and the OS pick the right ink.
const STYLE = `<style>.ink{fill:#0e1a2e}.inks{stroke:#0e1a2e}.papers{stroke:#fff}.dim{fill:#0e1a2e;fill-opacity:.12}@media (prefers-color-scheme:dark){.ink{fill:#eaf0fa}.inks{stroke:#eaf0fa}.papers{stroke:#0b1426}.dim{fill:#eaf0fa;fill-opacity:.16}}</style>`;
const fileTheme = { ...THEMES.light, hubLow: '#8b98ae' };
const themed = (name) => ({ ...THEMES[name], hubLow: '#8b98ae' });

function svg(body, vb, { style = false, size } = {}) {
  const s = size ? ` width="${size}" height="${size}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}"${s}>${style ? `\n  ${STYLE}` : ''}\n  ${body}\n</svg>\n`;
}

for (const [dir, D] of Object.entries(DIRS)) {
  const out = join(here, dir);
  mkdirSync(out, { recursive: true });
  for (const id of IDS) writeFileSync(join(out, `${id}.svg`), svg(D.mark(id, fileTheme), 64, { style: true }));
  writeFileSync(join(out, 'favicon-16.svg'), svg(D.fav('hub', fileTheme), 16, { style: true, size: 16 }));
}

// ---------- index.html preview sheet (inline SVG so the dark panel gets true dark ink).
const SIZES = [16, 32, 64, 256];
function inline(dir, id, theme, px) {
  const D = DIRS[dir];
  const t = themed(theme);
  return px <= 16 ? svg(D.fav(id, t), 16, { size: px }) : svg(D.mark(id, t), 64, { size: px });
}
function panel(dir, theme) {
  const D = DIRS[dir];
  const sizes = SIZES.map((px) => `<figure>${inline(dir, 'hub', theme, px)}<figcaption>${px}px</figcaption></figure>`).join('');
  const chains = IDS.map((id) => `<figure>${inline(dir, id, theme, 64)}<figcaption>${id}</figcaption></figure>`).join('');
  const favs = IDS.map((id) => `<figure>${inline(dir, id, theme, 16)}${inline(dir, id, theme, 32)}<figcaption>${id}</figcaption></figure>`).join('');
  const lockups = ['hub', 'ltc', 'pep']
    .map((id) => `<div class="lockup" style="--acc:${id === 'hub' ? THEMES[theme].muted : CHAINS[id].color}">${inline(dir, id, theme, 32)}${D.word(id)}</div>`)
    .join('');
  return `<section class="panel ${theme}"><div class="row sizes">${sizes}</div><div class="row">${chains}</div><div class="row favs">${favs}</div><div class="row lock">${lockups}</div></section>`;
}
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ScryptScan logo concepts</title>
<style>
body{margin:0;font:15px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:#e9edf3;color:#0e1a2e}
header,.dir{max-width:1500px;margin:0 auto;padding:24px}
h1{margin:0 0 4px;font-size:26px;letter-spacing:-.02em}h2{margin:0;font-size:22px;letter-spacing:-.02em}
.dir p{margin:4px 0 14px;max-width:900px;color:#3c475a}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.panel{border-radius:16px;padding:20px}.panel.light{background:#fff}.panel.dark{background:#0b1426;color:#eaf0fa}
.row{display:flex;flex-wrap:wrap;align-items:flex-end;gap:18px;margin-bottom:18px}
figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:6px}
.favs figure{flex-direction:row;align-items:center;gap:8px}.favs figcaption{width:38px}
figcaption{font-size:11px;color:#8b98ae;font-family:ui-monospace,Menlo,monospace}
.lockup{display:flex;align-items:center;gap:10px;font-size:22px}
.w1{font-weight:750;letter-spacing:-.02em}.w1 b{font-weight:750}
.w2{font-family:ui-monospace,'SF Mono',Menlo,monospace;font-weight:600;letter-spacing:-.03em}.w2 i{font-style:normal;opacity:.35;margin:0 1px}
.w3{font-weight:700;letter-spacing:-.035em}.w3 b{font-weight:700}
.pal{display:flex;gap:10px;flex-wrap:wrap}.pal span{display:inline-flex;align-items:center;gap:6px;font-size:13px}.pal i{width:18px;height:18px;border-radius:5px;display:inline-block}
</style></head><body>
<header><h1>ScryptScan logo concepts</h1><p>Three family systems. Each row: hub mark at 16, 32, 64 and 256px; every chain at 64px; every chain at 16 and 32px (16px uses the pixel-hinted favicon drawing); wordmark lockups. Light and dark side by side.</p>
<div class="pal">${IDS.map((id) => `<span><i style="background:${CHAINS[id].color}"></i>${id} ${CHAINS[id].color}</span>`).join('')}</div></header>
${Object.entries(DIRS)
  .map(([dir, D], i) => `<div class="dir"><h2>${i + 1}. ${D.title}</h2><p>${D.idea}</p><div class="pair">${panel(dir, 'light')}${panel(dir, 'dark')}</div></div>`)
  .join('\n')}
</body></html>
`;
writeFileSync(join(here, 'index.html'), html);

// ---------- PNG renders for review (optional, needs sharp).
if (process.env.SHARP_FROM) {
  const require = createRequire(join(process.env.SHARP_FROM, 'package.json'));
  const sharp = require('sharp');
  const png = join(here, 'png');
  mkdirSync(png, { recursive: true });
  // Sheet: per direction, light and dark strips of hub + chains at 64, then hub at 256.
  const W = 1500;
  const rowH = 330;
  let parts = '';
  Object.keys(DIRS).forEach((dir, di) => {
    ['light', 'dark'].forEach((theme, ti) => {
      const T = THEMES[theme];
      const x0 = ti * (W / 2);
      const y0 = di * rowH;
      parts += `<rect x="${x0}" y="${y0}" width="${W / 2}" height="${rowH}" fill="${T.bg}"/>`;
      parts += `<text x="${x0 + 20}" y="${y0 + 30}" font-family="Helvetica" font-size="20" font-weight="700" fill="${T.text}">${di + 1}. ${DIRS[dir].title}</text>`;
      const put = (id, px, x, y) => {
        const inner = px <= 16 ? DIRS[dir].fav(id, themed(theme)) : DIRS[dir].mark(id, themed(theme));
        const vb = px <= 16 ? 16 : 64;
        parts += `<svg x="${x}" y="${y}" width="${px}" height="${px}" viewBox="0 0 ${vb} ${vb}">${inner}</svg>`;
      };
      put('hub', 200, x0 + 20, y0 + 50);
      IDS.forEach((id, k) => put(id, 64, x0 + 240 + (k % 4) * 120, y0 + 50 + Math.floor(k / 4) * 90));
      IDS.forEach((id, k) => {
        put(id, 16, x0 + 240 + k * 70, y0 + 250);
        put(id, 32, x0 + 262 + k * 70, y0 + 242);
      });
    });
  });
  const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${rowH * 3}">${parts}</svg>`;
  await sharp(Buffer.from(sheet)).png().toFile(join(png, 'sheet.png'));
  // Favicon truth test: rasterize each 16px favicon at 16x16, then blow up 10x with nearest neighbour.
  const favRow = [];
  for (const dir of Object.keys(DIRS))
    for (const theme of ['light', 'dark'])
      for (const id of IDS) {
        const T = THEMES[theme];
        const s = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="${T.bg}"/>${DIRS[dir].fav(id, themed(theme))}</svg>`;
        favRow.push(await sharp(Buffer.from(s)).png().toBuffer());
      }
  const cols = IDS.length * 2;
  const big = 160;
  const comp = favRow.map((b, i) => ({ input: b, left: (i % cols) * 18 + 2, top: Math.floor(i / cols) * 18 + 2 }));
  const raw = await sharp({ create: { width: cols * 18 + 2, height: 3 * 18 + 2, channels: 4, background: '#888888' } }).composite(comp).png().toBuffer();
  await sharp(raw).resize((cols * 18 + 2) * 6, (3 * 18 + 2) * 6, { kernel: 'nearest' }).png().toFile(join(png, 'favicons-16-zoom.png'));
  void big;
  console.log('rendered png/sheet.png and png/favicons-16-zoom.png');
}
console.log('wrote concepts');
