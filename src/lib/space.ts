// litecoinspace.org mining, mempool and statistics API (the mempool.space backend). Litecoin only.
// Heavy series (some are 500KB+ and take seconds upstream) go through `computed`, which caches the
// small downsampled result we actually render instead of re-parsing the raw payload every view.
import { cachedFetch, type Ctx } from './chain';
import { coinStore } from './ctx';

const BASE = 'https://litecoinspace.org/api';

const j = <T>(path: string, ttl: number, ctx?: Ctx, timeout = 10_000) => cachedFetch(BASE + path, { ttl, ctx, timeout }).then((t) => JSON.parse(t) as T);

let DB: D1Database | null = null;
const spaceDb = () => coinStore.getStore()?.db ?? DB;
/** Charts are stored in D1 (kv `chart:*`) so a slow or down upstream still serves the last good copy. */
export function setSpaceDb(db: D1Database | undefined) {
  DB = db ?? null;
}

/**
 * Cache a computed (small) value: edge cache for a few minutes, D1 for the long term.
 * Fresh D1 copy: serve it. Stale copy: serve it and refresh in the background. No copy: compute now.
 */
export async function computed<T>(key: string, ttl: number, ctx: Ctx | undefined, fn: () => Promise<T>): Promise<T> {
  const cache = caches.default;
  const req = new Request('https://computed.internal/' + encodeURIComponent(key));
  const hit = await cache.match(req);
  if (hit) return hit.json() as Promise<T>;
  const edge = (v: T) => cache.put(req, new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${Math.min(ttl, 300)}` } }));
  const sdb = spaceDb();
  const row = sdb ? await sdb.prepare('SELECT v, updated_at FROM kv WHERE k = ?').bind('chart:' + key).first<{ v: string; updated_at: number }>().catch(() => null) : null;
  const refresh = async () => {
    const v = await fn();
    if (sdb) await sdb.prepare('INSERT INTO kv (k, v, updated_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at').bind('chart:' + key, JSON.stringify(v), Math.floor(Date.now() / 1000)).run();
    await edge(v);
    return v;
  };
  if (row) {
    const v = JSON.parse(row.v) as T;
    const age = Date.now() / 1000 - row.updated_at;
    if (age > ttl && ctx) ctx.waitUntil(refresh().catch((e) => console.error('chart refresh', key, String(e))));
    const put = edge(v);
    if (ctx) ctx.waitUntil(put);
    return v;
  }
  return refresh();
}

export const MINING_RANGES = ['24h', '3d', '1w', '1m', '3m', '6m', '1y', '2y', '3y', 'all'] as const;
export const HASH_RANGES = ['1m', '3m', '6m', '1y', '2y', '3y', 'all'] as const;
export const STAT_RANGES = ['2h', '24h', '1w', '1m', '3m', '6m', '1y', '2y', '3y'] as const;
export const RANGE_NAMES: Record<string, string> = {
  '2h': '2H', '24h': '24H', '3d': '3D', '1w': '1W', '1m': '1M', '3m': '3M', '6m': '6M', '1y': '1Y', '2y': '2Y', '3y': '3Y', all: 'All',
};
export function pickRange<T extends readonly string[]>(v: string | undefined, allowed: T, dflt: T[number]): T[number] {
  return v && (allowed as readonly string[]).includes(v) ? (v as T[number]) : dflt;
}

// ---------- types ----------

export interface DiffAdj {
  progressPercent: number;
  difficultyChange: number;
  estimatedRetargetDate: number; // ms
  remainingBlocks: number;
  remainingTime: number; // ms
  previousRetarget: number;
  previousTime: number; // s
  nextRetargetHeight: number;
  timeAvg: number; // ms per block
  expectedBlocks: number;
}
export interface MempoolBlock {
  blockSize: number;
  blockVSize: number;
  nTx: number;
  totalFees: number;
  medianFee: number;
  feeRange: number[];
}
export interface MempoolInfo {
  count: number;
  vsize: number;
  total_fee: number;
  fee_histogram: [number, number][];
}
export interface PoolRow {
  poolId: number;
  name: string;
  link: string;
  blockCount: number;
  rank: number;
  emptyBlocks: number;
  slug: string;
  avgMatchRate: number | null;
  avgFeeDelta: string | null;
}
export interface PoolsStats {
  pools: PoolRow[];
  blockCount: number;
  lastEstimatedHashrate: number;
  lastEstimatedHashrate3d?: number;
  lastEstimatedHashrate1w?: number;
}
export interface PoolDetail {
  pool: { id: number; name: string; link: string; addresses: string[]; regexes: string[]; slug: string };
  blockCount: { all: number; '24h': number; '1w': number };
  blockShare: { all: number; '24h': number; '1w': number };
  estimatedHashrate: number;
  reportedHashrate: number | null;
  avgBlockHealth: number | null;
  totalReward: string;
}
export interface RewardStats {
  startBlock: number;
  endBlock: number;
  totalReward: string;
  totalFee: string;
  totalTx: string;
}
/** [time s, height, difficulty, ratio] */
export type Adjustment = [number, number, number, number];
export interface Replacement {
  tx: { txid: string; fee: number; vsize: number; value: number; rate: number; rbf: boolean; fullRbf?: boolean; mined?: boolean; time?: number };
  time: number;
  fullRbf: boolean;
  mined?: boolean;
  interval?: number;
  replaces: Replacement[];
}
export interface Cpfp {
  ancestors?: { txid: string; fee: number; weight: number }[];
  descendants?: { txid: string; fee: number; weight: number }[];
  bestDescendant?: { txid: string; fee: number; weight: number } | null;
  effectiveFeePerVsize?: number;
}
export interface BlockTxSummary {
  txid: string;
  fee: number;
  vsize: number;
  value: number;
  rate: number;
}
export interface AuditSummary {
  missingTxs?: string[];
  addedTxs?: string[];
  freshTxs?: string[];
  sigopTxs?: string[];
  fullrbfTxs?: string[];
  matchRate?: number;
  expectedFees?: number;
  expectedWeight?: number;
}

/** A time series ready to chart: unix seconds + one or more value arrays. */
export interface Series {
  x: number[];
  ys: Record<string, (number | null)[]>;
}

/** Reduce to at most n points by averaging buckets (keeps the shape, keeps the payload small). */
export function downsample(s: Series, n = 360): Series {
  const len = s.x.length;
  if (len <= n) return s;
  const step = len / n;
  const out: Series = { x: [], ys: {} };
  for (const k of Object.keys(s.ys)) out.ys[k] = [];
  for (let b = 0; b < n; b++) {
    const a = Math.floor(b * step), z = Math.max(a + 1, Math.floor((b + 1) * step));
    out.x.push(s.x[Math.floor((a + z - 1) / 2)]);
    for (const k of Object.keys(s.ys)) {
      let sum = 0, c = 0;
      for (let i = a; i < z; i++) {
        const v = s.ys[k][i];
        if (v !== null && v !== undefined && Number.isFinite(v)) (sum += v), c++;
      }
      out.ys[k].push(c ? sum / c : null);
    }
  }
  return out;
}

// mempool backend fee buckets: vsizes[i] holds vbytes paying [LOG_FEES[i], LOG_FEES[i+1]) per vB
export const LOG_FEES = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 40, 50, 60, 70, 80, 90, 100, 125, 150, 175, 200, 250, 300, 350, 400, 500, 600, 700, 800, 900, 1000, 1200, 1400, 1600, 1800, 2000];
/** Coarser bands we chart, lower edges in lit/vB. */
export const FEE_BANDS = [0, 1, 2, 3, 5, 10, 20, 50, 100];
export const bandName = (i: number) => (i === FEE_BANDS.length - 1 ? `${FEE_BANDS[i]}+` : `${FEE_BANDS[i]}-${FEE_BANDS[i + 1]}`);

// ---------- endpoints ----------

export const space = {
  diffAdj: (ctx?: Ctx) => j<DiffAdj>('/v1/difficulty-adjustment', 60, ctx),
  mempoolBlocks: (ctx?: Ctx) => j<MempoolBlock[]>('/v1/fees/mempool-blocks', 15, ctx),
  mempoolInfo: (ctx?: Ctx) => j<MempoolInfo>('/mempool', 15, ctx),
  rewardStats: (n: number, ctx?: Ctx) => j<RewardStats>(`/v1/mining/reward-stats/${n}`, 120, ctx),
  pools: (range: string, ctx?: Ctx) => j<PoolsStats>(`/v1/mining/pools/${range}`, range === '24h' || range === '3d' ? 300 : 1800, ctx, 25_000),
  pool: (slug: string, ctx?: Ctx) => j<PoolDetail>(`/v1/mining/pool/${encodeURIComponent(slug)}`, 300, ctx),
  poolBlocks: (slug: string, before: number | null, ctx?: Ctx) =>
    j<import('./chain').Block[]>(`/v1/mining/pool/${encodeURIComponent(slug)}/blocks${before ? '/' + before : ''}`, before ? 3600 : 120, ctx),
  adjustments: (range: string, ctx?: Ctx) => j<Adjustment[]>(`/v1/mining/difficulty-adjustments/${range}`, 1800, ctx),
  replacements: (ctx?: Ctx) => j<Replacement[]>('/v1/replacements', 30, ctx),
  rbf: (txid: string, ctx?: Ctx) => j<{ replacements: Replacement | null; replaces: string[] | null }>(`/v1/tx/${txid}/rbf`, 30, ctx),
  cpfp: (txid: string, ctx?: Ctx) => j<Cpfp>(`/v1/cpfp/${txid}`, 30, ctx),
  firstSeen: (txid: string, ctx?: Ctx) => j<number[]>(`/v1/transaction-times?txId[]=${txid}`, 60, ctx).then((a) => a[0] || null),
  blockSummary: (hash: string, ctx?: Ctx) => j<BlockTxSummary[]>(`/v1/block/${hash}/summary`, 86400, ctx),
  audit: (hash: string, ctx?: Ctx) => j<AuditSummary>(`/v1/block/${hash}/audit-summary`, 86400, ctx),

  /** Network hashrate (daily) and difficulty steps. */
  hashrate: (range: string, ctx?: Ctx) =>
    computed(`hr:${range}`, 1800, ctx, async () => {
      const d = await j<{ hashrates: { timestamp: number; avgHashrate: number }[]; difficulty: { time: number; height: number; difficulty: number; adjustment: number }[]; currentHashrate: number; currentDifficulty: number }>(
        `/v1/mining/hashrate/${range}`, 1800, ctx, 25_000,
      );
      const hr = downsample({ x: d.hashrates.map((h) => h.timestamp), ys: { hashrate: d.hashrates.map((h) => h.avgHashrate) } });
      const diffs = d.difficulty.filter((x) => x.time >= (hr.x[0] ?? 0) - 86400 * 30);
      return { hr, diff: diffs.map((x) => [x.time, x.difficulty] as [number, number]), currentHashrate: d.currentHashrate, currentDifficulty: d.currentDifficulty };
    }),

  /** Pool share over time: top pools by latest share, the rest folded into Other. */
  dominance: (range: string, ctx?: Ctx) =>
    computed(`dom:${range}`, 1800, ctx, async () => {
      const rows = await j<{ timestamp: number; share: number; poolName: string }[]>(`/v1/mining/hashrate/pools/${range}`, 1800, ctx, 25_000);
      const xs = [...new Set(rows.map((r) => r.timestamp))].sort((a, b) => a - b);
      const total = new Map<string, number>();
      for (const r of rows) total.set(r.poolName, (total.get(r.poolName) ?? 0) + r.share);
      const top = [...total.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7).map((e) => e[0]);
      const idx = new Map(xs.map((x, i) => [x, i]));
      const ys: Record<string, number[]> = {};
      for (const n of [...top, 'Other']) ys[n] = xs.map(() => 0);
      for (const r of rows) {
        const k = top.includes(r.poolName) ? r.poolName : 'Other';
        ys[k][idx.get(r.timestamp)!] += r.share * 100;
      }
      return downsample({ x: xs, ys });
    }),

  /** Per-block series from the mining graphs endpoints. */
  blockSeries: (kind: 'fees' | 'rewards' | 'fee-rates' | 'sizes' | 'health', range: string, ctx?: Ctx) =>
    computed(`bs:${kind}:${range}`, range === '24h' || range === '3d' ? 600 : 3600, ctx, async (): Promise<Series> => {
      if (kind === 'fees') {
        const d = await j<{ timestamp: number; avgFees: number }[]>(`/v1/mining/blocks/fees/${range}`, 600, ctx, 25_000);
        return downsample({ x: d.map((r) => r.timestamp), ys: { fees: d.map((r) => r.avgFees) } });
      }
      if (kind === 'rewards') {
        const d = await j<{ timestamp: number; avgRewards: number }[]>(`/v1/mining/blocks/rewards/${range}`, 600, ctx, 25_000);
        return downsample({ x: d.map((r) => r.timestamp), ys: { rewards: d.map((r) => r.avgRewards) } });
      }
      if (kind === 'fee-rates') {
        const d = await j<Record<string, number>[]>(`/v1/mining/blocks/fee-rates/${range}`, 600, ctx, 25_000);
        const ps = ['10', '25', '50', '75', '90'];
        const ys: Record<string, number[]> = {};
        for (const p of ps) ys[`p${p}`] = d.map((r) => r[`avgFee_${p}`]);
        return downsample({ x: d.map((r) => r.timestamp), ys });
      }
      if (kind === 'sizes') {
        const d = await j<{ sizes: { timestamp: number; avgSize: number }[]; weights: { timestamp: number; avgWeight: number }[] }>(`/v1/mining/blocks/sizes-weights/${range}`, 600, ctx, 25_000);
        return downsample({ x: d.sizes.map((r) => r.timestamp), ys: { size: d.sizes.map((r) => r.avgSize), vsize: d.weights.map((r) => r.avgWeight / 4) } });
      }
      const d = await j<[number, number, number][]>(`/v1/mining/blocks/predictions/${range}`, 600, ctx, 25_000);
      return downsample({ x: d.map((r) => r[0]), ys: { health: d.map((r) => r[2]) } });
    }),

  /** Mempool statistics: vsize by fee band (stacked) and incoming vbytes per second. */
  stats: (range: string, ctx?: Ctx) =>
    computed(`st:${range}`, range === '2h' ? 60 : range === '24h' ? 300 : 1800, ctx, async () => {
      const d = await j<{ added: number; vbytes_per_second: number; vsizes: number[]; count?: number }[]>(`/v1/statistics/${range}`, 60, ctx, 25_000);
      d.sort((a, b) => a.added - b.added);
      const bands: Record<string, number[]> = {};
      FEE_BANDS.forEach((_, i) => (bands[bandName(i)] = []));
      for (const r of d) {
        const acc = FEE_BANDS.map(() => 0);
        r.vsizes.forEach((v, i) => {
          const lo = LOG_FEES[i] ?? 2000;
          let b = 0;
          for (let k = FEE_BANDS.length - 1; k >= 0; k--) if (lo >= FEE_BANDS[k]) { b = k; break; }
          acc[b] += v || 0;
        });
        FEE_BANDS.forEach((_, i) => bands[bandName(i)].push(acc[i]));
      }
      const x = d.map((r) => r.added);
      return {
        vsize: downsample({ x, ys: bands }, 240),
        rate: downsample({ x, ys: { rate: d.map((r) => r.vbytes_per_second) } }),
        count: downsample({ x, ys: { count: d.map((r) => r.count ?? null) } }),
      };
    }),
};

/** Estimated wait for a fee rate, from the projected blocks. */
export function etaFor(rate: number, blocks: MempoolBlock[], blockSeconds: number): { blocks: number; seconds: number } | null {
  if (!blocks.length) return null;
  for (let i = 0; i < blocks.length; i++) {
    const min = blocks[i].feeRange[0] ?? 0;
    if (rate >= min) return { blocks: i + 1, seconds: (i + 1) * blockSeconds };
  }
  return { blocks: blocks.length + 1, seconds: (blocks.length + 1) * blockSeconds };
}

/** A pool's weekly hashrate and share (percent). */
export const poolHistory = (slug: string, ctx?: Ctx) =>
  computed(`ph:${slug}`, 3600, ctx, async () => {
    const d = await j<{ timestamp: number; avgHashrate: number; share: number }[]>(`/v1/mining/pool/${encodeURIComponent(slug)}/hashrate`, 3600, ctx, 25_000);
    return downsample({ x: d.map((r) => r.timestamp), ys: { hashrate: d.map((r) => r.avgHashrate), share: d.map((r) => r.share * 100) } });
  });

/**
 * Refresh up to `budget` missing or stale charts. Runs from the cron so pages read a stored copy
 * instead of waiting on a cold upstream query.
 */
export async function warmCharts(budget = 3): Promise<{ warmed: string[]; failed: string[] }> {
  const jobs: { key: string; run: (ctx: Ctx) => Promise<unknown> }[] = [
    ...['1y', '3m', '1m', '6m', '2y', '3y', 'all'].map((r) => ({ key: `hr:${r}`, run: (ctx: Ctx) => space.hashrate(r, ctx) })),
    ...['24h', '2h', '1w', '1m', '3m', '6m', '1y', '2y', '3y'].map((r) => ({ key: `st:${r}`, run: (ctx: Ctx) => space.stats(r, ctx) })),
    ...(['fees', 'fee-rates', 'sizes', 'health', 'rewards'] as const).flatMap((k) =>
      ['1m', '24h', '3d', '1w', '3m', '6m', '1y', '2y', '3y', 'all'].map((r) => ({ key: `bs:${k}:${r}`, run: (ctx: Ctx) => space.blockSeries(k, r, ctx) })),
    ),
    ...['1y', '1m', '3m', '6m', '2y', '3y', 'all'].map((r) => ({ key: `dom:${r}`, run: (ctx: Ctx) => space.dominance(r, ctx) })),
  ];
  const sdb = spaceDb();
  if (!sdb) return { warmed: [], failed: [] };
  const rows = await sdb.prepare("SELECT k, updated_at FROM kv WHERE k LIKE 'chart:%'").all<{ k: string; updated_at: number }>();
  const age = new Map(rows.results.map((r) => [r.k.slice(6), Date.now() / 1000 - r.updated_at]));
  const warmed: string[] = [], failed: string[] = [];
  // missing first, then the stalest; anything under an hour old is left alone
  const todo = jobs
    .map((j) => ({ ...j, age: age.get(j.key) ?? Infinity }))
    .filter((j) => j.age > 3600)
    .sort((a, b) => (a.age === Infinity) === (b.age === Infinity) ? 0 : a.age === Infinity ? -1 : 1)
    .slice(0, budget);
  for (const j of todo) {
    const pending: Promise<unknown>[] = [];
    try {
      await j.run({ waitUntil: (p) => void pending.push(p) });
      await Promise.all(pending);
      warmed.push(j.key);
    } catch (e) {
      failed.push(j.key);
    }
  }
  return { warmed, failed };
}
