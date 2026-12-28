/**
 * src/alts: the data layer for Bellscoin, Pepecoin and Dingocoin in D1 (binding DB_ALTS, migrations in
 * migrations-alts/). Pages import the read functions below; worker.tsx wires the jobs to crons and the
 * admin endpoints.
 *
 * READ API (for views). Every function is (db: D1Database, chain: AltChain, ...), returns plain data,
 * never throws on missing data (empty list or null) and does bounded, indexed work. Amounts are base
 * units (1e-8 coin, same as src/esplora/source.ts) unless a name ends in Coins.
 *
 *   richList(db, chain, page = 1, pageSize = 100): RichPage
 *     Current rich list page: rank, address, balance, txCount, balance1d / balance7d / rank1d from the
 *     daily snapshots (null when not listed then). Dingocoin: top 500 from explorer.dingocoin.com,
 *     hourly. Pepecoin: top 1000 from our full-history backfill, once it has caught up (empty before;
 *     show backfillProgress instead). Bellscoin: always empty (needs a node).
 *   richMeta(db, chain): RichMeta | null
 *     { source, supplyCoins, dist: [{ label: '1-25', percent, coins }, ...], at }.
 *   bigTxs(db, chain, window: '24h' | '7d' | '30d' = '24h', limit = 25): BigTx[]
 *     Largest transactions by output value: txid, height, time, value, fee, topAddress.
 *   miners(db, chain, days = 7, limit = 25): MinerStats
 *     { days, totalBlocks, rows: [{ address, blocks, share }] } by coinbase payout address
 *     ('?' = no decodable address). Pool names are not resolved here.
 *   statsDaily(db, chain, days = 30): StatsDay[]
 *     Oldest first: day, txs (coinbase included), volume, difficulty, hashrate (H/s), blocks. The last
 *     row is today so far. Bellscoin / Pepecoin hashrate is estimated from difficulty.
 *   collections(db, chain, sort: 'owners' | 'supply' | 'new' | 'name' = 'owners'): Collection[]
 *     Nintondo inscription collections: slug, name, supply, owners, icon (inscription id, thumbnail at
 *     CHAINS[chain].insc.content + '/preview/' + icon), created, updatedAt. Dingocoin: empty.
 *   addressRank(db, chain, address): AddressRank | null
 *     { rank, balance, source: 'rich_list' | 'balances', of }. Rich list hit first; Pepecoin then
 *     counts richer addresses in the backfill (exact up to 100,000, rank null beyond). null = no data.
 *   backfillProgress(db, chain): BackfillProgress | null
 *     Pepecoin backfill: { height, tip, pct, done, updatedAt, etaDays, paused }. null elsewhere or
 *     before the first run.
 *
 * JOBS (write side, src/alts/jobs.ts):
 *   ALTS_CRON ('2-59/5 * * * *', every 5 minutes, offset from the 5-minute Litecoin/Dogecoin cron so each
 *   gets its own subrequest budget): forward crawl of new blocks on all three chains (big_txs, miners,
 *   stats_daily for Bellscoin/Pepecoin; first run starts about 2 days back) and the Pepecoin backfill
 *   from genesis (balances). About 840 upstream requests at most per run, under 200 s, paced per host.
 *   '7 * * * *' (hourly): Dingocoin rich list + distribution + supply, collections for Bellscoin and
 *   Pepecoin, Dingocoin daily stats history, Pepecoin rich list from balances (once caught up), and
 *   pruning at 03:07 UTC.
 *
 * ADMIN (same ADMIN_TOKEN as the per-coin /admin pages, ?token= or Authorization: Bearer):
 *   GET  /admin/alts/status
 *   GET  /admin/alts/read/{richList|richMeta|bigTxs|miners|statsDaily|collections|addressRank|backfillProgress}
 *        ?chain=...&page=&window=&days=&sort=&address=   (the read API above, as JSON, for checking)
 *   POST /admin/alts/run/{hourly|crawl|forward|backfill|richlist|collections|stats|prune|pools|solo|unlock}
 *        solo: ?src=dgb (one DigiByte crawl step) or Litecoin with &backfill=1&days=N (pages back N days)
 *        ?chain=bells|pep|dingo  &budget=<requests>  &seconds=<wall clock>  &force=1 (richlist pep)
 *        &kind=forward|backfill (unlock)
 */
