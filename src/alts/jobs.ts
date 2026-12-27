// Write side of src/alts: crawlers and refresh jobs that fill DB_ALTS. Every crawler holds a lease on
// its crawl_cursor row and moves the cursor in the same D1 batch (one transaction) as the rows it
// writes; each write statement is guarded by "the cursor now points at my new height under my token",
// so a retried or overlapping run can never count a block twice.
import { adapter, ALT_CHAINS, type AltChain, type CBlock, type CTx } from './chains';
import { mapLimit, OutOfBudget, RateLimited, UpstreamError, type Run } from './http';
import { CHAINS } from '../esplora/config';

const now = () => Math.floor(Date.now() / 1000);
export const dayOf = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Kind = 'forward' | 'backfill';

// ---------- cursor lease ----------

interface Lease {
  token: string;
  height: number;
}

async function lease(db: D1Database, chain: AltChain, kind: Kind, seconds: number): Promise<Lease | 'busy' | 'backoff'> {
  const t = now();
  await db.prepare('INSERT OR IGNORE INTO crawl_cursor (chain, kind, height, updated_at) VALUES (?, ?, -1, ?)').bind(chain, kind, t).run();
  const token = crypto.randomUUID();
  const row = await db
    .prepare('UPDATE crawl_cursor SET token = ?, lease_until = ? WHERE chain = ? AND kind = ? AND (lease_until IS NULL OR lease_until < ?) AND (retry_at IS NULL OR retry_at <= ?) RETURNING height')
    .bind(token, t + seconds, chain, kind, t, t)
    .first<{ height: number }>();
  if (row) return { token, height: row.height };
  const cur = await db.prepare('SELECT retry_at FROM crawl_cursor WHERE chain = ? AND kind = ?').bind(chain, kind).first<{ retry_at: number | null }>();
  return cur?.retry_at && cur.retry_at > t ? 'backoff' : 'busy';
}

/** First run: place the cursor (last processed height) under our lease. */
async function initCursor(db: D1Database, chain: AltChain, kind: Kind, l: Lease, height: number): Promise<void> {
  const r = await db.prepare('UPDATE crawl_cursor SET height = ?, updated_at = ?, started_at = ? WHERE chain = ? AND kind = ? AND token = ? AND height = -1').bind(height, now(), now(), chain, kind, l.token).run();
  if (!r.meta.changes) throw new Error(`lost the ${chain} ${kind} lease`);
  l.height = height;
}

async function release(db: D1Database, chain: AltChain, kind: Kind, l: Lease, tip: number | null, retryAfter = 0): Promise<void> {
  await db
    .prepare('UPDATE crawl_cursor SET lease_until = NULL, token = NULL, tip = COALESCE(?, tip), retry_at = ? WHERE chain = ? AND kind = ? AND token = ?')
    .bind(tip, retryAfter > 0 ? now() + retryAfter : null, chain, kind, l.token)
    .run()
    .catch((e) => console.error('alts release', chain, kind, errText(e)));
}

/** Guard for data statements: ?2 chain, ?3 kind, ?4 new height, ?5 token. */
const GUARD = 'EXISTS (SELECT 1 FROM crawl_cursor WHERE chain = ?2 AND kind = ?3 AND height = ?4 AND token = ?5)';

/** Commit rows and move the cursor old -> new atomically. Returns false when the lease was lost. */
async function commit(db: D1Database, chain: AltChain, kind: Kind, l: Lease, to: number, tip: number, data: [string, unknown][], addTotal = 0): Promise<boolean> {
  const move = db
    .prepare('UPDATE crawl_cursor SET height = ?1, updated_at = ?2, tip = ?3, total = total + ?4 WHERE chain = ?5 AND kind = ?6 AND height = ?7 AND token = ?8')
    .bind(to, now(), tip, addTotal, chain, kind, l.height, l.token);
  // Big arrays go in several statements (D1 caps a bound value at about 2 MB); same transaction.
  const stmts = [move];
  for (const [sql, rows] of data) {
    const list = Array.isArray(rows) ? rows : [rows];
    for (let i = 0; i < list.length; i += 2000) stmts.push(db.prepare(sql).bind(JSON.stringify(list.slice(i, i + 2000)), chain, kind, to, l.token));
  }
  const res = await db.batch(stmts);
  if (!res[0].meta.changes) return false;
  l.height = to;
  return true;
}

