// Address rank share cards, 1200x630, rendered by the Worker at request time as PNG (for og:image, which
// most platforms only accept as a bitmap) and as SVG. Workers cannot run sharp or a canvas, so this is a
// small vector renderer: text comes from Inter outlines baked into glyphs.ts (brand/glyphs.mjs), shapes are
// flattened to polygons and filled with an anti-aliased nonzero scanline rasterizer, and the bitmap is
// encoded as PNG with the platform's CompressionStream. The look matches the static og cards that
// brand/render.mjs makes (navy field, grid, site glow, viewfinder lockup).
import { INTER_BOLD, INTER_MEDIUM, type GlyphFont } from './glyphs';
import { MARK, MARK_COLOR, INK } from './marks';
import type { SiteId } from './sites';

export const W = 1200;
export const H = 630;
const NAVY = '#0b1426';
const NAVY2 = '#10213f';
/** Wordmark accents tuned for the navy field (same values as brand/render.mjs). */
const ACCENT: Record<SiteId, string> = { hub: '#6f9be6', ltc: '#6f9be6', doge: '#dcba4c', bells: '#ef8466', pep: '#5cc479', dingo: '#3cc4d2', litvm: '#968df2' };

export interface CardInput {
  site: SiteId;
  word: string; // wordmark prefix ("Litecoin")
  domain: string;
  kicker: string; // "Litecoin rich list" or the address label
  title: string; // "Rank #1,234"
  sub: string; // "Top 0.01% of LTC addresses"
  chips: string[]; // balance, USD value
  foot: string; // shortened address
}

// ---------- scene ----------

type Rgb = [number, number, number];
type Item =
  | { k: 'text'; font: GlyphFont; str: string; x: number; y: number; size: number; color: string; tracking: number }
  | { k: 'fill'; d: string; tx: number; ty: number; s: number; color: string; opacity?: number }
  | { k: 'stroke'; d: string; tx: number; ty: number; s: number; width: number; color: string };

function measure(font: GlyphFont, str: string, size: number, tracking = 0): number {
  let w = 0;
  const cs = [...str];
  cs.forEach((ch, i) => {
    w += (font.glyphs[ch] ?? font.glyphs['?'])[0];
    if (i < cs.length - 1) w += font.kern[ch + cs[i + 1]] ?? 0;
  });
  return (w * size) / 1000 + tracking * Math.max(0, cs.length - 1);
}

/** Text that shrinks to fit maxW. */
function text(font: GlyphFont, str: string, x: number, y: number, size: number, color: string, o: { tracking?: number; anchor?: 'start' | 'end'; maxW?: number } = {}): { item: Item; w: number } {
  let sz = size;
  let tr = o.tracking ?? 0;
  let w = measure(font, str, sz, tr);
  if (o.maxW && w > o.maxW) {
    sz = (sz * o.maxW) / w;
    tr = (tr * o.maxW) / w;
    w = measure(font, str, sz, tr);
  }
  return { item: { k: 'text', font, str, x: o.anchor === 'end' ? x - w : x, y, size: sz, color, tracking: tr }, w };
}

const rr = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;

