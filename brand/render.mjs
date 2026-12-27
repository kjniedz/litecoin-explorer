// Renders every brand asset in public/ from the viewfinder marks in src/lib/marks.ts:
//   logo.svg, favicon.svg + favicon-{site}.svg, apple-touch-icon(-{site}).png, icon(-{site})-192/512.png,
//   icon-maskable-512.png, site(-{site}).webmanifest and the og(-{site}).png share cards (sources kept in brand/).
// Run: SHARP_FROM=$HOME/kyers-website node brand/render.mjs
// Needs sharp; set SHARP_FROM to any folder with sharp in node_modules (it is not a project dependency).
// Card text is converted to outlines from the bundled Inter (brand/fonts, SIL OFL) so cards render the
// same everywhere.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadFont } from './ttf.mjs';
import { INK, MARK_COLOR, favSvg, markBody, markSvg } from '../src/lib/marks.ts';

const require = createRequire(join(process.env.SHARP_FROM ?? process.cwd(), 'package.json'));
const sharp = require('sharp');
const here = new URL('.', import.meta.url).pathname;
const pub = new URL('../public/', import.meta.url).pathname;
const bold = loadFont(join(here, 'fonts/Inter-Bold.ttf'));
const medium = loadFont(join(here, 'fonts/Inter-Medium.ttf'));

const NAVY = '#0b1426';
const DARK = { ink: INK.dark, paper: NAVY };

const SITES = {
  hub: { word: 'Scrypt', name: 'ScryptScan', domain: 'scryptscan.com', accent: '#6f9be6', description: 'Explorers, rich lists and address labels for Litecoin and the merge-mined Scrypt chains.' },
  ltc: { word: 'Litecoin', name: 'LitecoinScan', domain: 'litecoinscan.com', accent: '#6f9be6', description: 'Litecoin block explorer, rich list, whale alerts and address labels.' },
  doge: { word: 'Dogecoin', name: 'DogecoinScan', domain: 'dogecoinscan.com', accent: '#dcba4c', description: 'Dogecoin block explorer, rich list, whale alerts and address labels.' },
  bells: { word: 'Bellscoin', name: 'BellscoinScan', domain: 'bellscoinscan.com', accent: '#ef8466', description: 'Bellscoin block explorer, addresses, inscriptions and merge-mining data.' },
  pep: { word: 'Pepecoin', name: 'PepecoinScan', domain: 'pepecoinscan.com', accent: '#5cc479', description: 'Pepecoin block explorer, addresses and merge-mining data.' },
  dingo: { word: 'Dingocoin', name: 'DingocoinScan', domain: 'dingocoinscan.com', accent: '#3cc4d2', description: 'Dingocoin block explorer, addresses and merge-mining data.' },
  litvm: { word: 'LitVM', name: 'LitVMScan', domain: 'litvmscan.com', accent: '#968df2', description: 'Explorer for LitVM, the zero-knowledge layer 2 for Litecoin.' },
};
const IDS = Object.keys(SITES);
const suffix = (id) => (id === 'hub' ? '' : `-${id}`);

const toPng = (svg, file, w, h = w) => sharp(Buffer.from(svg), { density: 300 }).resize(w, h).png({ compressionLevel: 9 }).toFile(join(pub, file));

// ---------- Marks and favicons ----------
writeFileSync(join(pub, 'logo.svg'), markSvg('hub'));
for (const id of IDS) writeFileSync(join(pub, `favicon${suffix(id)}.svg`), favSvg(id));