import { ALT_CHAINS, isAltChain, RATES, type AltChain } from './chains';
import { Hosts, Run } from './http';
import * as read from './data';
import { chainIdsSeen, poolShares, prunePools, refreshChainIds, watchPools } from './pools';
import { soloDgb, soloLtc, soloCoverage } from './solo';
import { BACKFILL_CHAINS, crawlBackfill, crawlForward, prune, rebuildBackfillRichList, refreshCollections, refreshDingoRichList, refreshDingoStats, type CrawlResult } from './jobs';

export { richList, richMeta, bigTxs, miners, statsDaily, collections, addressRank, backfillProgress } from './data';
export type { RichRow, RichPage, RichMeta, BigTx, TxWindow, MinerRow, MinerStats, StatsDay, Collection, CollectionSort, AddressRank, BackfillProgress } from './data';
export type { DistTier } from './jobs';
export { ALT_CHAINS, isAltChain, type AltChain };
export { poolShares, chainIdsSeen, WATCH_IDS, DIRECT, UNKNOWN_POOL } from './pools';
export type { ChainPools, PoolShare, ChainIdSeen, WatchId } from './pools';
export { soloBlocks, soloBlock, soloFinders, soloMonths, soloCoverage, dgbState, dgbPoolShare, dgbAlgo, classify, cleanTag } from './solo';
export type { SoloRow, SoloFinder, SoloMonth, SoloCoverage, SoloKind, DgbState } from './solo';

/** The 5-minute crawl cron. Keep in step with triggers.crons in wrangler.jsonc. */
export const ALTS_CRON = '2-59/5 * * * *';
export const HOURLY_CRON = '7 * * * *';

const CRAWL_SECONDS = 200;
const FORWARD_BUDGET = 80; // per chain per run
const BACKFILL_BUDGET = 600;

const settle = async <T>(label: string, p: Promise<T>): Promise<T | { label: string; error: string }> => {
  try {
    return await p;
  } catch (e) {
    console.error('alts', label, String(e));
    return { label, error: e instanceof Error ? e.message : String(e) };
  }
};

/** Forward crawl on every chain plus the backfill, side by side over shared host pacers. */
export async function runCrawl(db: D1Database, opts: { seconds?: number; forwardBudget?: number; backfillBudget?: number; chains?: AltChain[]; backfill?: boolean; forward?: boolean } = {}): Promise<CrawlResult[]> {
  const hosts = new Hosts(RATES);
  const deadline = Date.now() + (opts.seconds ?? CRAWL_SECONDS) * 1000;
  const chains = opts.chains ?? [...ALT_CHAINS];
  const jobs: Promise<CrawlResult>[] = [];
  if (opts.forward !== false) for (const c of chains) jobs.push(crawlForward(db, c, new Run(opts.forwardBudget ?? FORWARD_BUDGET, deadline, hosts)));
  if (opts.backfill !== false) for (const c of chains.filter((x) => BACKFILL_CHAINS.includes(x))) jobs.push(crawlBackfill(db, c, new Run(opts.backfillBudget ?? BACKFILL_BUDGET, deadline, hosts)));
  const out = await Promise.allSettled(jobs);
  return out.map((r) => (r.status === 'fulfilled' ? r.value : ({ chain: 'pep', kind: 'forward', status: 'error', error: String(r.reason) } as CrawlResult)));
}