function scene(c: CardInput): Item[] {
  const items: Item[] = [];
  const X0 = 96;
  const MAXW = W - 2 * X0;
  // Lockup: 96px mark at (96, 88), wordmark 56px beside it (same geometry as brand/render.mjs).
  const ms = 1.5;
  const b = MARK.block;
  items.push({ k: 'stroke', d: MARK.brackets, tx: X0, ty: 88, s: ms, width: MARK.bracketWidth, color: INK.dark });
  items.push({ k: 'fill', d: rr(b.x, b.y, b.size, b.size, b.r), tx: X0, ty: 88, s: ms, color: c.site === 'hub' ? INK.dark : MARK_COLOR[c.site] });
  items.push({ k: 'stroke', d: MARK.glyphs[c.site], tx: X0, ty: 88, s: ms, width: MARK.glyphWidth, color: c.site === 'hub' ? NAVY : '#ffffff' });
  const wx = X0 + 96 + 24;
  const wy = 88 + 48 + 20;
  const word = text(INTER_BOLD, c.word, wx, wy, 56, '#ffffff', { tracking: -1.2 });
  items.push(word.item, text(INTER_BOLD, 'Scan', wx + word.w + 0.5, wy, 56, ACCENT[c.site], { tracking: -1.2 }).item);
  // Copy
  items.push(text(INTER_MEDIUM, c.kicker, X0, 252, 30, '#9fb0cc', { maxW: MAXW }).item);
  items.push(text(INTER_BOLD, c.title, X0, 352, 100, '#ffffff', { tracking: -3, maxW: MAXW }).item);
  items.push(text(INTER_MEDIUM, c.sub, X0, 414, 34, '#c7d6f2', { tracking: -0.2, maxW: MAXW }).item);
  // Chips
  let cx = X0;
  for (const label of c.chips) {
    const tw = measure(INTER_MEDIUM, label, 26);
    const w = Math.round(tw + 48);
    if (cx + w > W - X0) break;
    items.push({ k: 'fill', d: rr(cx, 462, w, 54, 27), tx: 0, ty: 0, s: 1, color: '#294068' });
    items.push({ k: 'fill', d: rr(cx + 1, 463, w - 2, 52, 26), tx: 0, ty: 0, s: 1, color: '#132443' });
    items.push(text(INTER_MEDIUM, label, cx + 24, 498, 26, '#e6edf9').item);
    cx += w + 14;
  }
  items.push(text(INTER_MEDIUM, c.foot, X0, 578, 26, '#7f93b5', { maxW: 560 }).item);
  items.push(text(INTER_MEDIUM, c.domain, W - X0, 578, 26, '#7f93b5', { anchor: 'end' }).item);
  return items;
}

// ---------- SVG ----------

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

function textPath(t: Extract<Item, { k: 'text' }>): string {
  const s = t.size / 1000;
  let pen = t.x;
  let out = '';
  const cs = [...t.str];
  cs.forEach((ch, i) => {
    const g = t.font.glyphs[ch] ?? t.font.glyphs['?'];
    if (g[1]) out += `<path transform="translate(${pen.toFixed(2)} ${t.y}) scale(${s.toFixed(5)})" d="${g[1]}"/>`;
    pen += g[0] * s + (i < cs.length - 1 ? (t.font.kern[ch + cs[i + 1]] ?? 0) * s + t.tracking : 0);
  });
  return `<g fill="${t.color}">${out}</g>`;
}