// ---------- block fetching ----------

/** Fetch blocks (from, to] in order. Returns the contiguous prefix that came back complete. */
async function fetchBlocks(run: Run, chain: AltChain, from: number, to: number, tip: number, maxPages: number): Promise<{ blocks: { b: CBlock; txs: CTx[]; complete: boolean }[]; error: unknown }> {
  const a = adapter(chain);
  const heads = (await a.headers(run, to, to - from, tip)).filter((b) => b.height > from && b.height <= to).sort((x, y) => x.height - y.height);
  const contiguous: CBlock[] = [];
  for (const b of heads) {
    if (b.height !== from + 1 + contiguous.length) break;
    contiguous.push(b);
  }
  const got = await mapLimit(contiguous, 4, async (b) => {
    const pages = Math.max(1, Math.ceil(b.txCount / a.pageSize));
    const txs: CTx[] = [];
    for (let p = 0; p < Math.min(pages, maxPages); p++) txs.push(...(await a.txs(run, b, p * a.pageSize)));
    return { b, txs, complete: pages <= maxPages && txs.length >= b.txCount };
  });
  const blocks: { b: CBlock; txs: CTx[]; complete: boolean }[] = [];
  let error: unknown = null;
  for (const g of got) {
    if (g.status === 'rejected') {
      error = g.reason;
      break;
    }
    blocks.push(g.value);
  }
  if (!error && contiguous.length < to - from) error = new UpstreamError(`${chain}: headers ${from + 1}..${to} incomplete`);
  return { blocks, error };
}

const outSum = (t: CTx) => t.outs.reduce((s, o) => s + o.value, 0);

// ---------- forward crawl: big txs, miners, daily stats ----------

export interface CrawlResult {
  chain: AltChain;
  kind: Kind;
  status: 'ok' | 'busy' | 'backoff' | 'error';
  from?: number;
  to?: number;
  tip?: number;
  blocks?: number;
  requests?: number;
  error?: string;
}

const FORWARD_START_BLOCKS = 2 * 86400; // seconds of history on the first run (divided by block time)
const BIG_PER_BLOCK = 10;
const FWD_MAX_PAGES = 8; // per block; Esplora pages are 25 txs, Dingocoin pages 100
const FWD_COMMIT_BLOCKS = 60;

const SQL_BIG = `INSERT OR IGNORE INTO big_txs (chain, txid, height, time, value, fee, top_address)
  SELECT ?2, json_extract(j.value, '$.t'), json_extract(j.value, '$.h'), json_extract(j.value, '$.ts'), json_extract(j.value, '$.v'), json_extract(j.value, '$.f'), json_extract(j.value, '$.a')
  FROM json_each(?1) j WHERE ${GUARD}`;
const SQL_MINERS = `INSERT INTO miners (chain, day, address, blocks)
  SELECT ?2, json_extract(j.value, '$.d'), json_extract(j.value, '$.a'), json_extract(j.value, '$.n')
  FROM json_each(?1) j WHERE ${GUARD}
  ON CONFLICT (chain, day, address) DO UPDATE SET blocks = blocks + excluded.blocks`;
const SQL_STATS_ADD = `INSERT INTO stats_daily (chain, day, txs, volume, difficulty, hashrate, blocks)
  SELECT ?2, json_extract(j.value, '$.d'), json_extract(j.value, '$.x'), CAST(json_extract(j.value, '$.v') AS INTEGER), json_extract(j.value, '$.df'), json_extract(j.value, '$.hr'), json_extract(j.value, '$.b')
  FROM json_each(?1) j WHERE ${GUARD}
  ON CONFLICT (chain, day) DO UPDATE SET txs = txs + excluded.txs, volume = volume + excluded.volume, blocks = blocks + excluded.blocks,
    difficulty = excluded.difficulty, hashrate = excluded.hashrate`;