/** Hourly refreshes. */
export async function runHourly(db: D1Database, opts: { seconds?: number; prune?: boolean } = {}): Promise<Record<string, unknown>> {
  const hosts = new Hosts(RATES);
  const deadline = Date.now() + (opts.seconds ?? 90) * 1000;
  const run = () => new Run(40, deadline, hosts);
  // The DigiByte crawl reads about 240 blocks an hour (two requests per scrypt block), so it gets more time.
  const soloDeadline = Date.now() + Math.max(opts.seconds ?? 90, 180) * 1000;
  const [richDingo, collBells, collPep, stats, richPep, pools, chainIds, soloL, soloD] = await Promise.all([
    settle('dingo richlist', refreshDingoRichList(db, run())),
    settle('bells collections', refreshCollections(db, 'bells', run())),
    settle('pep collections', refreshCollections(db, 'pep', run())),
    settle('dingo stats', refreshDingoStats(db, run())),
    settle('pep richlist', rebuildBackfillRichList(db, 'pep')),
    settle('pool watch', watchPools(db, () => new Run(24, deadline, hosts))),
    settle('chain ids', refreshChainIds(db, () => new Run(4, deadline, hosts))),
    settle('solo ltc', soloLtc(db, new Run(4, deadline, hosts))),
    settle('solo dgb', soloDgb(db, new Run(220, soloDeadline, hosts))),
  ]);
  const doPrune = opts.prune ?? new Date().getUTCHours() === 3;
  return { richDingo, collBells, collPep, stats, richPep, pools, chainIds, soloL, soloD, prune: doPrune ? await settle('prune', Promise.all([prune(db), prunePools(db)])) : null };
}

/** Entry point for worker.tsx scheduled(). */
export async function altsScheduled(db: D1Database, cron: string): Promise<void> {
  if (cron === ALTS_CRON) {
    // Minute 7 also fires HOURLY_CRON, in a separate invocation with its own pacers. Its Dingocoin rich
    // list and stats jobs already use explorer.dingocoin.com's whole rate, so the Dingo forward crawl
    // sits this run out (it catches up 5 minutes later) and the host never sees twice its budget.
    const clash = new Date().getUTCMinutes() === 7;
    const chains = clash ? ALT_CHAINS.filter((c) => c !== 'dingo') : undefined;
    console.log('alts crawl', JSON.stringify(await runCrawl(db, { chains })));
  }
  else if (cron === HOURLY_CRON) console.log('alts hourly', JSON.stringify(await runHourly(db)));
}

// ---------- admin ----------

function authorized(req: Request, url: URL, token: string | undefined): boolean {
  if (!token) return false;
  return url.searchParams.get('token') === token || req.headers.get('authorization') === `Bearer ${token}` || req.headers.get('x-admin-token') === token;
}

const num = (v: string | null, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, Math.floor(n))) : d;
};

