// Small rolling histories kept in the kv table, for 24h change pills and 7 day sparklines.
import type { NetStats } from './types';
import { kvGet, kvSet } from './kv';

/** One hourly sample of the network stats. */
export interface StatPoint {
  t: number; // unix seconds
  p: number; // price, USD
  h: number; // hashrate, H/s
  x: number; // transactions in the last 24h
  m: number; // mempool tx count
}

const KEY = 'stats:hist';
const STEP = 3300; // a little under an hour, so a 5 minute cron never skips an hour
const KEEP = 8 * 86400;

/** Append the latest stats at most once an hour (one extra kv write per hour per chain). */
export async function recordStats(db: D1Database, s: NetStats): Promise<void> {
  const prev = (await kvGet<StatPoint[]>(db, KEY))?.v ?? [];
  const last = prev[prev.length - 1];
  if (last && s.updated_at - last.t < STEP) return;
  const pt: StatPoint = { t: s.updated_at, p: s.price_usd || 0, h: s.hashrate || 0, x: s.tx_24h || 0, m: s.mempool_count || 0 };
  const keep = prev.filter((q) => q.t >= s.updated_at - KEEP);
  keep.push(pt);
  await kvSet(db, KEY, keep);
}

export async function statsHistory(db: D1Database): Promise<StatPoint[]> {
  return (await kvGet<StatPoint[]>(db, KEY).catch(() => null))?.v ?? [];
}

/** Values of one field over the last `days`, oldest first (zeros dropped: they mean "unknown"). */
export function seriesOf(pts: StatPoint[], f: keyof Omit<StatPoint, 't'>, days = 7, now = Date.now() / 1000): number[] {
  return pts.filter((q) => q.t >= now - days * 86400 && q[f] > 0).map((q) => q[f]);
}

/** Percent change of `cur` against the sample closest to 24h ago, or null without one (3h tolerance). */
export function change24h(pts: StatPoint[], f: keyof Omit<StatPoint, 't'>, cur: number, now = Date.now() / 1000): number | null {
  if (!cur) return null;
  const target = now - 86400;
  let best: StatPoint | null = null;
  for (const q of pts) if (q[f] > 0 && (!best || Math.abs(q.t - target) < Math.abs(best.t - target))) best = q;
  if (!best || Math.abs(best.t - target) > 3 * 3600) return null;
  return ((cur - best[f]) / best[f]) * 100;
}
