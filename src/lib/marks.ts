// Viewfinder logo system: four scan brackets (the family) frame a solid block carrying the chain glyph.
// Single source for the header Logo (src/views/layout.tsx) and the generated brand assets
// (brand/render.mjs imports this file directly, so keep it free of runtime imports).
//
// Two drawings:
//   MARK  64 unit grid, every edge on a whole unit (crisp at 64 device px, the 32px header on 2x screens).
//   FAV   32 unit grid hinted for browser tabs: whole-pixel edges at 32px, two-pixel steps so 16px stays clean.
import type { SiteId } from './sites';

/** Block color per site: one mid-tone that holds up on light and dark. The hub block is ink. */
export const MARK_COLOR: Record<SiteId, string> = {
  hub: '#0e1a2e',
  ltc: '#3b6fd0',
  doge: '#c9920a',
  bells: '#de4c35',
  pep: '#2a9a52',
  dingo: '#119fae',
  litvm: '#6f61ec',
};

export const INK = { light: '#0e1a2e', dark: '#eaf0fa' };

/** Glyph letter per site, for alt text and docs. */
export const GLYPH_LETTER: Record<SiteId, string> = { hub: 'S', ltc: 'L', doge: 'D', bells: 'B', pep: 'P', dingo: 'd', litvm: 'V' };

// ---------- 64 grid mark ----------
export const MARK = {
  bracketWidth: 6,
  // Centerline 5 puts the stroke on 2..8; arms run to 21 plus a round cap.
  brackets: 'M5 21V13a8 8 0 0 1 8-8h8M43 5h8a8 8 0 0 1 8 8v8M59 43v8a8 8 0 0 1-8 8h-8M21 59h-8a8 8 0 0 1-8-8v-8',
  block: { x: 16, y: 16, size: 32, r: 8 },
  glyphWidth: 4.5,
  // Glyph centerlines run from 23 to 41 (edges 20.75 to 43.25), centered in the block; each glyph is
  // nudged sideways to its optical center (stems sit a touch left, bowls carry the weight right).
  glyphs: {
    hub: 'M38.5 23.5h-8.75a4.25 4.25 0 0 0 0 8.5h4.5a4.25 4.25 0 0 1 0 8.5H25.5',
    ltc: 'M27.5 23v18H38',
    doge: 'M26 23v18h3.5a9 9 0 0 0 0-18z',
    bells: 'M27.5 32h6a4.5 4.5 0 0 1 0 9h-6V23h5a4.5 4.5 0 0 1 0 9',
    pep: 'M27.5 41V23h5a5 5 0 0 1 0 10h-5',
    dingo: 'M38 23v18M38 35a6 6 0 1 1-12 0a6 6 0 1 1 12 0',
    litvm: 'M25.5 23 32 41l6.5-18',
  } as Record<SiteId, string>,
};

// ---------- 32 grid favicon ----------
// Two-unit strokes on odd centerlines: every straight edge lands on a whole pixel at 32px and at 16px.
export const FAV = {
  bracketWidth: 2,
  brackets: 'M1 11V6a5 5 0 0 1 5-5h5M21 1h5a5 5 0 0 1 5 5v5M31 21v5a5 5 0 0 1-5 5h-5M11 31H6a5 5 0 0 1-5-5v-5',
  block: { x: 6, y: 6, size: 20, r: 5 },
  glyphWidth: 2,
  // Cap height 10 (centerlines 11 to 21, edges 10 to 22), every glyph spans x 12 to 20. Bowls of S and B
  // split 4 over 6 so the middle bar sits on an odd centerline and stays sharp at 16px.
  glyphs: {
    hub: 'M19 11h-4a2 2 0 0 0 0 4h1a3 3 0 0 1 0 6h-4',
    ltc: 'M13 10v11h7',
    doge: 'M13 11v10h1.5a5 5 0 0 0 0-10z',
    bells: 'M13 15h3a3 3 0 0 1 0 6h-3V11h2a2 2 0 0 1 0 4',
    pep: 'M13 22V11h3a3 3 0 0 1 0 6h-3',
    dingo: 'M19 10v12M19 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
    litvm: 'M13 10v4l3 7 3-7v-4',
  } as Record<SiteId, string>,
};

export interface MarkColors {
  ink: string; // brackets (and the hub block)
  paper: string; // hub glyph
}

/** The 64 grid mark as SVG markup (no outer <svg>). Colors are literal so the output renders anywhere. */
export function markBody(id: SiteId, c: MarkColors = { ink: INK.light, paper: '#ffffff' }): string {
  const hub = id === 'hub';
  const b = MARK.block;
  return (
    `<path fill="none" stroke="${c.ink}" stroke-width="${MARK.bracketWidth}" stroke-linecap="round" d="${MARK.brackets}"/>` +
    `<rect x="${b.x}" y="${b.y}" width="${b.size}" height="${b.size}" rx="${b.r}" fill="${hub ? c.ink : MARK_COLOR[id]}"/>` +
    `<path fill="none" stroke="${hub ? c.paper : '#ffffff'}" stroke-width="${MARK.glyphWidth}" stroke-linecap="round" stroke-linejoin="round" d="${MARK.glyphs[id]}"/>`
  );
}

const SCHEME = (ink: string, paper: string) =>
  `<style>.k{stroke:${INK.light}}.f{fill:${INK.light}}.p{stroke:#fff}@media (prefers-color-scheme:dark){.k{stroke:${ink}}.f{fill:${ink}}.p{stroke:${paper}}}</style>`;

/** Standalone 64 grid mark that follows the OS color scheme (logo.svg, docs). */
export function markSvg(id: SiteId): string {
  const hub = id === 'hub';
  const b = MARK.block;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">${SCHEME(INK.dark, '#0b1426')}<path class="k" fill="none" stroke="${INK.light}" stroke-width="${MARK.bracketWidth}" stroke-linecap="round" d="${MARK.brackets}"/><rect${hub ? ' class="f"' : ''} x="${b.x}" y="${b.y}" width="${b.size}" height="${b.size}" rx="${b.r}" fill="${hub ? INK.light : MARK_COLOR[id]}"/><path${hub ? ' class="p"' : ''} fill="none" stroke="#fff" stroke-width="${MARK.glyphWidth}" stroke-linecap="round" stroke-linejoin="round" d="${MARK.glyphs[id]}"/></svg>\n`;
}

/** The 32 grid favicon as SVG markup (no outer <svg>). */
export function favBody(id: SiteId, c: MarkColors = { ink: INK.light, paper: '#ffffff' }, cls = false): string {
  const hub = id === 'hub';
  const b = FAV.block;
  return (
    `<path${cls ? ' class="k"' : ''} fill="none" stroke="${c.ink}" stroke-width="${FAV.bracketWidth}" d="${FAV.brackets}"/>` +
    `<rect${cls && hub ? ' class="f"' : ''} x="${b.x}" y="${b.y}" width="${b.size}" height="${b.size}" rx="${b.r}" fill="${hub ? c.ink : MARK_COLOR[id]}"/>` +
    `<path${cls && hub ? ' class="p"' : ''} fill="none" stroke="${hub ? c.paper : '#ffffff'}" stroke-width="${FAV.glyphWidth}" stroke-linecap="butt" stroke-linejoin="miter" stroke-miterlimit="2" d="${FAV.glyphs[id]}"/>`
  );
}

/** Standalone favicon that follows the browser color scheme. */
export function favSvg(id: SiteId): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">${SCHEME(INK.dark, '#0b1426')}${favBody(id, undefined, true)}</svg>\n`;
}