class ForwardAgg {
  big: { t: string; h: number; ts: number; v: number; f: number | null; a: string | null }[] = [];
  miners = new Map<string, { d: string; a: string; n: number }>();
  stats = new Map<string, { d: string; x: number; v: bigint; df: number; hr: number; b: number }>();
  blocks = 0;
  constructor(private chain: AltChain) {}

  add(b: CBlock, txs: CTx[]) {
    this.blocks++;
    const d = dayOf(b.time);
    const cb = txs.find((t) => t.coinbase);
    // Miner: the coinbase's largest decodable output.
    let payout = '?';
    let best = -1;
    for (const o of cb?.outs ?? []) if (o.address && o.value > best) [payout, best] = [o.address, o.value];
    const mk = d + '|' + payout;
    const m = this.miners.get(mk) ?? { d, a: payout, n: 0 };
    m.n++;
    this.miners.set(mk, m);
    // Biggest transactions in the block.
    const ranked = txs
      .filter((t) => !t.coinbase)
      .map((t) => ({ t, v: outSum(t) }))
      .filter((x) => x.v > 0)
      .sort((x, y) => y.v - x.v)
      .slice(0, BIG_PER_BLOCK);
    for (const { t, v } of ranked) {
      let top: string | null = null;
      let tv = -1;
      for (const o of t.outs) if (o.address && o.value > tv) [top, tv] = [o.address, o.value];
      this.big.push({ t: t.txid, h: b.height, ts: b.time, v, f: t.fee, a: top });
    }
    // Daily stats (Dingocoin's come from its explorer's history instead, see refreshDingoStats).
    if (this.chain !== 'dingo') {
      const cbOut = cb ? outSum(cb) : 0;
      const vol = b.totalOut !== undefined && cb ? Math.max(0, b.totalOut - cbOut) : txs.filter((t) => !t.coinbase).reduce((s, t) => s + outSum(t), 0);
      const s = this.stats.get(d) ?? { d, x: 0, v: 0n, df: 0, hr: 0, b: 0 };
      s.x += b.txCount;
      s.v += BigInt(Math.round(vol));
      s.b++;
      s.df = b.difficulty;
      s.hr = (b.difficulty * 2 ** 32) / CHAINS[this.chain]!.blockSeconds;
      this.stats.set(d, s);
    }
  }

  data(): [string, unknown][] {
    const out: [string, unknown][] = [];
    if (this.big.length) out.push([SQL_BIG, this.big]);
    if (this.miners.size) out.push([SQL_MINERS, [...this.miners.values()]]);
    if (this.stats.size) out.push([SQL_STATS_ADD, [...this.stats.values()].map((s) => ({ ...s, v: s.v.toString() }))]);
    return out;
  }
}

/** Crawl new blocks for one chain from its forward cursor, within the run's budget. */
export async function crawlForward(db: D1Database, chain: AltChain, run: Run): Promise<CrawlResult> {
  const a = adapter(chain);
  const res: CrawlResult = { chain, kind: 'forward', status: 'ok' };
  let tip: number;
  try {
    tip = await a.tip(run);
  } catch (e) {
    return { ...res, status: 'error', error: errText(e), requests: run.used };
  }
  const safe = tip - 1; // one confirmation
  const l = await lease(db, chain, 'forward', Math.ceil((run.deadline - Date.now()) / 1000) + 120);
  if (typeof l === 'string') return { ...res, status: l, tip };
  let retry = 0;
  try {
    if (l.height < 0) await initCursor(db, chain, 'forward', l, Math.max(0, safe - Math.round(FORWARD_START_BLOCKS / a.conf.blockSeconds)));
    res.from = l.height;
    let agg = new ForwardAgg(chain);
    let pendingTo = l.height;
    let stop: unknown = null;
    while (pendingTo < safe && run.left() > 0 && !stop) {
      const to = Math.min(pendingTo + a.headerPage, safe);
      let got;
      try {
        got = await fetchBlocks(run, chain, pendingTo, to, tip, FWD_MAX_PAGES);
      } catch (e) {
        stop = e;
        break;
      }
      for (const x of got.blocks) agg.add(x.b, x.txs);
      if (got.blocks.length) pendingTo = got.blocks[got.blocks.length - 1].b.height;
      stop = got.error;
      if (agg.blocks >= FWD_COMMIT_BLOCKS) {
        if (!(await commit(db, chain, 'forward', l, pendingTo, tip, agg.data()))) throw new Error('lost the lease');
        agg = new ForwardAgg(chain);
      }
    }
    if (agg.blocks && !(await commit(db, chain, 'forward', l, pendingTo, tip, agg.data()))) throw new Error('lost the lease');
    if (stop instanceof RateLimited) retry = stop.retryAfter;
    if (stop && !(stop instanceof OutOfBudget)) res.error = errText(stop);
    return { ...res, to: l.height, tip, blocks: l.height - (res.from ?? l.height), requests: run.used };
  } catch (e) {
    if (e instanceof RateLimited) retry = e.retryAfter;
    return { ...res, status: 'error', error: errText(e), to: l.height, tip, requests: run.used };
  } finally {
    await release(db, chain, 'forward', l, tip, retry);
  }
}