/** Handles /admin/alts/*; returns null for any other path. */
export async function altsAdmin(req: Request, db: D1Database, adminToken: string | undefined): Promise<Response | null> {
  const url = new URL(req.url);
  if (!url.pathname.startsWith('/admin/alts/')) return null;
  const headers = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
  if (!authorized(req, url, adminToken)) return new Response('forbidden', { status: 403, headers });
  const json = (d: unknown, status = 200) => Response.json(d, { status, headers });
  const q = url.searchParams;
  const chainQ = q.get('chain');
  if (chainQ && !isAltChain(chainQ)) return json({ error: 'chain must be bells, pep or dingo' }, 400);
  const chain = chainQ as AltChain | null;

  if (url.pathname === '/admin/alts/status' && req.method === 'GET') {
    const [cursors, counts] = await Promise.all([
      db.prepare('SELECT chain, kind, height, tip, updated_at, started_at, lease_until, retry_at, total FROM crawl_cursor ORDER BY chain, kind').all().then((r) => r.results),
      Promise.all(
        ['rich_list', 'rich_daily', 'big_txs', 'miners', 'stats_daily', 'collections', 'balances'].map((t) =>
          db.prepare(`SELECT chain, COUNT(*) AS n FROM ${t} GROUP BY chain`).all<{ chain: string; n: number }>().then((r) => [t, Object.fromEntries(r.results.map((x) => [x.chain, x.n]))] as const),
        ),
      ).then((x) => Object.fromEntries(x)),
    ]);
    return json({ cursors, counts, pools: await poolShares(db, 7), chainIds: await chainIdsSeen(db), solo: await soloCoverage(db), soloState: (await db.prepare('SELECT * FROM solo_state').all()).results });
  }

  const rd = url.pathname.match(/^\/admin\/alts\/read\/([a-zA-Z]+)$/);
  if (rd && req.method === 'GET') {
    if (!chain) return json({ error: 'chain required' }, 400);
    const fns: Record<string, () => Promise<unknown>> = {
      richList: () => read.richList(db, chain, num(q.get('page'), 1, 1000, 1), num(q.get('size'), 1, 500, 100)),
      richMeta: () => read.richMeta(db, chain),
      bigTxs: () => read.bigTxs(db, chain, (q.get('window') as read.TxWindow) ?? '24h'),
      miners: () => read.miners(db, chain, num(q.get('days'), 1, 365, 7)),
      statsDaily: () => read.statsDaily(db, chain, num(q.get('days'), 1, 730, 30)),
      collections: () => read.collections(db, chain, (q.get('sort') as read.CollectionSort) ?? 'owners'),
      addressRank: () => read.addressRank(db, chain, q.get('address') ?? ''),
      backfillProgress: () => read.backfillProgress(db, chain),
    };
    const fn = fns[rd[1]];
    return fn ? json(await fn()) : json({ error: 'unknown read' }, 404);
  }

  const m = url.pathname.match(/^\/admin\/alts\/run\/([a-z]+)$/);
  if (!m || req.method !== 'POST') return json({ error: 'POST /admin/alts/run/{job}' }, 404);
  const seconds = num(q.get('seconds'), 5, 600, 60);
  const budget = q.get('budget');
  const hosts = new Hosts(RATES);
  const run = (d: number) => new Run(num(budget, 1, 5000, d), Date.now() + seconds * 1000, hosts);
  switch (m[1]) {
    case 'hourly':
      return json(await runHourly(db, { seconds, prune: q.get('prune') === '1' }));
    case 'crawl':
      return json(await runCrawl(db, { seconds, chains: chain ? [chain] : undefined, forwardBudget: num(budget, 1, 5000, FORWARD_BUDGET), backfillBudget: num(budget, 1, 5000, BACKFILL_BUDGET) }));
    case 'forward':
      if (!chain) return json({ error: 'chain required' }, 400);
      return json(await crawlForward(db, chain, run(FORWARD_BUDGET)));
    case 'backfill':
      if (!chain) return json({ error: 'chain required' }, 400);
      return json(await crawlBackfill(db, chain, run(BACKFILL_BUDGET)));
    case 'richlist':
      if (chain === 'dingo') return json(await settle('dingo richlist', refreshDingoRichList(db, run(10))));
      if (chain === 'pep') return json(await rebuildBackfillRichList(db, 'pep', q.get('force') === '1'));
      return json({ error: 'chain must be dingo or pep' }, 400);
    case 'collections':
      if (chain !== 'bells' && chain !== 'pep') return json({ error: 'chain must be bells or pep' }, 400);
      return json(await settle('collections', refreshCollections(db, chain, run(40))));
    case 'stats':
      return json(await settle('dingo stats', refreshDingoStats(db, run(10))));
    case 'prune':
      return json(await prune(db));
    case 'pools':
      return json({ watch: await watchPools(db, () => run(24)), chainIds: await refreshChainIds(db, () => run(4)) });
    case 'solo': {
      if (q.get('src') === 'dgb') return json(await soloDgb(db, run(220)));
      const days = num(q.get('days'), 1, 4000, 365);
      return json(await soloLtc(db, run(60), { backfill: q.get('backfill') === '1', untilTime: Math.floor(Date.now() / 1000) - days * 86400 }));
    }
    case 'unlock': {
      const kind = q.get('kind');
      if (!chain || (kind !== 'forward' && kind !== 'backfill')) return json({ error: 'chain and kind (forward|backfill) required' }, 400);
      const r = await db.prepare('UPDATE crawl_cursor SET lease_until = NULL, token = NULL, retry_at = NULL WHERE chain = ? AND kind = ?').bind(chain, kind).run();
      return json({ unlocked: r.meta.changes });
    }
  }
  return json({ error: 'unknown job' }, 404);
}
