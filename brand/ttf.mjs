// Minimal TrueType reader for the share cards: turns text into SVG outline paths so the cards render the
// same on any machine, with or without the font installed. Handles cmap format 4, simple and composite
// glyf outlines, hmtx advances and GPOS pair kerning (formats 1 and 2, through extension lookups).
import { readFileSync } from 'node:fs';

export function loadFont(file) {
  const buf = readFileSync(file);
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = (o) => v.getUint16(o);
  const i16 = (o) => v.getInt16(o);
  const u32 = (o) => v.getUint32(o);
  const tables = {};
  for (let i = 0, n = u16(4); i < n; i++) {
    const r = 12 + i * 16;
    tables[String.fromCharCode(buf[r], buf[r + 1], buf[r + 2], buf[r + 3])] = u32(r + 8);
  }
  const head = tables.head;
  const unitsPerEm = u16(head + 18);
  const longLoca = i16(head + 50) === 1;
  const numGlyphs = u16(tables.maxp + 4);
  const numHMetrics = u16(tables.hhea + 34);
  const advance = (g) => u16(tables.hmtx + 4 * Math.min(g, numHMetrics - 1));
  const loca = (g) => (longLoca ? u32(tables.loca + g * 4) : u16(tables.loca + g * 2) * 2);

  // cmap: Windows Unicode BMP, format 4
  const cmap = new Map();
  {
    const c = tables.cmap;
    for (let i = 0, n = u16(c + 2); i < n; i++) {
      const pid = u16(c + 4 + i * 8);
      const eid = u16(c + 6 + i * 8);
      const off = c + u32(c + 8 + i * 8);
      if (pid !== 3 || eid !== 1 || u16(off) !== 4) continue;
      const segX2 = u16(off + 6);
      const ends = off + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = u16(ends + s * 2);
        const start = u16(starts + s * 2);
        const delta = i16(deltas + s * 2);
        const ro = u16(ranges + s * 2);
        for (let ch = start; ch <= end && ch !== 0xffff; ch++) {
          let g;
          if (ro === 0) g = (ch + delta) & 0xffff;
          else {
            const p = ranges + s * 2 + ro + (ch - start) * 2;
            g = u16(p);
            if (g) g = (g + delta) & 0xffff;
          }
          cmap.set(ch, g);
        }
      }
    }
  }

  // glyf outlines as lists of contours of {x, y, on}
  function contours(g, depth = 0) {
    const start = loca(g);
    if (loca(g + 1) === start || depth > 8) return [];
    const o = tables.glyf + start;
    const nc = i16(o);
    if (nc >= 0) {
      const endPts = [];
      for (let i = 0; i < nc; i++) endPts.push(u16(o + 10 + i * 2));
      const n = nc ? endPts[nc - 1] + 1 : 0;
      let p = o + 10 + nc * 2;
      p += 2 + u16(p);
      const flags = [];
      while (flags.length < n) {
        const f = buf[p++];
        flags.push(f);
        if (f & 8) for (let r = buf[p++]; r > 0; r--) flags.push(f);
      }
      const xs = [];
      const ys = [];
      let x = 0;
      for (const f of flags) {
        if (f & 2) {
          const d = buf[p++];
          x += f & 16 ? d : -d;
        } else if (!(f & 16)) {
          x += i16(p);
          p += 2;
        }
        xs.push(x);
      }
      let y = 0;
      for (const f of flags) {
        if (f & 4) {
          const d = buf[p++];
          y += f & 32 ? d : -d;
        } else if (!(f & 32)) {
          y += i16(p);
          p += 2;
        }
        ys.push(y);
      }
      const out = [];
      let s = 0;
      for (const e of endPts) {
        const c = [];
        for (let i = s; i <= e; i++) c.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 });
        out.push(c);
        s = e + 1;
      }
      return out;
    }
    // composite
    const out = [];
    let p = o + 10;
    for (;;) {
      const f = u16(p);
      const gi = u16(p + 2);
      p += 4;
      let dx;
      let dy;
      if (f & 1) {
        dx = i16(p);
        dy = i16(p + 2);
        p += 4;
      } else {
        dx = v.getInt8(p);
        dy = v.getInt8(p + 1);
        p += 2;
      }
      let a = 1, b = 0, c = 0, d = 1;
      const f2 = (q) => i16(q) / 16384;
      if (f & 8) {
        a = d = f2(p);
        p += 2;
      } else if (f & 0x40) {
        a = f2(p);
        d = f2(p + 2);
        p += 4;
      } else if (f & 0x80) {
        a = f2(p);
        b = f2(p + 2);
        c = f2(p + 4);
        d = f2(p + 6);
        p += 8;
      }
      if (!(f & 2)) dx = dy = 0; // point matching is not used by Latin glyphs
      for (const ct of contours(gi, depth + 1)) out.push(ct.map((q) => ({ x: a * q.x + c * q.y + dx, y: b * q.x + d * q.y + dy, on: q.on })));
      if (!(f & 0x20)) break;
    }
    return out;
  }

  // GPOS pair kerning (feature 'kern'), x advance of the first glyph only.
  const pairs = [];
  if (tables.GPOS) {
    const G = tables.GPOS;
    const featureList = G + u16(G + 6);
    const lookupList = G + u16(G + 8);
    const lookups = new Set();
    for (let i = 0, n = u16(featureList); i < n; i++) {
      const r = featureList + 2 + i * 6;
      if (String.fromCharCode(buf[r], buf[r + 1], buf[r + 2], buf[r + 3]) !== 'kern') continue;
      const ft = featureList + u16(r + 4);
      for (let k = 0, m = u16(ft + 2); k < m; k++) lookups.add(u16(ft + 4 + k * 2));
    }
    const coverage = (o) => {
      const m = new Map();
      if (u16(o) === 1) for (let i = 0, n = u16(o + 2); i < n; i++) m.set(u16(o + 4 + i * 2), i);
      else
        for (let i = 0, n = u16(o + 2); i < n; i++) {
          const r = o + 4 + i * 6;
          for (let g = u16(r), k = u16(r + 4); g <= u16(r + 2); g++, k++) m.set(g, k);
        }
      return m;
    };
    const classDef = (o) => {
      const m = new Map();
      if (u16(o) === 1) for (let i = 0, s = u16(o + 2), n = u16(o + 4); i < n; i++) m.set(s + i, u16(o + 6 + i * 2));
      else
        for (let i = 0, n = u16(o + 2); i < n; i++) {
          const r = o + 4 + i * 6;
          for (let g = u16(r); g <= u16(r + 2); g++) m.set(g, u16(r + 4));
        }
      return (g) => m.get(g) ?? 0;
    };
    const vSize = (f) => 2 * [...f.toString(2)].filter((b) => b === '1').length;
    const xAdvAt = (f) => (f & 4 ? 2 * ((f & 1) + ((f >> 1) & 1)) : -1);
    for (const li of [...lookups].sort((x, y) => x - y)) {
      const L = lookupList + u16(lookupList + 2 + li * 2);
      let type = u16(L);
      for (let s = 0, n = u16(L + 4); s < n; s++) {
        let st = L + u16(L + 6 + s * 2);
        if (type === 9) {
          if (u16(st + 2) !== 2) continue;
          st = st + u32(st + 4);
        } else if (type !== 2) continue;
        const fmt = u16(st);
        const cov = coverage(st + u16(st + 2));
        const vf1 = u16(st + 4);
        const vf2 = u16(st + 6);
        const xa = xAdvAt(vf1);
        if (xa < 0) continue;
        const s1 = vSize(vf1);
        const s2 = vSize(vf2);
        if (fmt === 1) {
          const map = new Map();
          for (const [g, idx] of cov) {
            const ps = st + u16(st + 10 + idx * 2);
            for (let k = 0, m = u16(ps); k < m; k++) {
              const r = ps + 2 + k * (2 + s1 + s2);
              map.set(g * 65536 + u16(r), i16(r + 2 + xa));
            }
          }
          pairs.push((a, b) => map.get(a * 65536 + b));
        } else if (fmt === 2) {
          const c1 = classDef(st + u16(st + 8));
          const c2 = classDef(st + u16(st + 10));
          const n2 = u16(st + 14);
          const rec = s1 + s2;
          pairs.push((a, b) => (cov.has(a) ? i16(st + 16 + (c1(a) * n2 + c2(b)) * rec + xa) : undefined));
        }
      }
    }
  }
  const kern = (a, b) => {
    for (const f of pairs) {
      const k = f(a, b);
      if (k !== undefined) return k;
    }
    return 0;
  };

  const glyphOf = (ch) => cmap.get(ch.codePointAt(0)) ?? 0;

  /** Advance width of `text` in px at `size` with extra `tracking` px between letters. */
  function measure(text, size, tracking = 0) {
    const gs = [...text].map(glyphOf);
    let w = 0;
    gs.forEach((g, i) => {
      w += advance(g) + (i < gs.length - 1 ? kern(g, gs[i + 1]) : 0);
    });
    return (w * size) / unitsPerEm + tracking * Math.max(0, gs.length - 1);
  }

  /** SVG path data for `text` with its baseline starting at (x, y). */
  function path(text, x, y, size, tracking = 0) {
    const s = size / unitsPerEm;
    const gs = [...text].map(glyphOf);
    const r = (n) => Math.round(n * 100) / 100;
    let d = '';
    let pen = x;
    gs.forEach((g, i) => {
      for (const c of contours(g)) {
        if (!c.length) continue;
        const P = (q) => [r(pen + q.x * s), r(y - q.y * s)];
        // start on an on-curve point (or the midpoint of two off-curve points)
        let k = c.findIndex((q) => q.on);
        let pts;
        if (k < 0) {
          const m = { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2, on: true };
          pts = [m, ...c.slice(1), c[0]];
        } else pts = [...c.slice(k), ...c.slice(0, k)];
        d += `M${P(pts[0]).join(' ')}`;
        for (let j = 1; j <= pts.length; j++) {
          const q = pts[j % pts.length];
          if (q.on) {
            d += `L${P(q).join(' ')}`;
            continue;
          }
          const nx = pts[(j + 1) % pts.length];
          const end = nx.on ? nx : { x: (q.x + nx.x) / 2, y: (q.y + nx.y) / 2 };
          d += `Q${P(q).join(' ')} ${P(end).join(' ')}`;
          if (nx.on) j++;
        }
        d += 'Z';
      }
      pen += advance(g) * s + (i < gs.length - 1 ? kern(g, gs[i + 1]) * s + tracking : 0);
    });
    return d;
  }

  return { unitsPerEm, numGlyphs, measure, path };
}