// ---------- backfill: per-address balances from genesis (Pepecoin) ----------

export const BACKFILL_CHAINS: readonly AltChain[] = ['pep'];
const BACKFILL_CONFIRMATIONS = 6;
const BACKFILL_COMMIT_BLOCKS = 200;
const BACKFILL_COMMIT_ADDRS = 1000;

const SQL_BALANCES = `INSERT INTO balances (chain, address, balance, received, sent, tx_count, first_height, last_height)
  SELECT ?2, json_extract(j.value, '$.a'), CAST(json_extract(j.value, '$.b') AS INTEGER), CAST(json_extract(j.value, '$.r') AS INTEGER), CAST(json_extract(j.value, '$.s') AS INTEGER),
    json_extract(j.value, '$.n'), json_extract(j.value, '$.f'), json_extract(j.value, '$.l')
  FROM json_each(?1) j WHERE ${GUARD}
  ON CONFLICT (chain, address) DO UPDATE SET balance = balance + excluded.balance, received = received + excluded.received, sent = sent + excluded.sent,
    tx_count = tx_count + excluded.tx_count, first_height = MIN(first_height, excluded.first_height), last_height = MAX(last_height, excluded.last_height)`;

interface Acc {
  b: bigint;
  r: bigint;
  s: bigint;
  n: number;
  f: number;
  l: number;
}

class BalanceAgg {
  m = new Map<string, Acc>();
  blocks = 0;
  delta = 0n;

  private acc(a: string, h: number): Acc {
    let x = this.m.get(a);
    if (!x) this.m.set(a, (x = { b: 0n, r: 0n, s: 0n, n: 0, f: h, l: h }));
    return x;
  }

  add(b: CBlock, txs: CTx[]) {
    this.blocks++;
    for (const t of txs) {
      const touched = new Set<string>();
      for (const i of t.ins) {
        if (i.value === null) throw new UpstreamError(`missing prevout in ${t.txid}`);
        if (!i.address) continue;
        const x = this.acc(i.address, b.height);
        const v = BigInt(i.value);
        x.s += v;
        x.b -= v;
        this.delta -= v;
        touched.add(i.address);
      }
      for (const o of t.outs) {
        if (!o.address) continue;
        const x = this.acc(o.address, b.height);
        const v = BigInt(o.value);
        x.r += v;
        x.b += v;
        this.delta += v;
        touched.add(o.address);
      }
      for (const a of touched) {
        const x = this.m.get(a)!;
        x.n++;
        x.f = Math.min(x.f, b.height);
        x.l = Math.max(x.l, b.height);
      }
    }
  }

  data(): [string, unknown][] {
    if (!this.m.size) return [];
    return [[SQL_BALANCES, [...this.m].map(([a, x]) => ({ a, b: x.b.toString(), r: x.r.toString(), s: x.s.toString(), n: x.n, f: x.f, l: x.l }))]];
  }
}

