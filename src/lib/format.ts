export const LITOSHI = 100_000_000;

export function ltc(lit: number, digits = 8): string {
  const v = lit / LITOSHI;
  return v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** Whole LTC with a muted fractional part handled by the view. */
export function ltcParts(lit: number): [string, string] {
  const neg = lit < 0;
  const abs = Math.abs(lit);
  const whole = Math.floor(abs / LITOSHI);
  // Above 2^53 base units (huge Dogecoin balances) the last digits are not exact: drop them.
  const exact = abs >= 2 ** 53 ? Math.max(0, 7 - Math.ceil(Math.log10(abs / 2 ** 53))) : 8;
  const frac = String(abs % LITOSHI).padStart(8, '0').slice(0, exact).replace(/0+$/, '');
  return [(neg ? '-' : '') + whole.toLocaleString('en-US'), frac ? '.' + frac : ''];
}

export function compactLtc(lit: number): string {
  const v = lit / LITOSHI;
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  if (a >= 1) return v.toFixed(2);
  return v.toFixed(4);
}

export function usd(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: a < 1 ? 2 : 0 });
}

export function num(n: number): string {
  return n.toLocaleString('en-US');
}

export function pct(n: number, digits = 2): string {
  return n.toFixed(digits) + '%';
}

export function ago(ts: number | null | undefined, now = Date.now() / 1000): string {
  if (!ts) return 'unknown';
  const s = Math.max(0, Math.floor(now - ts));
  if (s < 60) return s + 's ago';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  const d = Math.floor(s / 86400);
  if (d < 60) return d + 'd ago';
  if (d < 730) return Math.floor(d / 30) + 'mo ago';
  return (d / 365).toFixed(1) + 'y ago';
}

export function date(ts: number | null | undefined): string {
  if (!ts) return 'unknown';
  return new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export function day(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

export function shortHash(h: string, n = 8): string {
  return h.length <= n * 2 + 1 ? h : h.slice(0, n) + '…' + h.slice(-n);
}

export function hashrate(h: number): string {
  const units = ['H/s', 'kH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s', 'EH/s'];
  let i = 0;
  while (h >= 1000 && i < units.length - 1) {
    h /= 1000;
    i++;
  }
  return h.toFixed(2) + ' ' + units[i];
}

export function bytes(n: number): string {
  if (n >= 1e6) return (n / 1e6).toFixed(2) + ' MB';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + ' kB';
  return n + ' B';
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}
