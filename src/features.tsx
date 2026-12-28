// Litecoin and Dogecoin reference pages and Dogecoin parity routes, mounted on the per-coin app:
//   /halving, /supply, /fees, /convert, /convert/{n}-{ticker}-to-usd, /tools, /tools/decode-tx,
//   /rich-list/distribution, /whales/archive, /whales/YYYY-MM-DD
//   Dogecoin: /mining, /mining/pools, /graphs (Litecoin keeps its litecoinspace versions in index.tsx)
//   API: /api/v1/fees for Dogecoin
// featurePages() must run before index.tsx registers its own /mining, /mining/pools and /graphs so
// the Dogecoin handlers answer first; Litecoin falls through with next().
import type { Context, Hono, Next } from 'hono';
import type { Child } from 'hono/jsx';
import type { AppEnv, Env } from './lib/types';
import { C as COIN } from './lib/coin';
import { chain, dogeRecentBlocks, feesFromBlocks, NotFound, type Block, type Fees } from './lib/chain';
import { getStats } from './lib/jobs';
import { computed, space } from './lib/space';
import { projectedFees } from './views/network';
import { mweb } from './lib/mweb';
import { change24h, statsHistory } from './lib/history';
import { day, LITOSHI, num } from './lib/format';
import { clientHash, labelsFor, rateLimit } from './lib/labels';
import { dailyRows, poolTotals, type DailyRow } from './lib/daily';
import { amountSlug, CONVERT_AMOUNTS, DOGE_REWARD, fmtAmount, fmtUsd, ltcHalvings, ltcSubsidy, ltcSupplyAt, LTC_MAX_SUPPLY, nextLtcHalving, parseConvertSlug, TYPICAL_VB, dogeYearIssuance } from './lib/econ';
import { coveredFrom, entityName, whaleDays, whaleMin, whalesOnDay, type WhaleRow } from './lib/whales';
import { DecodeError, decodeTx } from './lib/txdecode';
import { verifyMessage } from './lib/verifymsg';
import type { PageMeta } from './views/layout';
import { registerPaths } from './lib/seo';
import {
  ConvertAmountPage,
  ConvertPage,
  DAILY_GRAPHS,
  DAILY_RANGE_DAYS,
  DAILY_RANGES,
  DailyGraphsPage,
  DecodeTxPage,
  VerifyMessagePage,
  type VerifyView,
  DistributionPage,
  DogeHalvingPage,
  DogeMiningPage,
  DogePoolsPage,
  faqLd,
  FEATURE_SCRIPT,
  FeesPage,
  LtcHalvingPage,
  POOL_RANGE_DAYS,
  POOL_RANGES,
  SupplyPage,
  ToolsPage,
  WhaleArchivePage,
  WhaleDayPage,
  type DecodeView,
  type DistData,
  type DogeHalvingData,
  type Faq,
  type FeesData,
  type LtcHalvingData,
  type Tier,
} from './views/features';

type C = Context<AppEnv>;
type PageFn = (c: C, title: string, body: Child, opts?: Partial<PageMeta>, status?: number) => Response | Promise<Response>;

const now = () => Math.floor(Date.now() / 1000);
const isDoge = () => COIN.id === 'doge';
/** Prose name of the smallest unit (the compact rate unit stays lit/vB). */
const baseUnit = () => (COIN.id === 'ltc' ? 'litoshi' : COIN.small);
const crumbs = (name: string, path: string): [string, string][] => [
  ['Home', '/'],
  [COIN.name, `/${COIN.id}`],
  [name, `/${COIN.id}${path}`],
];

async function priceNow(c: C): Promise<number> {
  return chain
    .prices(c.executionCtx)
    .then((p) => p.USD)
    .catch(async () => (await getStats(c.env, c.executionCtx))?.price_usd ?? 0);
}

/** Average block time over the last 30 complete days (SoChain daily series), else the target. */
function blockSecondsFrom(rows: DailyRow[]): number {
  const xs = rows.slice(-31, -1).map((r) => r.block_interval).filter((v): v is number => !!v && v > 0);
  if (xs.length < 5) return COIN.blockSeconds;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Edge-cache a full HTML or JSON response for `ttl` seconds (keyed per site and URL). */
async function edgeCached(c: C, ttl: number, make: () => Promise<Response>): Promise<Response> {
  const key = new Request(`https://page.internal/${COIN.id}${new URL(c.req.url).pathname}${new URL(c.req.url).search}`);
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit);
  const res = await make();
  if (res.status === 200) {
    const copy = new Response(res.clone().body, res);
    copy.headers.set('cache-control', `public, max-age=${ttl}`);
    c.executionCtx.waitUntil(cache.put(key, copy));
  }
  return res;
}

// ---------- halving data ----------

/** Year the Litecoin subsidy reaches zero (33 halvings) at the 150 s target from today's height. */
export function ltcLastYear(tip: number): number {
  return new Date((now() + (33 * 840_000 - tip) * 150) * 1000).getUTCFullYear();
}

async function ltcHalvingData(c: C): Promise<LtcHalvingData> {
  const ctx = c.executionCtx;
  const base = await computed(`halving:ltc`, 300, ctx, async () => {
    const tip = await chain.tipHeight(ctx);
    const window = 2016;
    const [tb, ob] = await Promise.all([chain.block(String(tip), ctx), chain.block(String(tip - window), ctx).catch(() => null)]);
    const avg = ob ? (tb.timestamp - ob.timestamp) / window : 150;
    return { tip, tipTime: tb.timestamp, avg: avg > 30 && avg < 600 ? avg : 150, window: ob ? window : 0 };
  });
  // Halving block times never change: look them up once a month.
  // A failed lookup throws so a partial map is never cached for a month; that request just shows
  // the dates it could fetch. The key carries the count of past halvings so a new one refreshes it.
  const past = ltcHalvings(8).filter((e) => e.height <= base.tip);
  const eraTimes = await computed(`halving:ltc:eras:${past.length}`, 30 * 86400, ctx, async () => {
    const out: Record<number, number> = {};
    for (const e of past) out[e.n] = (await chain.block(String(e.height), ctx)).timestamp;
    return out;
  }).catch(async () => {
    const out: Record<number, number> = {};
    for (const e of past) {
      const b = await chain.block(String(e.height), ctx).catch(() => null);
      if (b) out[e.n] = b.timestamp;
    }
    return out;
  });
  const next = nextLtcHalving(base.tip);
  const eta = base.tipTime + (next.height - base.tip) * base.avg;
  const etaTarget = base.tipTime + (next.height - base.tip) * 150;
  const eras = ltcHalvings(8).map((e) => {
    if (e.height <= base.tip) return { ...e, time: eraTimes[e.n] ?? null, projected: false };
    return { ...e, time: e.height === next.height ? eta : eta + (e.height - next.height) * 150, projected: true };
  });
  return { tip: base.tip, tipTime: base.tipTime, avgSeconds: base.avg, window: base.window, next, eta, etaTarget, eras, supply: ltcSupplyAt(base.tip), price: await priceNow(c) };
}