/** Walk one backfill chain forward from its cursor, keeping per-address balances. */
export async function crawlBackfill(db: D1Database, chain: AltChain, run: Run): Promise<CrawlResult> {
  const res: CrawlResult = { chain, kind: 'backfill', status: 'ok' };
  if (!BACKFILL_CHAINS.includes(chain)) return { ...res, status: 'error', error: `no backfill for ${chain}` };
  const a = adapter(chain);
  let tip: number;
  try {
    tip = await a.tip(run);
  } catch (e) {
    return { ...res, status: 'error', error: errText(e), requests: run.used };
  }
  const safe = tip - BACKFILL_CONFIRMATIONS;
  const l = await lease(db, chain, 'backfill', Math.ceil((run.deadline - Date.now()) / 1000) + 120);
  if (typeof l === 'string') return { ...res, status: l, tip };
  let retry = 0;
  try {
    // The genesis coinbase is unspendable and never part of any balance: start after it.
    if (l.height < 0) await initCursor(db, chain, 'backfill', l, 0);
    res.from = l.height;
    let agg = new BalanceAgg();
    let pendingTo = l.height;
    let stop: unknown = null;
    const flush = async () => {
      if (!agg.blocks) return;
      if (!(await commit(db, chain, 'backfill', l, pendingTo, tip, agg.data(), Number(agg.delta) / 1e8))) throw new Error('lost the lease');
      agg = new BalanceAgg();
    };
    while (pendingTo < safe && run.left() > 0 && !stop) {
      const to = Math.min(pendingTo + a.headerPage, safe);
      let got;
      try {
        got = await fetchBlocks(run, chain, pendingTo, to, tip, Infinity);
      } catch (e) {
        stop = e;
        break;
      }
      try {
        for (const x of got.blocks) {
          if (!x.complete) throw new UpstreamError(`block ${x.b.height}: ${x.txs.length} of ${x.b.txCount} txs`);
          // Validate the whole block before it touches the aggregate.
          const probe = new BalanceAgg();
          probe.add(x.b, x.txs);
          agg.add(x.b, x.txs);
          pendingTo = x.b.height;
        }
      } catch (e) {
        stop = e;
      }
      stop = stop ?? got.error;
      if (agg.blocks >= BACKFILL_COMMIT_BLOCKS || agg.m.size >= BACKFILL_COMMIT_ADDRS) await flush();
    }
    await flush();
    if (stop instanceof RateLimited) retry = stop.retryAfter;
    if (stop && !(stop instanceof OutOfBudget)) res.error = errText(stop);
    return { ...res, to: l.height, tip, blocks: l.height - (res.from ?? l.height), requests: run.used };
  } catch (e) {
    if (e instanceof RateLimited) retry = e.retryAfter;
    return { ...res, status: 'error', error: errText(e), to: l.height, tip, requests: run.used };
  } finally {
    await release(db, chain, 'backfill', l, tip, retry);
  }
}

// ---------- rich lists ----------

export interface DistTier {
  label: string; // "1-25", "26-50", ..., "101+"
  percent: number; // of supply
  coins: number;
}

/** "4150000000.12345678" coins to an exact base-unit string. */
export function coinsToUnits(s: string | number): string {
  const str = typeof s === 'number' ? s.toFixed(8) : s.trim();
  const m = str.match(/^(-?)(\d*)(?:\.(\d*))?$/);
  if (!m) return '0';
  const v = BigInt(m[2] || '0') * 100_000_000n + BigInt((m[3] ?? '').padEnd(8, '0').slice(0, 8) || '0');
  return (m[1] ? -v : v).toString();
}

const round8 = (x: number) => Math.round(x * 1e8) / 1e8;

const SQL_RICH_INSERT = `INSERT INTO rich_list (chain, rank, address, balance, tx_count, updated_at)
  SELECT ?1, json_extract(j.value, '$.k'), json_extract(j.value, '$.a'), CAST(json_extract(j.value, '$.b') AS INTEGER), json_extract(j.value, '$.n'), ?2 FROM json_each(?3) j`;
const SQL_DAILY_INSERT = `INSERT OR IGNORE INTO rich_daily (chain, day, address, rank, balance)
  SELECT ?1, ?2, json_extract(j.value, '$.a'), json_extract(j.value, '$.k'), CAST(json_extract(j.value, '$.b') AS INTEGER) FROM json_each(?3) j`;

interface RichIn {
  k: number;
  a: string;
  b: string; // base units
  n: number | null;
}

