// Daily network history in D1 (stats_daily, pool_daily). Two writers:
//   syncDaily     pulls SoChain's public daily chart series (complete UTC days only) every 6 hours:
//                 the first run backfills about two years in twelve calls, later runs re-read the
//                 last few days so late corrections land.
//   snapshotToday writes today's row from our own network stats every hour, so the newest point
//                 is never more than an hour old. The next sync replaces it once the day is complete.
import type { Env, NetStats } from './types';
import { C } from './coin';
import { kvGet, kvSet } from './kv';
import { day, LITOSHI } from './format';
import { tfetch } from './health';

const SO = 'https://sochain.com/api/v3/charts';
const SERIES = ['tx_count', 'fees_total', 'fees_median', 'block_size', 'block_interval', 'difficulty', 'hashrate', 'supply', 'price_usd', 'active_addresses', 'new_addresses'] as const;
type Col = (typeof SERIES)[number];
const BACKFILL_DAYS = 800;
const EVERY = 6 * 3600;
const now = () => Math.floor(Date.now() / 1000);

export interface DailyRow {
  day: string;
  tx_count: number | null;
  fees_total: number | null;
  fees_median: number | null;
  block_size: number | null;
  block_interval: number | null;
  difficulty: number | null;
  hashrate: number | null;
  supply: number | null;
  price_usd: number | null;
  active_addresses: number | null;
  new_addresses: number | null;
  height: number | null;
  source: string;
  updated_at: number;
}

async function series<T>(env: Env, name: string, from: number, to: number): Promise<{ t: number; v: T }[]> {
  const headers: Record<string, string> = { 'user-agent': 'scryptscan/1.0', accept: 'application/json', ...(env.SOCHAIN_KEY ? { 'API-KEY': env.SOCHAIN_KEY } : {}) };
  const url = `${SO}/${C.sochain}/${name}/day?from=${from}&to=${to}`;
  let res = await tfetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (res.status === 429) {
    await new Promise((r) => setTimeout(r, 1500));
    res = await tfetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  }
  if (!res.ok) throw new Error(`sochain chart ${name} ${res.status}`);
  const j = (await res.json()) as { status: string; data: { points?: { t: number; v: T }[] } };
  if (j.status !== 'success') throw new Error(`sochain chart ${name}: ${JSON.stringify(j.data).slice(0, 120)}`);
  return j.data.points ?? [];
}

const UPSERT_COLS = [...SERIES, 'height'] as const;

function upsert(db: D1Database) {
  const cols = ['day', ...UPSERT_COLS, 'source', 'updated_at'];
  return db.prepare(
    `INSERT INTO stats_daily (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
     ON CONFLICT(day) DO UPDATE SET ${UPSERT_COLS.map((c) => `${c} = COALESCE(excluded.${c}, stats_daily.${c})`).join(', ')},
       source = CASE WHEN excluded.source = 'snapshot' AND stats_daily.source = 'sochain' THEN stats_daily.source ELSE excluded.source END,
       updated_at = excluded.updated_at`,
  );
}