function ltcHalvingFaq(d: LtcHalvingData): Faq[] {
  const date = new Date(d.eta * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  return [
    ['When is the next Litecoin halving?', `At block ${num(d.next.height)}. With blocks arriving every ${d.avgSeconds.toFixed(1)} seconds on average, that is about ${date}. The date moves a little as hashrate changes; the block height does not.`],
    ['What happens at the Litecoin halving?', `The reward for mining a block falls from ${d.eras[d.next.n - 1].reward / LITOSHI} LTC to ${d.next.reward / LITOSHI} LTC, so half as many new coins are created each day. Transaction fees are not affected.`],
    ['How often does Litecoin halve?', `Every ${num(840_000)} blocks. At the 2.5 minute target that is about every four years. The first three halvings were in 2015, 2019 and 2023.`],
    ['How many Litecoin will ever exist?', `${(LTC_MAX_SUPPLY / LITOSHI).toLocaleString('en-US', { maximumFractionDigits: 2 })} spendable LTC, just under 84 million (the 50 LTC genesis reward can never be spent). The last fraction is mined around the year ${ltcLastYear(d.tip)}, when the reward rounds down to zero.`],
    ['Does the halving change the price?', 'Not directly. It halves the flow of new coins miners can sell, which some expect to support the price, but past halvings were followed by both rises and falls. Nothing on this page is a price prediction.'],
    ['Why use a block height instead of a date?', 'Consensus only knows block heights. The halving happens at an exact block, whenever it is mined, so any date is an estimate from recent block times.'],
  ];
}

async function dogeHalvingData(c: C): Promise<DogeHalvingData> {
  const ctx = c.executionCtx;
  const [stats, rows, flat, blocks, price] = await Promise.all([
    getStats(c.env, ctx),
    dailyRows(c.env.DB, null),
    computed('halving:doge:600k', 30 * 86400, ctx, async () => (await chain.block('600000', ctx)).timestamp).catch(() => null),
    chain.blocks(undefined, ctx).catch(() => [] as Block[]),
    priceNow(c),
  ]);
  const bs = blockSecondsFrom(rows);
  const perYear = dogeYearIssuance(bs);
  const supply = dogeSupplyNow(stats?.supply ?? 0, rows, bs);
  const atJan1 = new Map<number, number>();
  for (const r of rows) if (r.supply && r.day.endsWith('-01-01')) atJan1.set(Number(r.day.slice(0, 4)), r.supply);
  const thisYear = new Date().getUTCFullYear();
  const years: DogeHalvingData['years'] = [];
  for (const y of [...atJan1.keys()].sort()) {
    if (y >= thisYear) break;
    const start = atJan1.get(y)!;
    const end = atJan1.get(y + 1) ?? null;
    if (end !== null) years.push({ year: y, start, end, added: end - start, inflation: ((end - start) / start) * 100, projected: false });
  }
  // This year and the next few at the flat reward.
  let start = atJan1.get(thisYear) ?? supply - perYear * ((Date.now() / 1000 - Date.UTC(thisYear, 0, 1) / 1000) / (365.25 * 86400));
  for (let y = thisYear; y <= thisYear + 6; y++) {
    years.push({ year: y, start, end: start + perYear, added: perYear, inflation: (perYear / start) * 100, projected: true });
    start += perYear;
  }
  return { tip: blocks[0]?.height ?? stats?.height ?? 0, tipTime: blocks[0]?.timestamp ?? now(), flatTime: flat, supply, blockSeconds: bs, perYear, years, price };
}

function dogeHalvingFaq(d: DogeHalvingData): Faq[] {
  return [
    ['Does Dogecoin have a halving?', 'Not anymore. The reward halved every 100,000 blocks in its first year (at blocks 100,000, 200,000, 300,000, 400,000 and 500,000), then block 600,000 cut it from 15,625 to a flat 10,000 DOGE in early 2015. It has stayed at 10,000 DOGE per block since.'],
    ['When is the next Dogecoin halving?', 'There is none scheduled. The consensus rules pay 10,000 DOGE for every block after 600,000 with no end date, and changing that would need a hard fork.'],
    ['Is there a maximum supply of Dogecoin?', `No. About ${Math.round(d.perYear / 1e9 * 100) / 100} billion DOGE are added every year, forever. Because the yearly amount is fixed, the inflation rate falls each year: about ${((d.perYear / d.supply) * 100).toFixed(2)}% today.`],
    ['Why did Dogecoin stop halving?', 'The developers chose a flat reward in 2014 so miners would keep being paid once the early halvings ran out, instead of relying on fees alone. The fixed issuance also replaces coins that are lost each year.'],
    ['How much DOGE is mined per day?', `About ${num(Math.round((86400 / d.blockSeconds) * DOGE_REWARD))} DOGE: 10,000 per block at roughly one block every ${d.blockSeconds.toFixed(1)} seconds.`],
  ];
}

/**
 * Dogecoin supply in whole coins. The stats value comes from the rich list source, or Blockchair when
 * that fails, and Blockchair's circulation figure for Dogecoin runs high: when it disagrees with the
 * daily series by more than 2%, use the last daily close plus the issuance since.
 */
function dogeSupplyNow(statsKoinu: number, rows: DailyRow[], bs: number): number {
  const s = statsKoinu / LITOSHI;
  const last = rows.filter((r) => r.supply && r.source === 'sochain').pop();
  if (!last?.supply) return s;
  const since = Math.max(0, now() - (Date.parse(last.day + 'T00:00:00Z') / 1000 + 86400));
  const est = last.supply + (since / bs) * DOGE_REWARD;
  return s && Math.abs(s - est) / est < 0.02 ? s : est;
}

/** Circulating supply in whole coins for pages that only need the number. */
async function supplyCoins(env: Env, stats: { supply?: number } | null): Promise<number> {
  const raw = stats?.supply ?? 0;
  if (!isDoge()) return raw / LITOSHI;
  const rows = await dailyRows(env.DB, 7).catch(() => [] as DailyRow[]);
  return dogeSupplyNow(raw, rows, 60);
}

// ---------- fees ----------

const LTC_TYPICAL = [
  { name: 'Simple payment (1 input, 2 outputs, SegWit)', vb: 141 },
  { name: 'Two inputs, two outputs (SegWit)', vb: 209 },
  { name: 'Legacy payment (1 input, 2 outputs)', vb: 226 },
  { name: 'Consolidation (10 inputs, 1 output, SegWit)', vb: 722 },
];
const DOGE_TYPICAL = [
  { name: 'Simple payment (1 input, 2 outputs)', vb: 226 },
  { name: 'Single output (1 input, 1 output)', vb: 192 },
  { name: 'Two inputs, two outputs', vb: 374 },
  { name: 'Consolidation (10 inputs, 1 output)', vb: 1524 },
];

/** Adjacent tiers with the same rate become one ("No priority / Low") instead of two identical tiles. */
function mergeTiers(tiers: FeesData['tiers']): FeesData['tiers'] {
  const out: FeesData['tiers'] = [];
  for (const t of tiers) {
    const last = out[out.length - 1];
    if (last && Math.round(last.rate * 10) === Math.round(t.rate * 10)) out[out.length - 1] = { ...last, name: `${last.name} / ${t.name}`, rate: Math.max(last.rate, t.rate) };
    else out.push(t);
  }
  return out;
}

/** Fee tiers for either chain, plus where they came from. */
async function feeTiers(c: C): Promise<{ fees: Fees | null; tiers: FeesData['tiers']; method: string; blocks: Block[] }> {
  const ctx = c.executionCtx;
  if (isDoge()) {
    const blocks = await dogeRecentBlocks(ctx).catch(() => [] as Block[]);
    const fees = feesFromBlocks(blocks) ?? (await chain.fees(ctx).catch(() => null));
    const tiers = fees
      ? [
          { name: 'Low', rate: fees.economyFee },
          { name: 'Economy', rate: fees.hourFee },
          { name: 'Standard', rate: fees.halfHourFee },
          { name: 'High', rate: fees.fastestFee },
        ]
      : [];
    return {
      fees,
      tiers: mergeTiers(tiers),
      blocks,
      method: `From what the last ${blocks.length} blocks actually paid. Low, Economy and High are the 10th, 50th and 90th percentile of every fee-paying transaction in them; many of those are bulk senders paying about 1,000 koinu/vB (0.01 DOGE per kB), and they confirm. Standard is the median of each block's middle transaction, closer to what ordinary wallets pay. Dogecoin blocks are rarely full, so paying more than Standard does not confirm a transaction any faster.`,
    };
  }
  const [f, pending, blocks] = await Promise.all([chain.fees(ctx).catch(() => null), space.mempoolBlocks(ctx).catch(() => []), chain.blocks(undefined, ctx).catch(() => [] as Block[])]);
  const fees: (Fees & { minimumFee?: number }) | null = f ? projectedFees(f as Fees & { minimumFee?: number }, pending) : null;
  const tiers = fees
    ? [
        { name: 'No priority', rate: fees.minimumFee ?? fees.economyFee },
        { name: 'Low', rate: fees.hourFee },
        { name: 'Standard', rate: fees.halfHourFee },
        { name: 'High', rate: fees.fastestFee },
      ]
    : [];
  return { fees, tiers: mergeTiers(tiers), blocks, method: 'Rates from the litecoinspace.org estimator, lifted to what the blocks the current mempool would produce actually pay. Standard should confirm within about 30 minutes, High in the next block.' };
}

async function dogeFeesJson(c: C) {
  const ctx = c.executionCtx;
  const [{ fees, blocks }, mp, price] = await Promise.all([feeTiers(c), chain.mempool(ctx).catch(() => null), priceNow(c)]);
  if (!fees) return c.json({ error: 'fee data unavailable' }, 502);
  const vb = TYPICAL_VB.doge;
  const koinu = fees.halfHourFee * vb;
  return c.json({
    unit: 'koinu/vB',
    method: 'from the last 20 blocks: economy = 10th, hour = 50th and fastest = 90th percentile of all fee-paying txs (block percentiles weighted by tx count); halfHour (standard) = median of block medians',
    recommended: fees,
    blocks: blocks.slice(0, 20).map((b) => ({ height: b.height, time: b.timestamp, tx_count: b.tx_count, total_fees: b.extras?.totalFees ?? null, fee_percentiles: b.extras?.feePercentiles ?? null })),
    typical_tx: { vbytes: vb, fee_koinu: Math.round(koinu), fee: koinu / LITOSHI, fee_usd: price ? Math.round((koinu / LITOSHI) * price * 1e6) / 1e6 : null },
    mempool: mp ? { count: mp.count, vsize: mp.vsize, total_fee: mp.total_fee } : null,
  });
}

// ---------- distribution ----------

const TIERS: Record<'ltc' | 'doge', number[]> = {
  ltc: [1_000_000, 100_000, 10_000, 1_000, 100, 10],
  doge: [1_000_000_000, 100_000_000, 10_000_000, 1_000_000, 100_000, 10_000],
};

async function distData(c: C): Promise<DistData> {
  const db = c.env.DB;
  const ts = TIERS[COIN.id];
  const ago = day(now() - 30 * 86400);
  const [stats, agg, then, top, price] = await Promise.all([
    getStats(c.env, c.executionCtx),
    db
      .prepare(`SELECT COUNT(*) AS n, MIN(balance) AS cutoff, ${ts.map((t, i) => `COALESCE(SUM(balance >= ${t * LITOSHI}), 0) AS n${i}, TOTAL(CASE WHEN balance >= ${t * LITOSHI} THEN balance END) AS b${i}`).join(', ')} FROM rich_list`)
      .first<Record<string, number>>(),
    db
      .prepare(`SELECT COUNT(*) AS n, ${ts.map((t, i) => `COALESCE(SUM(balance >= ${t * LITOSHI}), 0) AS n${i}`).join(', ')} FROM rich_daily WHERE day = ? AND rank > 0`)
      .bind(ago)
      .first<Record<string, number>>()
      .catch(() => null),
    db.prepare(`SELECT TOTAL(CASE WHEN rank <= 10 THEN balance END) AS t10, TOTAL(CASE WHEN rank <= 100 THEN balance END) AS t100, TOTAL(CASE WHEN rank <= 1000 THEN balance END) AS t1000, TOTAL(balance) AS t10000 FROM rich_list`).first<{ t10: number; t100: number; t1000: number; t10000: number }>(),
    priceNow(c),
  ]);
  const history = await computed(`dist:hist:${COIN.id}`, 6 * 3600, c.executionCtx, async () => {
    const { results } = await db
      .prepare(
        `SELECT day, TOTAL(CASE WHEN rank <= 10 THEN balance END) / 1e8 AS top10, TOTAL(CASE WHEN rank <= 100 THEN balance END) / 1e8 AS top100, TOTAL(CASE WHEN rank <= 1000 THEN balance END) / 1e8 AS top1000
         FROM rich_daily WHERE day >= ? AND rank > 0 GROUP BY day HAVING COUNT(*) >= 900 ORDER BY day`,
      )
      .bind(day(now() - 120 * 86400))
      .all<{ day: string; top10: number; top100: number; top1000: number }>();
    return results;
  }).catch(() => []);
  const n = agg?.n ?? 0;
  const cutoff = (agg?.cutoff ?? 0) / LITOSHI;
  // A list of 1,000+ addresses is a truncated top N (both chains have millions of holders), so
  // below its smallest balance the counts are incomplete.
  const full = n >= 1_000;
  const tiers: Tier[] = ts.map((t, i) => ({
    min: t,
    n: agg?.[`n${i}`] ?? 0,
    bal: agg?.[`b${i}`] ?? 0,
    capped: full && t <= cutoff,
    n30: then && then.n >= 900 ? then[`n${i}`] : null,
  }));
  const bands = ts
    .map((t, i) => ({ min: t, max: i ? ts[i - 1] : null, n: (agg?.[`n${i}`] ?? 0) - (i ? agg?.[`n${i - 1}`] ?? 0 : 0), bal: (agg?.[`b${i}`] ?? 0) - (i ? agg?.[`b${i - 1}`] ?? 0 : 0) }))
    .filter((b) => b.n > 0);
  return {
    supply: await supplyCoins(c.env, stats),
    listSize: n,
    cutoff,
    tiers,
    bands,
    topN: [
      { n: 10, bal: top?.t10 ?? 0 },
      { n: 100, bal: top?.t100 ?? 0 },
      { n: 1000, bal: top?.t1000 ?? 0 },
      { n: Math.min(10_000, n), bal: top?.t10000 ?? 0 },
    ].filter((x, i, a) => x.n > 0 && a.findIndex((y) => y.n === x.n) === i),
    history,
    price,
  };
}

function distFaq(d: DistData): Faq[] {
  const t = COIN.ticker;
  const out: Faq[] = [];
  for (const x of d.tiers.slice(0, 4)) {
    const amt = fmtAmount(x.min);
    out.push([
      `How many people own ${amt} ${t}?`,
      x.capped
        ? `More than ${num(d.listSize)} addresses hold ${amt} ${t} or more; our rich list ends at about ${fmtAmount(Math.round(d.cutoff))} ${t}, so the exact count is higher. Addresses are not people: one exchange address can hold coins for millions of users.`
        : `${num(x.n)} addresses hold at least ${amt} ${t}${d.supply ? `, together ${((x.bal / LITOSHI / d.supply) * 100).toFixed(2)}% of the supply` : ''}. Addresses are not people: exchanges hold coins for many users in a few addresses, and one person can spread coins over many addresses.`,
    ]);
  }
  out.push([`How much ${t} do the top 100 addresses hold?`, `${((d.topN[1].bal / LITOSHI / (d.supply || 1)) * 100).toFixed(2)}% of the circulating supply. Many of these are exchange and custodian wallets: see the labels on the rich list.`]);
  return out;
}

// ---------- whale archive ----------

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function whaleSummary(d: string, rows: WhaleRow[], price: number): string {
  const t = COIN.ticker;
  const when = new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  if (!rows.length) return `No ${COIN.name} transfers of ${num(whaleMin())}+ ${t} were recorded on ${when}.`;
  const total = rows.reduce((s, r) => s + r.amount, 0) / LITOSHI;
  const big = rows[0];
  const side = (name: string | null, entity: string | null, addr: string | null) => (name || entity ? entityName(name, entity) : addr ? `${addr.slice(0, 8)}…` : 'an unknown wallet');
  const inflow = rows.filter((r) => r.kind === 'inflow').reduce((s, r) => s + r.to_value, 0) / LITOSHI;
  const outflow = rows.filter((r) => r.kind === 'outflow').reduce((s, r) => s + r.amount, 0) / LITOSHI;
  const usdTotal = price ? ` (about ${fmtUsd(total * price)} at today's price)` : '';
  const c = (v: number) => Math.round(v).toLocaleString('en-US');
  let s = `On ${when}, ${num(rows.length)} ${COIN.name} transfer${rows.length === 1 ? '' : 's'} of ${num(whaleMin())}+ ${t} moved ${c(total)} ${t}${usdTotal}. The largest sent ${c(big.amount / LITOSHI)} ${t} from ${side(big.from_name, big.from_entity, big.from_addr)} to ${side(big.to_name, big.to_entity, big.to_addr)}.`;
  if (inflow || outflow) s += ` Exchanges received ${c(inflow)} ${t} and sent out ${c(outflow)} ${t}, a net ${inflow >= outflow ? 'inflow' : 'outflow'} of ${c(Math.abs(inflow - outflow))} ${t}.`;
  return s;
}

// ---------- routes ----------

export function featurePages(app: Hono<AppEnv>, page: PageFn) {
  const withScript = (body: Child) => (
    <>
      {body}
      {FEATURE_SCRIPT}
    </>
  );

  app.get('/halving', async (c) => {
    if (isDoge()) {
      const d = await dogeHalvingData(c);
      const faq = dogeHalvingFaq(d);
      return page(c, 'Dogecoin Halving: Does DOGE Halve? Reward Schedule and Inflation', <DogeHalvingPage d={d} faq={faq} />, {
        description: `Dogecoin has no halving: the reward has been a flat 10,000 DOGE per block since block 600,000. Full reward schedule, yearly supply growth and the current ${((d.perYear / d.supply) * 100).toFixed(2)}% inflation rate.`,
        jsonld: [faqLd(faq)],
        crumbs: crumbs('Halving', '/halving'),
      });
    }
    const d = await ltcHalvingData(c);
    const faq = ltcHalvingFaq(d);
    const date = new Date(d.eta * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
    return page(c, `Litecoin Halving Countdown ${new Date(d.eta * 1000).getUTCFullYear()}: Block ${num(d.next.height)}`, withScript(<LtcHalvingPage d={d} faq={faq} />), {
      description: `Live Litecoin halving countdown: block ${num(d.next.height)}, about ${date}, when the reward drops from ${ltcSubsidy(d.tip) / LITOSHI} to ${d.next.reward / LITOSHI} LTC. Blocks left, full reward schedule and supply issued.`,
      jsonld: [faqLd(faq)],
      crumbs: crumbs('Halving', '/halving'),
    });
  });

  app.get('/supply', async (c) => {
    const ctx = c.executionCtx;
    const [stats, rows, price, top, mw] = await Promise.all([
      getStats(c.env, ctx),
      dailyRows(c.env.DB, 730),
      priceNow(c),
      c.env.DB.prepare('SELECT TOTAL(CASE WHEN rank <= 100 THEN balance END) AS b FROM rich_list').first<{ b: number }>().catch(() => null),
      isDoge() ? Promise.resolve(null) : mweb.supply(ctx).then((s) => s.currentLitoshi / LITOSHI).catch(() => null),
    ]);
    const bs = blockSecondsFrom(rows);
    const tip = stats?.height || (await chain.tipHeight(ctx).catch(() => 0));
    const ltc = !isDoge();
    const reward = ltc ? ltcSubsidy(tip) / LITOSHI : DOGE_REWARD;
    const perDay = (reward * 86400) / bs;
    const supply = ltc ? ltcSupplyAt(tip) / LITOSHI : dogeSupplyNow(stats?.supply ?? 0, rows, bs);
    const next = ltc ? nextLtcHalving(tip) : null;
    // Same ETA as /halving (2,016-block average) so the two pages agree.
    const halv = ltc ? await ltcHalvingData(c).catch(() => null) : null;
    const d = {
      tip,
      supply,
      max: ltc ? LTC_MAX_SUPPLY / LITOSHI : null,
      perDay,
      perYear: perDay * 365.25,
      blockSeconds: bs,
      reward,
      price,
      mweb: mw,
      top100: top?.b ? top.b / LITOSHI : null,
      nextHalving: next ? { height: next.height, eta: halv?.eta ?? now() + (next.height - tip) * bs, reward: next.reward / LITOSHI } : null,
      history: rows,
    };
    const infl = ((d.perYear / supply) * 100).toFixed(2);
    const faq: Faq[] = ltc
      ? [
          ['How many Litecoin are there?', `${Math.round(supply).toLocaleString('en-US')} LTC have been mined as of block ${num(tip)}, out of a fixed maximum of just under 84 million.`],
          ['How many Litecoin are left to mine?', `${Math.round(d.max! - supply).toLocaleString('en-US')} LTC. Most of it is mined over the next few halvings; the last fraction around the year ${ltcLastYear(tip)}.`],
          ['What is the Litecoin inflation rate?', `About ${infl}% a year: ${Math.round(d.perYear).toLocaleString('en-US')} new LTC against today's supply. It halves at every halving.`],
          ['Is lost Litecoin counted?', 'Yes. Circulating supply counts every mined coin. Coins in lost wallets cannot be told apart from coins that are simply not moving.'],
        ]
      : [
          ['How many Dogecoin are there?', `${Math.round(supply).toLocaleString('en-US')} DOGE as of block ${num(tip)}.`],
          ['Is there a limit to how many Dogecoin can exist?', 'No. Dogecoin adds 10,000 DOGE per block forever, about 5.26 billion a year at one block a minute, with no cap.'],
          ['What is the Dogecoin inflation rate?', `About ${infl}% a year, falling slowly because the yearly amount is fixed while the supply grows.`],
          ['How much Dogecoin is mined per day?', `About ${Math.round(perDay).toLocaleString('en-US')} DOGE.`],
        ];
    return page(c, `${COIN.name} Circulating Supply${ltc ? ' and Max Supply' : ' and Inflation'}`, <SupplyPage d={d} faq={faq} />, {
      description: ltc
        ? `Litecoin circulating supply: ${Math.round(supply).toLocaleString('en-US')} LTC of 84 million mined (${((supply / d.max!) * 100).toFixed(2)}%), ${Math.round(perDay).toLocaleString('en-US')} LTC issued per day, ${infl}% annual inflation, supply history.`
        : `Dogecoin circulating supply: ${Math.round(supply / 1e9 * 100) / 100} billion DOGE, ${Math.round(perDay).toLocaleString('en-US')} DOGE issued per day, ${infl}% annual inflation and no maximum supply.`,
      jsonld: [faqLd(faq)],
      crumbs: crumbs('Supply', '/supply'),
    });
  });

  app.get('/fees', async (c) => {
    const ctx = c.executionCtx;
    const [ft, price, daily, mp, rs] = await Promise.all([
      feeTiers(c),
      priceNow(c),
      dailyRows(c.env.DB, 365),
      chain.mempool(ctx).catch(() => null),
      isDoge() ? Promise.resolve(null) : space.blockSeries('fee-rates', '1m', ctx).catch(() => null),
    ]);
    const typical = isDoge() ? DOGE_TYPICAL : LTC_TYPICAL;
    const recent = ft.blocks.slice(0, 15).map((b) => {
      const p = b.extras?.feePercentiles ?? ((b.extras as { feeRange?: number[] } | undefined)?.feeRange ?? null);
      // litecoinspace sometimes reports medianFee 0: fall back to the block's 50th percentile.
      return { height: b.height, time: b.timestamp, txs: b.tx_count, median: b.extras?.medianFee || (p ? p[3] : null), p10: p ? p[1] : null, p90: p ? p[5] : null, fees: b.extras?.totalFees ?? null };
    });
    const d: FeesData = { tiers: ft.tiers, price, typical, method: ft.method, recent, mempool: mp ? { count: mp.count, vsize: mp.vsize } : null, rateSeries: rs, daily };
    const std = ft.tiers.find((t) => t.name.includes('Standard'));
    const costUsd = std && price ? fmtUsd(((std.rate * typical[0].vb) / LITOSHI) * price) : null;
    const faq: Faq[] = [
      [`How much does it cost to send ${COIN.ticker}?`, std ? `About ${((std.rate * typical[0].vb) / LITOSHI).toLocaleString('en-US', { maximumFractionDigits: 8 })} ${COIN.ticker}${costUsd ? ` (${costUsd})` : ''} for a typical ${typical[0].vb}-vbyte payment right now. The fee depends on the transaction's size in bytes, not on the amount sent.` : 'Fee estimates are unavailable right now.'],
      ['Why does a bigger amount not cost more?', 'Fees pay for block space. Sending 1 coin or 1 million costs the same if the transaction has the same number of inputs and outputs. Wallets that combine many small coins pay more because each input adds bytes.'],
      ['What is a fee rate?', `The fee divided by the transaction's virtual size, in ${baseUnit()} per vbyte. 1 ${COIN.ticker} = 100,000,000 ${baseUnit()}.`],
      [isDoge() ? 'Why are Dogecoin fees in koinu so large?' : 'Why is my Litecoin fee so low?', isDoge() ? 'A koinu is a hundred-millionth of a DOGE, and a DOGE is worth only cents, so fee rates look large in koinu while the real cost of a payment stays a fraction of a cent.' : 'Litecoin blocks come every 2.5 minutes and are rarely full, so the market rate is usually near the relay floor.'],
    ];
    return page(c, `${COIN.name} Fees Today: ${COIN.ticker} Transaction Fee Estimates`, <FeesPage d={d} faq={faq} />, {
      description: `Current ${COIN.name} transaction fees: ${std ? `${num(std.rate)} ${COIN.small}/vB, ${costUsd ?? ''} for a typical payment` : 'live fee estimates'}, what each transaction type costs in ${COIN.ticker} and USD, and fee history.`,
      jsonld: [faqLd(faq)],
      crumbs: crumbs('Fees', '/fees'),
    });
  });

  app.get('/convert', async (c) => {
    const [price, hist] = await Promise.all([priceNow(c), statsHistory(c.env.DB)]);
    const q = c.req.query();
    const amountQ = Number(q.amount);
    const dir = q.dir === 'to-coin' ? 'to-coin' : 'to-usd';
    const unit = q.unit === 'base' ? 'base' : 'coin';
    const has = Object.keys(q).length > 0;
    return page(
      c,
      `${COIN.ticker} to USD Converter: ${COIN.name} Price Calculator`,
      withScript(<ConvertPage d={{ price, priceAt: now(), change24h: change24h(hist, 'p', price), amounts: CONVERT_AMOUNTS[COIN.id], amount: Number.isFinite(amountQ) && amountQ >= 0 ? amountQ : undefined, dir, unit }} />),
      {
        description: `Convert ${COIN.name} to US dollars: 1 ${COIN.ticker} = ${fmtUsd(price)}. Calculator for ${COIN.ticker} to USD, USD to ${COIN.ticker} and ${baseUnit()}, plus a table of common amounts.`,
        noindex: has,
        crumbs: crumbs('Converter', '/convert'),
      },
    );
  });

  app.get('/convert/:slug', async (c) => {
    const slug = c.req.param('slug');
    const amount = parseConvertSlug(slug, COIN.ticker);
    if (amount === null || amount > 1e12) return c.notFound();
    const canon = `${amountSlug(amount)}-${COIN.ticker.toLowerCase()}-to-usd`;
    if (canon !== slug) return c.redirect(`/convert/${canon}`, 301);
    const list = CONVERT_AMOUNTS[COIN.id];
    const i = list.indexOf(amount);
    const ctx = c.executionCtx;
    const [price, hist, stats, agg, fees] = await Promise.all([
      priceNow(c),
      statsHistory(c.env.DB),
      getStats(c.env, ctx),
      c.env.DB.prepare('SELECT COUNT(*) AS n, MIN(balance) AS cutoff, COALESCE(SUM(balance >= ?), 0) AS k FROM rich_list').bind(amount * LITOSHI).first<{ n: number; cutoff: number; k: number }>().catch(() => null),
      (isDoge() ? dogeRecentBlocks(ctx).then(feesFromBlocks) : chain.fees(ctx)).catch(() => null),
    ]);
    const capped = !!agg && agg.n >= 1_000 && amount * LITOSHI <= agg.cutoff;
    const week = hist.filter((p) => p.t >= now() - 7 * 86400 && p.p > 0).map((p) => [p.t, p.p] as [number, number]);
    if (price) week.push([now(), price]);
    const d = {
      amount,
      price,
      priceAt: now(),
      change24h: change24h(hist, 'p', price),
      supply: await supplyCoins(c.env, stats),
      holders: agg ? { atLeast: capped ? agg.n : agg.k, capped, cutoff: agg.cutoff / LITOSHI } : null,
      rank: agg && !capped ? agg.k + 1 : null,
      typicalFee: fees ? (fees.halfHourFee * TYPICAL_VB[COIN.id]) / LITOSHI : null,
      prev: i > 0 ? list[i - 1] : i < 0 ? (list.filter((x) => x < amount).pop() ?? null) : null,
      next: i >= 0 && i < list.length - 1 ? list[i + 1] : i < 0 ? (list.find((x) => x > amount) ?? null) : null,
      week,
    };
    const a = fmtAmount(amount);
    return page(c, `${a} ${COIN.ticker} to USD: ${a} ${COIN.name} in US Dollars`, <ConvertAmountPage d={d} />, {
      description: `${a} ${COIN.ticker} is worth ${fmtUsd(amount * price)} at ${fmtUsd(price)} per ${COIN.ticker}. ${a} ${COIN.ticker} in ${baseUnit()}, its share of supply and how many addresses hold that much.`,
      noindex: i < 0,
      crumbs: [...crumbs('Converter', '/convert'), [`${a} ${COIN.ticker}`, `/${COIN.id}/convert/${canon}`]],
    });
  });

  // ---- Dogecoin mining, pools, graphs (Litecoin falls through to index.tsx) ----

  app.get('/mining', async (c: C, next: Next) => {
    if (!isDoge()) return next();
    const ctx = c.executionCtx;
    const [stats, rows, pools, blocks, price] = await Promise.all([getStats(c.env, ctx), dailyRows(c.env.DB, 90), poolTotals(c.env.DB, 7), chain.blocks(undefined, ctx).catch(() => [] as Block[]), priceNow(c)]);
    const fees = blocks.map((b) => b.extras?.totalFees).filter((x): x is number => typeof x === 'number');
    const last = rows.filter((r) => r.hashrate).pop();
    return page(
      c,
      'Dogecoin Mining: Hashrate, Difficulty and Pools',
      <DogeMiningPage d={{ hashrate: stats?.hashrate || last?.hashrate || 0, difficulty: stats?.difficulty || last?.difficulty || 0, blockSeconds: blockSecondsFrom(rows), avgFees: fees.length ? fees.reduce((a, b) => a + b, 0) / fees.length : null, price, pools, blocks, daily: rows }} />,
      { description: 'Dogecoin mining: current hashrate and difficulty, block time, miner revenue, mining pool shares and how merge mining with Litecoin works.', crumbs: crumbs('Mining', '/mining') },
    );
  });

  app.get('/mining/pools', async (c: C, next: Next) => {
    if (!isDoge()) return next();
    const r = c.req.query('range');
    const range = (POOL_RANGES as readonly string[]).includes(r ?? '') ? r! : '7d';
    const pools = await poolTotals(c.env.DB, POOL_RANGE_DAYS[range]);
    return page(c, 'Dogecoin Mining Pools', <DogePoolsPage range={range} pools={pools} />, {
      description: 'Dogecoin mining pools ranked by blocks found: F2Pool, AntPool, ViaBTC, LitecoinPool.org and the rest, with share of blocks over 7 days to a year.',
      noindex: range !== '7d',
      crumbs: crumbs('Mining pools', '/mining/pools'),
    });
  });

  app.get('/mining/pool/:slug', async (c: C, next: Next) => (isDoge() ? c.redirect('/mining/pools', 302) : next()));

  // One path per chart (/graphs/hashrate), like Litecoin; /graphs shows the first chart.
  const dogeGraph = async (c: C, id: string | undefined) => {
    const g = DAILY_GRAPHS.find((x) => x.id === id) ?? DAILY_GRAPHS[0];
    const rq = c.req.query('range');
    const range = (DAILY_RANGES as readonly string[]).includes(rq ?? '') ? rq! : '1y';
    const rows = await dailyRows(c.env.DB, DAILY_RANGE_DAYS[range]);
    const path = id ? `/graphs/${g.id}` : '/graphs';
    return page(c, id ? `${COIN.name} ${g.name} Chart: Daily History` : `${COIN.name} Charts: Price, Transactions, Hashrate and Supply`, <DailyGraphsPage chart={g.id} range={range} rows={rows} />, {
      description: id
        ? `${COIN.name} ${g.name.toLowerCase()} history: ${g.text} Free daily history with 90 day, 1 year and full ranges.`
        : `Free ${COIN.name} charts computed from the chain: daily price, transactions, transfer volume, fees, hashrate, difficulty and supply.`,
      noindex: range !== '1y',
      canonical: path,
      crumbs: id ? [...crumbs('Charts', '/graphs'), [g.name, `/graphs/${g.id}`]] : crumbs('Charts', '/graphs'),
    });
  };

  app.get('/graphs', async (c: C, next: Next) => {
    if (!isDoge()) return next();
    const old = DAILY_GRAPHS.find((g) => g.id === c.req.query('chart'));
    if (old) {
      const r = c.req.query('range');
      return c.redirect(`/graphs/${old.id}${r && r !== '1y' && (DAILY_RANGES as readonly string[]).includes(r) ? `?range=${r}` : ''}`, 301);
    }
    return dogeGraph(c, undefined);
  });

  app.get('/graphs/:chart', async (c: C, next: Next) => {
    if (!isDoge()) return next();
    const id = c.req.param('chart');
    if (!DAILY_GRAPHS.some((g) => g.id === id)) return c.notFound();
    return dogeGraph(c, id);
  });

  // ---- tools ----

  app.get('/tools', (c) =>
    page(c, `${COIN.name} Tools: Decode, Broadcast and Convert Transactions`, <ToolsPage />, {
      description: `Free ${COIN.name} tools: decode a raw transaction, broadcast a signed transaction, convert ${COIN.ticker} to USD and check fees.`,
      crumbs: crumbs('Tools', '/tools'),
    }),
  );

  const verifyMeta = () => ({ description: `Verify a signed ${COIN.name} message: check that a message was signed by the owner of a ${COIN.ticker} address. Works with ${COIN.name} Core and Electrum-style signatures. Nothing is stored.`, crumbs: crumbs('Verify message', '/tools/verify-message') });

  app.get('/tools/verify-message', (c) => page(c, `Verify a Signed ${COIN.name} Message`, <VerifyMessagePage v={{ address: '', message: '', signature: '' }} />, verifyMeta()));

  app.post('/tools/verify-message', async (c) => {
    const form = await c.req.parseBody();
    const v: VerifyView = { address: String(form.address ?? '').trim().slice(0, 120), message: String(form.message ?? '').slice(0, 10_000), signature: String(form.signature ?? '').trim().slice(0, 200) };
    v.result = await verifyMessage(v.address, v.message, v.signature, COIN.id);
    return page(c, `Verify a Signed ${COIN.name} Message`, <VerifyMessagePage v={v} />, { ...verifyMeta(), noindex: true }, v.result.ok ? 200 : 400);
  });

  const decodeMeta = () => ({ description: `Decode a raw ${COIN.name} transaction from hex: inputs, outputs, addresses, amounts, size, fee and scripts. Nothing is stored or broadcast.`, crumbs: crumbs('Decode transaction', '/tools/decode-tx') });

  app.get('/tools/decode-tx', async (c) => page(c, `Decode a Raw ${COIN.name} Transaction`, <DecodeTxPage v={{ hex: '' }} price={0} />, decodeMeta()));

  app.post('/tools/decode-tx', async (c) => {
    const form = await c.req.parseBody();
    const hex = String(form.hex ?? '').trim().replace(/\s+/g, '');
    const v: DecodeView = { hex };
    let status = 200;
    try {
      v.tx = await decodeTx(hex, COIN.id);
    } catch (e) {
      v.error = e instanceof DecodeError ? e.message : 'That could not be decoded as a transaction.';
      status = 400;
    }
    let price = 0;
    if (v.tx) {
      const tx = v.tx;
      const ctx = c.executionCtx;
      const allowed = await rateLimit(c.env.DB, 'decode:' + (await clientHash(c.req.raw, c.env)), 60, 3600);
      price = await priceNow(c);
      if (!allowed) v.lookupNote = 'Input lookups are paused for your connection (too many decodes this hour). The decode itself is complete.';
      else {
        const lookups = tx.inputs.filter((i) => !i.coinbase).slice(0, 20);
        const known = await chain
          .tx(tx.txid, ctx)
          .then(() => true)
          .catch(() => false);
        v.onChain = known;
        const prev = new Map<string, Awaited<ReturnType<typeof chain.tx>> | null>();
        const ids = [...new Set(lookups.map((i) => i.txid))];
        for (let k = 0; k < ids.length; k += 4) {
          await Promise.all(
            ids.slice(k, k + 4).map(async (id) => {
              prev.set(id, await chain.tx(id, ctx).catch((e) => (e instanceof NotFound ? null : undefined as never)));
            }),
          );
        }
        v.prevouts = tx.inputs.map((i, n) => {
          if (i.coinbase || n >= 20) return undefined;
          const t = prev.get(i.txid);
          if (t === undefined) return undefined;
          if (t === null) return null;
          const o = t.vout[i.vout];
          return o ? { address: o.scriptpubkey_address ?? null, value: o.value } : null;
        });
        if (tx.inputs.length > 20) v.lookupNote = 'Only the first 20 inputs were looked up, so the fee is not shown.';
        else if (v.prevouts.some((p) => p === null)) v.lookupNote = 'Some spent outputs were not found on chain (the parent may be unconfirmed or on another chain), so the fee is unknown.';
      }
    }
    return page(c, `Decode a Raw ${COIN.name} Transaction`, <DecodeTxPage v={v} price={price} />, { ...decodeMeta(), noindex: true }, status);
  });

  // ---- rich list distribution ----

  app.get('/rich-list/distribution', async (c) => {
    const d = await distData(c);
    const faq = distFaq(d);
    // Fixed title (the question people search), whatever today's data says.
    return page(c, `${COIN.name} Wealth Distribution: How Many ${COIN.ticker} Holders Have ${fmtAmount(isDoge() ? 1e6 : 1000)}+`, <DistributionPage d={d} faq={faq} />, {
      description: `${COIN.name} distribution by balance: how many addresses hold ${d.tiers.slice(1, 4).map((t) => fmtAmount(t.min)).join(', ')} ${COIN.ticker} or more, the share held by the top 10, 100 and 1,000, and how concentration has changed.`,
      jsonld: [faqLd(faq)],
      crumbs: [...crumbs('Rich list', '/rich-list'), ['Distribution', `/${COIN.id}/rich-list/distribution`]],
    });
  });

  // ---- daily whale archive ----

  app.get('/whales/archive', async (c) => {
    const [days, from] = await Promise.all([whaleDays(c.env.DB, 120), coveredFrom(c.env.DB)]);
    const price = (await getStats(c.env, c.executionCtx))?.price_usd ?? 0;
    return page(c, `${COIN.name} Whale Transfers by Day: Archive`, <WhaleArchivePage days={days} price={price} from={from} />, {
      description: `Daily archive of large ${COIN.name} transfers (${num(whaleMin())}+ ${COIN.ticker}): count, volume, the largest transfer and exchange inflow and outflow for each day.`,
      crumbs: [...crumbs('Whale alert', '/whales'), ['Archive', `/${COIN.id}/whales/archive`]],
    });
  });

  app.get('/whales/:date', async (c: C, next: Next) => {
    const d = c.req.param('date') ?? '';
    if (!DAY_RE.test(d)) return next();
    const t0 = Date.parse(d + 'T00:00:00Z') / 1000;
    const today = day(now());
    if (!Number.isFinite(t0) || day(t0) !== d || d > today) return c.notFound();
    const [rows, from, days] = await Promise.all([whalesOnDay(c.env.DB, d), coveredFrom(c.env.DB), whaleDays(c.env.DB, 120)]);
    // Before the index started: unknown, not quiet.
    if (!rows.length && (from === null || t0 + 86400 <= from)) return c.notFound();
    const price = (await getStats(c.env, c.executionCtx))?.price_usd ?? 0;
    const labels = await labelsFor(c.env.DB, rows.flatMap((r) => [r.from_addr ?? '', r.to_addr ?? '']).filter(Boolean));
    const list = days.map((x) => x.day);
    const prev = list.find((x) => x < d) ?? null;
    const nextDay = [...list].reverse().find((x) => x > d) ?? null;
    const summary = whaleSummary(d, rows, price);
    const when = new Date(t0 * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
    return page(c, `${COIN.name} Whale Transfers on ${when}`, <WhaleDayPage day={d} rows={rows} labels={labels} price={price} prev={prev} next={nextDay} today={d === today} summary={summary} />, {
      description: summary.slice(0, 300),
      noindex: !rows.length,
      crumbs: [...crumbs('Whale alert', '/whales'), ['Archive', `/${COIN.id}/whales/archive`], [when, `/${COIN.id}/whales/${d}`]],
    });
  });
}

/** API routes: call right after the api app is created, before index.tsx's own /fees. */
export function featureApi(api: Hono<AppEnv>) {
  api.get('/fees', async (c, next) => (isDoge() ? dogeFeesJson(c as unknown as C) : next()));
}

// Sitemap entries for the pages above (src/lib/seo.ts registry).
registerPaths(['ltc', 'doge'], 'pages', ({ site }) => {
  const ticker = site === 'ltc' ? 'ltc' : 'doge';
  return [
    { path: '/halving', changefreq: 'daily' as const },
    { path: '/supply', changefreq: 'daily' as const },
    { path: '/fees', changefreq: 'hourly' as const },
    { path: '/convert', changefreq: 'daily' as const },
    ...CONVERT_AMOUNTS[site as 'ltc' | 'doge'].map((a) => ({ path: `/convert/${amountSlug(a)}-${ticker}-to-usd`, changefreq: 'daily' as const })),
    { path: '/tools', changefreq: 'monthly' as const },
    { path: '/tools/decode-tx', changefreq: 'monthly' as const },
    { path: '/tools/verify-message', changefreq: 'monthly' as const },
    { path: '/rich-list/distribution', changefreq: 'daily' as const },
    { path: '/whales/archive', changefreq: 'daily' as const },
    ...(site === 'doge'
      ? [{ path: '/mining', changefreq: 'hourly' as const }, { path: '/mining/pools', changefreq: 'daily' as const }, { path: '/graphs', changefreq: 'daily' as const }, ...DAILY_GRAPHS.map((g) => ({ path: `/graphs/${g.id}`, changefreq: 'daily' as const }))]
      : []),
  ];
});

// One page per UTC day with stored whale transfers (empty days are noindex and left out).
registerPaths(['ltc', 'doge'], 'daily', async ({ db }) => {
  if (!db) return [];
  const days = await whaleDays(db, 400);
  return days.filter((d) => d.n > 0).map((d) => ({ path: `/whales/${d.day}`, lastmod: d.day, changefreq: 'weekly' as const }));
});

export { edgeCached };
