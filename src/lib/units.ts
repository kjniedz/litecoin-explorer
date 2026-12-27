// Exact base-unit math for chains whose amounts pass 2^53 (Dingocoin balances, PEP supply).
// A JS number keeps about 16 significant digits, so 406196423314224502 base units read as a number
// comes back as 406196423314224500. These helpers keep amounts as decimal strings end to end.

/** "4061964233.14224502" (or a number) to base units as a string: "406196423314224502". */
export function coinsToUnits(s: string | number): string {
  const str = typeof s === 'number' ? s.toFixed(8) : s.trim();
  const m = str.match(/^(-?)(\d*)(?:\.(\d*))?$/);
  if (!m) return '0';
  const v = BigInt(m[2] || '0') * 100_000_000n + BigInt((m[3] ?? '').padEnd(8, '0').slice(0, 8) || '0');
  return (m[1] ? -v : v).toString();
}

/** Base units (string from CAST(x AS TEXT), bigint or a safe number) to coins with 8 decimals: "4061964233.14224502". */
export function unitsToCoins(u: string | number | bigint | null | undefined): string {
  let v: bigint;
  try {
    v = typeof u === 'bigint' ? u : typeof u === 'number' ? BigInt(Math.round(u)) : BigInt(String(u ?? '0').trim().split('.')[0] || '0');
  } catch {
    return '0.00000000';
  }
  const neg = v < 0n;
  if (neg) v = -v;
  const whole = v / 100_000_000n;
  const frac = (v % 100_000_000n).toString().padStart(8, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

/** Base units as an exact decimal string, whatever form they arrived in. */
export function unitsStr(u: string | number | bigint | null | undefined): string {
  if (u === null || u === undefined) return '0';
  if (typeof u === 'bigint') return u.toString();
  if (typeof u === 'number') return Number.isFinite(u) ? BigInt(Math.round(u)).toString() : '0';
  return /^-?\d+$/.test(u.trim()) ? u.trim() : '0';
}