/** Pull the daily series into stats_daily and pool_daily. Bounded: at most every 6 hours unless forced. */
export async function syncDaily(env: Env, force = false): Promise<{ skipped?: true; days?: number; pools?: number; failed?: string[] }> {
  const db = env.DB;
  const mark = await kvGet<number>(db, 'daily:sync').catch(() => null);
  if (!force && mark && now() - mark.v < EVERY) return { skipped: true };
  const last = await db.prepare(`SELECT MAX(day) AS d FROM stats_daily WHERE source = 'sochain'`).first<{ d: string | null }>();
  const to = now();
  const from = last?.d ? Date.parse(last.d + 'T00:00:00Z') / 1000 - 3 * 86400 : to - BACKFILL_DAYS * 86400;
  const rows = new Map<string, Partial<Record<Col, number>>>();
  const failed: string[] = [];
  for (const s of SERIES) {
    try {
      for (const p of await series<string | number>(env, s, from, to)) {
        const v = Number(p.v);
        if (!Number.isFinite(v)) continue;
        const d = day(p.t);
        const r = rows.get(d) ?? {};
        r[s] = v;
        rows.set(d, r);
      }
    } catch (e) {
      failed.push(s);
      console.warn('daily series', s, String(e).slice(0, 160));
    }
  }
  const t = now();
  const today = day(t);
  const up = upsert(db);
  const stmts: D1PreparedStatement[] = [];
  for (const [d, r] of rows) {
    if (d >= today) continue; // only complete days come from the series
    stmts.push(up.bind(d, ...SERIES.map((c) => r[c] ?? null), null, 'sochain', t));
  }
  let pools = 0;
  try {
    const pts = await series<Record<string, number>>(env, 'pool_share', from, to);
    const put = db.prepare('INSERT INTO pool_daily (day, pool, blocks) VALUES (?, ?, ?) ON CONFLICT(day, pool) DO UPDATE SET blocks = excluded.blocks');
    for (const p of pts) {
      const d = day(p.t);
      if (d >= today || !p.v || typeof p.v !== 'object') continue;
      for (const [pool, n] of Object.entries(p.v)) {
        if (!Number.isFinite(n)) continue;
        stmts.push(put.bind(d, pool.slice(0, 60), Math.round(n)));
        pools++;
      }
    }
  } catch (e) {
    failed.push('pool_share');
    console.warn('daily pool_share', String(e).slice(0, 160));
  }
  for (let i = 0; i < stmts.length; i += 400) await db.batch(stmts.slice(i, i + 400));
  // A total failure retries on the next hourly run instead of waiting six hours.
  if (failed.length < SERIES.length + 1) await kvSet(db, 'daily:sync', t);
  return { days: rows.size, pools, failed: failed.length ? failed : undefined };
}

/** Today's row from our own stats (price, supply, hashrate, difficulty, height). */
export async function snapshotToday(env: Env, s: NetStats | null): Promise<void> {
  if (!s || !s.height) return;
  const t = now();
  const row: Partial<Record<Col | 'height', number | null>> = {
    price_usd: s.price_usd || null,
    supply: s.supply ? s.supply / LITOSHI : null,
    hashrate: s.hashrate || null,
    difficulty: s.difficulty || null,
    height: s.height,
  };
  await upsert(env.DB)
    .bind(day(t), ...UPSERT_COLS.map((c) => row[c] ?? null), 'snapshot', t)
    .run();
}

export async function dailyRows(db: D1Database, days: number | null): Promise<DailyRow[]> {
  const q = days ? db.prepare('SELECT * FROM stats_daily WHERE day >= ? ORDER BY day').bind(day(now() - days * 86400)) : db.prepare('SELECT * FROM stats_daily ORDER BY day');
  return (await q.all<DailyRow>().catch(() => ({ results: [] as DailyRow[] }))).results;
}

export interface PoolTotal {
  pool: string;
  blocks: number;
}

/** Blocks per pool over the last `days` complete days, largest first, plus the window used. */
export async function poolTotals(db: D1Database, days: number): Promise<{ rows: PoolTotal[]; from: string | null; to: string | null; total: number }> {
  const since = day(now() - days * 86400);
  const [r, span] = await Promise.all([
    db.prepare('SELECT pool, SUM(blocks) AS blocks FROM pool_daily WHERE day >= ? GROUP BY pool ORDER BY blocks DESC').bind(since).all<PoolTotal>(),
    db.prepare('SELECT MIN(day) AS f, MAX(day) AS t FROM pool_daily WHERE day >= ?').bind(since).first<{ f: string | null; t: string | null }>(),
  ]).catch(() => [{ results: [] as PoolTotal[] }, null] as const);
  const rows = r.results;
  return { rows, from: span?.f ?? null, to: span?.t ?? null, total: rows.reduce((s, x) => s + x.blocks, 0) };
}

/** Daily block counts for one pool (for its share chart). */
export async function poolDays(db: D1Database, days: number): Promise<{ day: string; pool: string; blocks: number }[]> {
  return (
    await db
      .prepare('SELECT day, pool, blocks FROM pool_daily WHERE day >= ? ORDER BY day')
      .bind(day(now() - days * 86400))
      .all<{ day: string; pool: string; blocks: number }>()
      .catch(() => ({ results: [] as { day: string; pool: string; blocks: number }[] }))
  ).results;
}