async function writeRichList(db: D1Database, chain: AltChain, rows: RichIn[], meta: { source: string; supply: number | null; dist: DistTier[] | null }, snapshot = true): Promise<{ rows: number; snapshot: boolean }> {
  const t = now();
  const d = dayOf(t);
  // One snapshot per day (the first good list of the day); never from a partial list.
  const snap = snapshot ? await db.prepare('SELECT 1 AS x FROM rich_daily WHERE chain = ? AND day = ? LIMIT 1').bind(chain, d).first() : true;
  const json = JSON.stringify(rows);
  const stmts = [
    db.prepare('DELETE FROM rich_list WHERE chain = ?').bind(chain),
    db.prepare(SQL_RICH_INSERT).bind(chain, t, json),
    db
      .prepare('INSERT INTO rich_meta (chain, source, supply, dist_json, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (chain) DO UPDATE SET source = excluded.source, supply = excluded.supply, dist_json = excluded.dist_json, at = excluded.at')
      .bind(chain, meta.source, meta.supply, meta.dist ? JSON.stringify(meta.dist) : null, t),
  ];
  if (!snap) stmts.push(db.prepare(SQL_DAILY_INSERT).bind(chain, d, json));
  await db.batch(stmts);
  return { rows: rows.length, snapshot: !snap };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Dingocoin: top 500, distribution and supply from the official explorer. */
export async function refreshDingoRichList(db: D1Database, run: Run): Promise<Record<string, unknown>> {
  const base = 'https://explorer.dingocoin.com';
  const [rl, dist, supply] = await Promise.all([
    run.json<{ success: boolean; data: any[] }>(base + '/api/richlist'),
    run.json<any>(base + '/ext/getdistribution').catch(() => null),
    run.get(base + '/ext/getmoneysupply').then((t) => Number(t.trim()), () => NaN),
  ]);
  if (!rl.success || !Array.isArray(rl.data)) throw new UpstreamError('Dingocoin rich list: no data');
  const rows: RichIn[] = rl.data
    .filter((r) => typeof r.address === 'string' && r.address && Number(r.rank) > 0)
    .map((r) => ({ k: Number(r.rank), a: r.address, b: coinsToUnits(String(r.balance)), n: Number.isFinite(Number(r.txCount)) ? Number(r.txCount) : null }));
  // A short answer means the upstream is mid-rebuild: keep the list we have.
  if (rows.length < 100) throw new UpstreamError(`Dingocoin rich list: only ${rows.length} rows`);
  let tiers: DistTier[] | null = null;
  if (dist && typeof dist === 'object') {
    const keys: [string, string][] = [['t_1_25', '1-25'], ['t_26_50', '26-50'], ['t_51_75', '51-75'], ['t_76_100', '76-100'], ['t_101plus', '101+']];
    tiers = keys.filter(([k]) => dist[k]).map(([k, label]) => ({ label, percent: Number(dist[k].percent) || 0, coins: Number(dist[k].total) || 0 }));
    if (!tiers.length) tiers = null;
  }
  const sup = Number.isFinite(supply) && supply > 0 ? supply : Number(dist?.supply) || null;
  return { chain: 'dingo', ...(await writeRichList(db, 'dingo', rows, { source: 'dingo-explorer', supply: sup, dist: tiers })), supply: sup };
}

/**
 * Pepecoin: top 1000 from the backfill's balances. Only once the backfill has caught up with the tip
 * (a half-built table would rank wrong); force=true skips that check (admin testing).
 */
export async function rebuildBackfillRichList(db: D1Database, chain: AltChain, force = false): Promise<Record<string, unknown>> {
  const cur = await db.prepare("SELECT height, tip, total FROM crawl_cursor WHERE chain = ? AND kind = 'backfill'").bind(chain).first<{ height: number; tip: number | null; total: number }>();
  if (!cur || cur.height < 0) return { chain, skipped: 'backfill not started' };
  const caught = cur.tip !== null && cur.height >= cur.tip - 20;
  if (!caught && !force) return { chain, skipped: `backfill at ${cur.height} of ${cur.tip}` };
  const { results } = await db
    .prepare('SELECT address, CAST(balance AS TEXT) AS b, tx_count FROM balances WHERE chain = ? AND balance > 0 ORDER BY balance DESC LIMIT 1000')
    .bind(chain)
    .all<{ address: string; b: string; tx_count: number }>();
  const rows: RichIn[] = results.map((r, i) => ({ k: i + 1, a: r.address, b: r.b, n: r.tx_count }));
  const supply = cur.total > 0 ? cur.total : null;
  let dist: DistTier[] | null = null;
  if (supply && rows.length) {
    const sum = (lo: number, hi: number) => rows.slice(lo, hi).reduce((s, r) => s + Number(r.b) / 1e8, 0);
    const bands: [string, number, number][] = [['1-25', 0, 25], ['26-50', 25, 50], ['51-75', 50, 75], ['76-100', 75, 100], ['101-1000', 100, 1000]];
    dist = bands.map(([label, lo, hi]) => {
      const coins = sum(lo, hi);
      return { label, coins: round8(coins), percent: Math.round((coins / supply) * 10000) / 100 };
    });
    const left = supply - dist.reduce((s, x) => s + x.coins, 0);
    const rest = left > 1e-4 ? round8(left) : 0; // float dust when the list holds everything
    dist.push({ label: '1001+', coins: rest, percent: Math.round((rest / supply) * 10000) / 100 });
  }
  return { chain, partial: !caught, ...(await writeRichList(db, chain, rows, { source: caught ? 'backfill' : 'backfill-partial', supply, dist }, caught)) };
}

// ---------- collections (Nintondo) ----------

const SEARCH: Partial<Record<AltChain, string>> = { bells: CHAINS.bells?.insc?.search, pep: CHAINS.pep?.insc?.search };
const SQL_COLL = `INSERT INTO collections (chain, slug, name, supply, owners, created, updated_at)
  SELECT ?1, json_extract(j.value, '$.slug'), json_extract(j.value, '$.name'), json_extract(j.value, '$.supply'), json_extract(j.value, '$.owners'), json_extract(j.value, '$.created'), ?2 FROM json_each(?3) j
  WHERE true
  ON CONFLICT (chain, slug) DO UPDATE SET name = excluded.name, supply = excluded.supply, owners = excluded.owners, created = excluded.created, updated_at = excluded.updated_at`;
const ICONS_PER_RUN = 15;

export async function refreshCollections(db: D1Database, chain: AltChain, run: Run): Promise<Record<string, unknown>> {
  const host = SEARCH[chain];
  if (!host) return { chain, skipped: 'no inscriptions on this chain' };
  const t = now();
  const all: any[] = [];
  let pages = 1;
  for (let page = 1; page <= Math.min(pages, 20); page++) {
    const r = await run.json<{ collections: any[]; pages: number }>(`${host}/pub/collections?page_size=50&page=${page}`);
    all.push(...(r.collections ?? []));
    pages = Number(r.pages) || 1;
  }
  const rows = all
    .filter((c) => typeof c.slug === 'string' && c.slug && typeof c.name === 'string')
    .map((c) => ({ slug: c.slug.slice(0, 120), name: String(c.name).slice(0, 200), supply: Number(c.supply) || 0, owners: Number(c.owners) || 0, created: Number(c.created) || null }));
  const stmts = [db.prepare(SQL_COLL).bind(chain, t, JSON.stringify(rows))];
  // Only drop delisted collections after a full, non-empty listing.
  if (rows.length && pages <= 20) stmts.push(db.prepare('DELETE FROM collections WHERE chain = ? AND updated_at < ?').bind(chain, t));
  await db.batch(stmts);
  // Thumbnails: the first inscription of each collection that has none yet.
  const { results: missing } = await db.prepare('SELECT slug FROM collections WHERE chain = ? AND icon IS NULL ORDER BY owners DESC LIMIT ?').bind(chain, ICONS_PER_RUN).all<{ slug: string }>();
  let icons = 0;
  const found = await mapLimit(missing, 2, async (m) => {
    const r = await run.json<{ inscriptions?: { id: string }[] }>(`${host}/pub/search?collection=${encodeURIComponent(m.slug)}&page_size=1&page=1`);
    return { slug: m.slug, id: r.inscriptions?.[0]?.id ?? null };
  });
  const upd = found.flatMap((f) => (f.status === 'fulfilled' && f.value.id && /^[0-9a-f]{64}i\d{1,6}$/.test(f.value.id) ? [f.value] : []));
  if (upd.length) {
    await db.batch(upd.map((u) => db.prepare('UPDATE collections SET icon = ? WHERE chain = ? AND slug = ?').bind(u.id, chain, u.slug)));
    icons = upd.length;
  }
  return { chain, collections: rows.length, icons };
}

// ---------- Dingocoin daily stats ----------

const SQL_STATS_SET = `INSERT INTO stats_daily (chain, day, txs, volume, difficulty, hashrate, blocks)
  SELECT 'dingo', json_extract(j.value, '$.d'), COALESCE(json_extract(j.value, '$.x'), 0), CAST(COALESCE(json_extract(j.value, '$.v'), '0') AS INTEGER), json_extract(j.value, '$.df'), json_extract(j.value, '$.hr'), COALESCE(json_extract(j.value, '$.b'), 0)
  FROM json_each(?1) j WHERE true
  ON CONFLICT (chain, day) DO UPDATE SET
    txs = CASE WHEN json_extract(?2, '$.trend') THEN excluded.txs ELSE txs END,
    volume = CASE WHEN json_extract(?2, '$.trend') THEN excluded.volume ELSE volume END,
    blocks = CASE WHEN json_extract(?2, '$.trend') THEN excluded.blocks ELSE blocks END,
    difficulty = COALESCE(excluded.difficulty, difficulty), hashrate = COALESCE(excluded.hashrate, hashrate)`;

export async function refreshDingoStats(db: D1Database, run: Run): Promise<Record<string, unknown>> {
  const base = 'https://explorer.dingocoin.com/api';
  const [trends, hist] = await Promise.all([
    run.json<{ success: boolean; data: any[] }>(base + '/stats/transactions/trends').catch(() => null),
    run.json<{ success: boolean; data: any[] }>(base + '/stats/history').catch(() => null),
  ]);
  const t = (trends?.data ?? [])
    .filter((r) => typeof r.date === 'string')
    .map((r) => ({ d: r.date.slice(0, 10), x: Number(r.tx_count) || 0, v: /^\d+$/.test(String(r.total_volume)) ? String(r.total_volume) : '0', b: Number(r.block_count) || 0 }));
  // Hourly snapshots of difficulty and hashrate: average per day.
  const byDay = new Map<string, { df: number; hr: number; n: number }>();
  for (const r of hist?.data ?? []) {
    const ts = Number(r.block_time) || Date.parse(r.created_at) / 1000;
    if (!Number.isFinite(ts)) continue;
    const d = dayOf(ts);
    const x = byDay.get(d) ?? { df: 0, hr: 0, n: 0 };
    x.df += Number(r.difficulty) || 0;
    x.hr += Number(r.hashrate) || 0;
    x.n++;
    byDay.set(d, x);
  }
  const h = [...byDay].map(([d, x]) => ({ d, df: x.df / x.n, hr: x.hr / x.n }));
  const stmts: D1PreparedStatement[] = [];
  if (t.length) stmts.push(db.prepare(SQL_STATS_SET).bind(JSON.stringify(t), JSON.stringify({ trend: 1 })));
  if (h.length) stmts.push(db.prepare(SQL_STATS_SET).bind(JSON.stringify(h), JSON.stringify({ trend: 0 })));
  if (!stmts.length) throw new UpstreamError('Dingocoin stats: no data');
  await db.batch(stmts);
  return { chain: 'dingo', trendDays: t.length, historyDays: h.length };
}

// ---------- housekeeping ----------

export async function prune(db: D1Database): Promise<Record<string, number>> {
  const t = now();
  const r = await db.batch([
    db.prepare('DELETE FROM big_txs WHERE time < ?').bind(t - 35 * 86400),
    db.prepare('DELETE FROM rich_daily WHERE day < ?').bind(dayOf(t - 400 * 86400)),
    db.prepare('DELETE FROM miners WHERE day < ?').bind(dayOf(t - 400 * 86400)),
  ]);
  return { big_txs: r[0].meta.changes, rich_daily: r[1].meta.changes, miners: r[2].meta.changes };
}

export { ALT_CHAINS };
