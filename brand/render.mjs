// Renders the PNG brand assets in public/ from SVG. Run: node brand/render.mjs
// Needs sharp; set SHARP_FROM to any folder with sharp in node_modules (it is not a project dependency).
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(join(process.env.SHARP_FROM ?? process.cwd(), 'package.json'));
const sharp = require('sharp');
const pub = new URL('../public/', import.meta.url).pathname;
const logo = readFileSync(join(pub, 'logo.svg'), 'utf8');
const mark = logo.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

const png = (svg, file, w, h) => sharp(Buffer.from(svg), { density: 300 }).resize(w, h).png({ compressionLevel: 9 }).toFile(join(pub, file));

// App icons
await png(logo, 'apple-touch-icon.png', 180, 180);
await png(logo, 'icon-192.png', 192, 192);
await png(logo, 'icon-512.png', 512, 512);
// Maskable: mark inset on a full-bleed background so launchers can crop it to any shape.
await png(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0d1b34"/><g transform="translate(9.6 9.6) scale(.7)">${mark}</g></svg>`,
  'icon-maskable-512.png',
  512,
  512,
);

// Share cards, 1200x630
const FONT = `'Helvetica Neue', Helvetica, Arial, sans-serif`;
function card({ title, sub, chips, accent }) {
  const chipEls = chips
    .map((c, i) => {
      const x = 96 + chips.slice(0, i).reduce((s, t) => s + t.length * 15 + 56, 0);
      return `<g transform="translate(${x} 470)"><rect width="${c.length * 15 + 40}" height="52" rx="26" fill="#16274a" stroke="#2a3f66"/><text x="20" y="34" font-family="${FONT}" font-size="24" font-weight="600" fill="#c7d6f2">${c}</text></g>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b1426"/><stop offset="1" stop-color="#10213f"/></linearGradient>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#ffffff" stroke-opacity=".04"/></pattern>
    <radialGradient id="glow" cx=".85" cy=".2" r=".6"><stop offset="0" stop-color="${accent}" stop-opacity=".28"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#grid)"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <g transform="translate(96 92) scale(1.5)">${mark}</g>
  <text x="212" y="152" font-family="${FONT}" font-size="54" font-weight="700" fill="#ffffff" letter-spacing="-1">Scrypt<tspan fill="#e2b93b">Scan</tspan></text>
  <text x="96" y="292" font-family="${FONT}" font-size="68" font-weight="700" fill="#ffffff" letter-spacing="-1.5">${title}</text>
  <text x="96" y="358" font-family="${FONT}" font-size="32" fill="#9fb0cc">${sub}</text>
  ${chipEls}
  <text x="1104" y="572" text-anchor="end" font-family="${FONT}" font-size="26" font-weight="600" fill="#7f93b5">scryptscan.com</text>
</svg>`;
}

const cards = {
  'og.png': { title: 'The Scrypt chain explorer', sub: 'Litecoin and Dogecoin rich lists, address labels and blocks.', chips: ['Litecoin', 'Dogecoin', 'Free API', 'MCP server'], accent: '#5b8ee0' },
  'og-ltc.png': { title: 'Litecoin rich list and explorer', sub: 'Top 10,000 LTC addresses, owner labels, MWEB and mining.', chips: ['LTC', 'Rich list', 'MWEB', 'Mining'], accent: '#5b8ee0' },
  'og-doge.png': { title: 'Dogecoin rich list and explorer', sub: 'Top 10,000 DOGE addresses, owner labels and blocks.', chips: ['DOGE', 'Rich list', 'Labels', 'Blocks'], accent: '#e2b93b' },
};
for (const [file, c] of Object.entries(cards)) {
  const svg = card(c);
  writeFileSync(new URL(`./${file.replace('.png', '.svg')}`, import.meta.url), svg);
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(join(pub, file));
}
console.log('rendered');