export function cardSvg(c: CardInput): string {
  const glow = c.site === 'hub' ? '#5b8ee0' : MARK_COLOR[c.site];
  const body = scene(c)
    .map((it) => {
      if (it.k === 'text') return textPath(it);
      const tf = it.tx || it.ty || it.s !== 1 ? ` transform="translate(${it.tx} ${it.ty}) scale(${it.s})"` : '';
      if (it.k === 'fill') return `<path${tf} fill="${it.color}" d="${it.d}"/>`;
      return `<path${tf} fill="none" stroke="${it.color}" stroke-width="${it.width}" stroke-linecap="round" stroke-linejoin="round" d="${it.d}"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${c.title}. ${c.sub}. ${c.domain}`)}">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${NAVY}"/><stop offset="1" stop-color="${NAVY2}"/></linearGradient>
<pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#ffffff" stroke-opacity=".04"/></pattern>
<radialGradient id="glow" cx=".86" cy=".16" r=".62"><stop offset="0" stop-color="${glow}" stop-opacity=".30"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient></defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/><rect width="${W}" height="${H}" fill="url(#grid)"/><rect width="${W}" height="${H}" fill="url(#glow)"/>
${body}
</svg>
`;
}

// ---------- geometry ----------

type Poly = number[]; // x0, y0, x1, y1, ...

/** Flatten SVG path data (M L H V Q A Z, absolute and relative) into polygons, with a transform. */
function flatten(d: string, tx: number, ty: number, s: number, open = false, tol = 0.15): Poly[] {
  const tok = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const polys: Poly[] = [];
  let cur: Poly = [];
  let i = 0;
  let cmd = '';
  let x = 0, y = 0, sx = 0, sy = 0;
  const num = () => Number(tok[i++]);
  const P = (px: number, py: number) => cur.push(tx + px * s, ty + py * s);
  const close = () => {
    if (cur.length >= (open ? 4 : 6)) polys.push(cur);
    cur = [];
  };
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++];
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case 'M': {
        close();
        x = ox + num();
        y = oy + num();
        sx = x;
        sy = y;
        P(x, y);
        cmd = rel ? 'l' : 'L';
        break;
      }
      case 'L':
        x = ox + num();
        y = oy + num();
        P(x, y);
        break;
      case 'H':
        x = ox + num();
        P(x, y);
        break;
      case 'V':
        y = oy + num();
        P(x, y);
        break;
      case 'Q': {
        const cx1 = ox + num(), cy1 = oy + num(), ex = ox + num(), ey = oy + num();
        const dd = Math.hypot(x - 2 * cx1 + ex, y - 2 * cy1 + ey) * s;
        const n = Math.max(1, Math.min(32, Math.ceil(Math.sqrt(dd / (8 * tol)))));
        for (let k = 1; k <= n; k++) {
          const t = k / n, u = 1 - t;
          P(u * u * x + 2 * u * t * cx1 + t * t * ex, u * u * y + 2 * u * t * cy1 + t * t * ey);
        }
        x = ex;
        y = ey;
        break;
      }
      case 'A': {
        let rx = Math.abs(num()), ry = Math.abs(num());
        const rot = (num() * Math.PI) / 180, large = num(), sweep = num();
        const ex = ox + num(), ey = oy + num();
        arc(x, y, rx, ry, rot, large, sweep, ex, ey, s, tol, P);
        x = ex;
        y = ey;
        break;
      }
      case 'Z':
        x = sx;
        y = sy;
        if (cur.length) cur.push(cur[0], cur[1]);
        close();
        P(x, y);
        break;
      default:
        i++; // unsupported command: skip a token rather than loop forever
    }
  }
  close();
  return polys;
}

/** SVG elliptical arc (endpoint form) to points, per the SVG implementation notes (F.6.5). */
function arc(x1: number, y1: number, rx: number, ry: number, phi: number, fa: number, fs: number, x2: number, y2: number, s: number, tol: number, P: (x: number, y: number) => void) {
  if (!rx || !ry) return P(x2, y2);
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const k = (fa === fs ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (k * rx * y1p) / ry, cyp = (-k * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI;
  if (fs && dt < 0) dt += 2 * Math.PI;
  const r = Math.max(rx, ry) * s;
  const step = r > tol ? 2 * Math.acos(Math.max(-1, 1 - tol / r)) : Math.PI / 2;
  const n = Math.max(2, Math.min(64, Math.ceil(Math.abs(dt) / step)));
  for (let j = 1; j <= n; j++) {
    const t = t1 + (dt * j) / n;
    P(cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos);
  }
}

const area = (p: Poly) => {
  let a = 0;
  for (let i = 0, n = p.length; i < n; i += 2) a += p[i] * p[(i + 3) % n] - p[(i + 2) % n] * p[i + 1];
  return a / 2;
};
/** Same orientation for every primitive of a stroke, so overlaps add up under the nonzero rule. */
const ccw = (p: Poly): Poly => {
  if (area(p) >= 0) return p;
  const q: Poly = [];
  for (let i = p.length - 2; i >= 0; i -= 2) q.push(p[i], p[i + 1]);
  return q;
};

/** Stroke open polylines with round caps and joins: a quad per segment and a disc per vertex. */
function stroke(lines: Poly[], width: number): Poly[] {
  const r = width / 2;
  const out: Poly[] = [];
  const disc = (x: number, y: number) => {
    const n = Math.max(12, Math.min(48, Math.ceil(r * 2)));
    const p: Poly = [];
    for (let k = 0; k < n; k++) p.push(x + r * Math.cos((2 * Math.PI * k) / n), y + r * Math.sin((2 * Math.PI * k) / n));
    return ccw(p);
  };
  for (const l of lines) {
    for (let i = 0; i + 3 < l.length; i += 2) {
      const [ax, ay, bx, by] = [l[i], l[i + 1], l[i + 2], l[i + 3]];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 1e-6) continue;
      const nx = (-(by - ay) / len) * r, ny = ((bx - ax) / len) * r;
      out.push(ccw([ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny]));
    }
    for (let i = 0; i + 1 < l.length; i += 2) out.push(disc(l[i], l[i + 1]));
  }
  return out;
}

/** Glyph outlines for a text item, in pixels. */
function textPolys(t: Extract<Item, { k: 'text' }>): Poly[] {
  const s = t.size / 1000;
  const out: Poly[] = [];
  let pen = t.x;
  const cs = [...t.str];
  cs.forEach((ch, i) => {
    const g = t.font.glyphs[ch] ?? t.font.glyphs['?'];
    if (g[1]) out.push(...flatten(g[1], pen, t.y, s));
    pen += g[0] * s + (i < cs.length - 1 ? (t.font.kern[ch + cs[i + 1]] ?? 0) * s + t.tracking : 0);
  });
  return out;
}

// ---------- raster ----------

const SUB = 5; // sub-scanlines per pixel row

const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** Fill polygons (nonzero) into the RGB buffer with anti-aliased coverage. */
function fill(img: Uint8Array, polys: Poly[], color: string, opacity = 1) {
  const [cr, cg, cb] = hex(color);
  type Edge = { y0: number; y1: number; x: number; dx: number; dir: number };
  const edges: Edge[] = [];
  let minX = W, maxX = 0, minY = H, maxY = 0;
  for (const p of polys) {
    for (let i = 0, n = p.length; i < n; i += 2) {
      const x0 = p[i], y0 = p[i + 1], x1 = p[(i + 2) % n], y1 = p[(i + 3) % n];
      minX = Math.min(minX, x0);
      maxX = Math.max(maxX, x0);
      minY = Math.min(minY, y0);
      maxY = Math.max(maxY, y0);
      if (y0 === y1) continue;
      const dir = y1 > y0 ? 1 : -1;
      const [ya, yb, xa, xb] = dir > 0 ? [y0, y1, x0, x1] : [y1, y0, x1, x0];
      edges.push({ y0: ya, y1: yb, x: xa, dx: (xb - xa) / (yb - ya), dir });
    }
  }
  if (!edges.length) return;
  const bx0 = Math.max(0, Math.floor(minX)), bx1 = Math.min(W - 1, Math.ceil(maxX));
  const by0 = Math.max(0, Math.floor(minY)), by1 = Math.min(H - 1, Math.ceil(maxY));
  if (bx1 < bx0 || by1 < by0) return;
  edges.sort((a, b) => a.y0 - b.y0);
  const cov = new Float32Array(bx1 - bx0 + 2);
  const xs: number[] = [];
  const ds: number[] = [];
  let next = 0;
  let active: Edge[] = [];
  const span = (a: number, b: number, w: number) => {
    a = Math.max(a, bx0);
    b = Math.min(b, bx1 + 1);
    if (b <= a) return;
    const ia = Math.floor(a), ib = Math.floor(b);
    if (ia === ib) {
      cov[ia - bx0] += (b - a) * w;
      return;
    }
    cov[ia - bx0] += (ia + 1 - a) * w;
    for (let k = ia + 1; k < ib; k++) cov[k - bx0] += w;
    if (ib <= bx1) cov[ib - bx0] += (b - ib) * w;
  };
  for (let py = by0; py <= by1; py++) {
    cov.fill(0);
    for (let s = 0; s < SUB; s++) {
      const sy = py + (s + 0.5) / SUB;
      while (next < edges.length && edges[next].y0 <= sy) active.push(edges[next++]);
      active = active.filter((e) => e.y1 > sy);
      xs.length = 0;
      ds.length = 0;
      for (const e of active) {
        if (e.y0 > sy) continue;
        const x = e.x + (sy - e.y0) * e.dx;
        // insertion sort: crossings per sub-scanline are few
        let k = xs.length;
        xs.push(x);
        ds.push(e.dir);
        while (k > 0 && xs[k - 1] > x) {
          xs[k] = xs[k - 1];
          ds[k] = ds[k - 1];
          k--;
        }
        xs[k] = x;
        ds[k] = e.dir;
      }
      let wind = 0;
      let start = 0;
      for (let k = 0; k < xs.length; k++) {
        const before = wind;
        wind += ds[k];
        if (before === 0 && wind !== 0) start = xs[k];
        else if (before !== 0 && wind === 0) span(start, xs[k], 1 / SUB);
      }
    }
    const row = py * W * 3;
    for (let x = bx0; x <= bx1; x++) {
      const a = Math.min(1, cov[x - bx0]) * opacity;
      if (a <= 0.002) continue;
      const o = row + x * 3;
      img[o] = img[o] + (cr - img[o]) * a;
      img[o + 1] = img[o + 1] + (cg - img[o + 1]) * a;
      img[o + 2] = img[o + 2] + (cb - img[o + 2]) * a;
    }
  }
}

function background(img: Uint8Array, site: SiteId) {
  const a = hex(NAVY), b = hex(NAVY2);
  const g = hex(site === 'hub' ? '#5b8ee0' : MARK_COLOR[site]);
  const cx = 0.86 * W, cy = 0.16 * H, rx = 0.62 * W, ry = 0.62 * H;
  for (let y = 0; y < H; y++) {
    const gy = (y + 0.5 - cy) / ry;
    for (let x = 0; x < W; x++) {
      // objectBoundingBox gradient from (0,0) to (1,1): t = (u + v) / 2 in unit coordinates
      const t = ((x + 0.5) / W + (y + 0.5) / H) / 2;
      let r = a[0] + (b[0] - a[0]) * t, gg = a[1] + (b[1] - a[1]) * t, bb = a[2] + (b[2] - a[2]) * t;
      if (x % 48 === 0 || y % 48 === 0) {
        r += (255 - r) * 0.02;
        gg += (255 - gg) * 0.02;
        bb += (255 - bb) * 0.02;
      }
      const gx = (x + 0.5 - cx) / rx;
      const d = Math.sqrt(gx * gx + gy * gy);
      if (d < 1) {
        const al = 0.3 * (1 - d);
        r += (g[0] - r) * al;
        gg += (g[1] - gg) * al;
        bb += (g[2] - bb) * al;
      }
      const o = (y * W + x) * 3;
      img[o] = r;
      img[o + 1] = gg;
      img[o + 2] = bb;
    }
  }
}

// ---------- PNG ----------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC[(c ^ p[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const t = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(t, 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32([t, data]));
  return out;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const w = cs.writable.getWriter();
  void w.write(data);
  void w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

export async function encodePng(img: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  // Sub filter on every row: the field is smooth gradients, which it turns into runs of near-zero bytes.
  const stride = w * 3;
  const raw = new Uint8Array((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1);
    const s = y * stride;
    raw[o] = 1;
    for (let i = 0; i < stride; i++) raw[o + 1 + i] = (img[s + i] - (i >= 3 ? img[s + i - 3] : 0)) & 0xff;
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bit RGB
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export async function cardPng(c: CardInput): Promise<Uint8Array> {
  const img = new Uint8Array(W * H * 3);
  background(img, c.site);
  for (const it of scene(c)) {
    if (it.k === 'text') fill(img, textPolys(it), it.color);
    else if (it.k === 'fill') fill(img, flatten(it.d, it.tx, it.ty, it.s), it.color, it.opacity ?? 1);
    else fill(img, stroke(flatten(it.d, it.tx, it.ty, it.s, true), it.width * it.s), it.color);
  }
  return encodePng(img, W, H);
}