// App icons: full-bleed navy tile, mark inside the maskable safe zone (inner 80%) so one drawing serves
// iOS, Android "any" and "maskable".
const tile = (id, inset) => {
  const s = (64 - 2 * inset) / 64;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${NAVY}"/><g transform="translate(${inset} ${inset}) scale(${s})">${markBody(id, DARK)}</g></svg>`;
};
for (const id of IDS) {
  const sfx = suffix(id);
  await toPng(tile(id, 11), `apple-touch-icon${sfx}.png`, 180);
  await toPng(tile(id, 13), `icon${sfx}-192.png`, 192);
  await toPng(tile(id, 13), `icon${sfx}-512.png`, 512);
  const s = SITES[id];
  const icons = [
    { src: `/icon${sfx}-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: `/icon${sfx}-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: id === 'hub' ? '/icon-maskable-512.png' : `/icon${sfx}-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ];
  const manifest = { name: s.name, short_name: s.name, description: s.description, start_url: '/', display: 'standalone', background_color: NAVY, theme_color: NAVY, icons };
  writeFileSync(join(pub, `site${sfx}.webmanifest`), JSON.stringify(manifest, null, 2) + '\n');
}
// Kept for existing installs and the hub manifest.
await toPng(tile('hub', 13), 'icon-maskable-512.png', 512);

// ---------- Share cards, 1200x630 ----------
const X0 = 96;
const MAXW = 1200 - 2 * X0;
/** Outlined text; shrinks to fit maxW. Returns { svg, w }. */
function text(font, str, x, y, size, fill, { tracking = 0, anchor = 'start', maxW = Infinity } = {}) {
  let sz = size;
  let tr = tracking;
  let w = font.measure(str, sz, tr);
  if (w > maxW) {
    sz = (sz * maxW) / w;
    tr = (tr * maxW) / w;
    w = font.measure(str, sz, tr);
  }
  const left = anchor === 'end' ? x - w : x;
  return { svg: `<path fill="${fill}" d="${font.path(str, left, y, sz, tr)}"/>`, w };
}

function card(id, { title, sub, chips }) {
  const s = SITES[id];
  const accent = s.accent;
  // Lockup: 96px mark, wordmark 56px with its cap height centered on the mark.
  const markY = 88;
  const word = text(bold, s.word, 0, 0, 56, '#fff', { tracking: -1.2 });
  const wx = X0 + 96 + 24;
  const wy = markY + 48 + 20; // cap height of Inter is about 0.73em: 41px, baseline = center + 20
  const wordmark = text(bold, s.word, wx, wy, 56, '#fff', { tracking: -1.2 }).svg + text(bold, 'Scan', wx + word.w + 0.5, wy, 56, accent, { tracking: -1.2 }).svg;
  // Chips: measured text, 22px padding, 14px gaps. Chain chips on the hub carry their block color.
  let cx = X0;
  const chipEls = chips
    .map((c) => {
      const label = typeof c === 'string' ? c : c.label;
      const dot = typeof c === 'string' ? null : c.color;
      const tw = medium.measure(label, 24);
      const pad = 22;
      const dotW = dot ? 22 : 0;
      const w = Math.round(tw + 2 * pad + dotW);
      const g = `<g transform="translate(${cx} 466)"><rect x=".5" y=".5" width="${w - 1}" height="51" rx="25.5" fill="#132443" stroke="#294068"/>${dot ? `<rect x="${pad}" y="18" width="16" height="16" rx="4.5" fill="${dot}"/>` : ''}${text(medium, label, pad + dotW, 34.5, 24, '#c7d6f2').svg}</g>`;
      cx += w + 14;
      return g;
    })
    .join('');
  if (cx - 14 > 1200 - X0) throw new Error(`chips overflow on ${id}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${NAVY}"/><stop offset="1" stop-color="#10213f"/></linearGradient>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#ffffff" stroke-opacity=".04"/></pattern>
    <radialGradient id="glow" cx=".86" cy=".16" r=".62"><stop offset="0" stop-color="${id === 'hub' ? '#5b8ee0' : MARK_COLOR[id]}" stop-opacity=".30"/><stop offset="1" stop-color="${id === 'hub' ? '#5b8ee0' : MARK_COLOR[id]}" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#grid)"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <g transform="translate(${X0} ${markY}) scale(1.5)">${markBody(id, DARK)}</g>
  ${wordmark}
  ${text(bold, title, X0, 300, 68, '#ffffff', { tracking: -2, maxW: MAXW }).svg}
  ${text(medium, sub, X0, 364, 31, '#9fb0cc', { tracking: -0.2, maxW: MAXW }).svg}
  ${chipEls}
  ${text(medium, s.domain, 1200 - X0, 574, 26, '#7f93b5', { anchor: 'end' }).svg}
</svg>
`;
}

const chain = (id, label) => ({ label, color: MARK_COLOR[id] });
const CARDS = {
  hub: { title: 'The Scrypt chain explorers', sub: 'Litecoin, Dogecoin and the merge-mined chains in one family.', chips: [chain('ltc', 'LTC'), chain('doge', 'DOGE'), chain('bells', 'BELLS'), chain('pep', 'PEP'), chain('dingo', 'DINGO'), 'Free API'] },
  ltc: { title: 'Litecoin explorer and rich list', sub: 'Top LTC addresses, owner labels, whale alerts, MWEB and mining.', chips: ['LTC', 'Rich list', 'Whales', 'MWEB'] },
  doge: { title: 'Dogecoin explorer and rich list', sub: 'Top DOGE addresses, owner labels, whale alerts and blocks.', chips: ['DOGE', 'Rich list', 'Whales', 'Labels'] },
  bells: { title: 'Bellscoin explorer', sub: 'BELLS blocks, transactions, addresses and inscriptions.', chips: ['BELLS', 'Blocks', 'Addresses', 'Inscriptions'] },
  pep: { title: 'Pepecoin explorer', sub: 'PEP blocks, transactions and addresses.', chips: ['PEP', 'Blocks', 'Addresses', 'Free API'] },
  dingo: { title: 'Dingocoin explorer', sub: 'DINGO blocks, transactions and addresses.', chips: ['DINGO', 'Blocks', 'Addresses', 'Free API'] },
  litvm: { title: 'LitVM explorer', sub: 'The zero-knowledge layer 2 for Litecoin. Mainnet coming soon.', chips: ['zkLTC', 'Blocks', 'Bridge', 'Contracts'] },
};
for (const [id, c] of Object.entries(CARDS)) {
  const svg = card(id, c);
  const name = `og${suffix(id)}`;
  writeFileSync(join(here, `${name}.svg`), svg);
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(join(pub, `${name}.png`));
}
console.log('rendered');
