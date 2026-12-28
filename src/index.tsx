import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import type { Child } from 'hono/jsx';
import type { AppEnv, Env, Label, RichRow } from './lib/types';
import { CATEGORIES } from './lib/types';
import { broadcastTx, chain, NotFound, setBlockbooks, setBlockchairKey, setSoChainKey, type Tx } from './lib/chain';
import { accessHeaders } from './lib/access';
import { C as COIN, setCoin } from './lib/coin';
import { LTC_MAX_SUPPLY } from './lib/econ';
import { classify, isAddress, isTxid, normalizeAddress } from './lib/address';
import { getStats, runScheduled, refreshRichList, refreshDeep, enrichAddresses, refreshStats } from './lib/jobs';
import { mweb, sumBuckets } from './lib/mweb';
import { flowCoverage, flowsForAddresses, indexMweb, largestFlows, topCounterparties } from './lib/mwebflow';
import { MwebBlockSection, MwebBlocksPage, MwebKernelPage, MwebOutputPage, MwebPage } from './views/mweb';
import { kvGet } from './lib/kv';
import { statsHistory } from './lib/history';
import { computed, etaFor, MINING_RANGES, pickRange, poolHistory, setSpaceDb, space, STAT_RANGES, warmCharts } from './lib/space';
import { BlockFeesSection, BroadcastPage, GRAPHS, GRAPH_SEO, graphBody, GraphsIndexPage, GraphsPage, MiningPage, NetMempoolPage, PoolPage, projectedFees, PoolsPage, TxNetworkCard, type GraphId } from './views/network';
import { allLabelsForAddress, clientHash, labelsFor, myVotes, rateLimit, submitLabel, verifyTurnstile, vote, HIDE_SCORE } from './lib/labels';
import { day, LITOSHI } from './lib/format';
import { Layout, type PageMeta } from './views/layout';
import { LIMITS, limitsFor } from './lib/billing';
import { SITES, type SiteId } from './lib/sites';
import { SiteAbout } from './views/soon';
import { whaleRoutes } from './whales-routes';
import { entityFlows, entityName, listWhales, relabelWhales, scanWhales } from './lib/whales';
import { featureApi, featurePages } from './features';
import { syncDaily } from './lib/daily';
import { EntityPage } from './views/features';
import { MwebFlowsCard } from './views/mweb';
import { revenueRoutes } from './revenue-routes';
import { promoFor } from './lib/promo';
import { PromoRow, ShareRank, SponsorSlot, BuySwap } from './views/revenue';
import { topPct } from './embeds';
import { WhaleMovesCard } from './views/whales';
import { NotFoundCard, RetryCard } from './views/ui';
import { logEvent, requestId } from './lib/health';
import { b58ChecksumOk } from './esplora/source';
import { addressDescription, addressIndexable, blockIndexable, datasetLd, FINAL_CONFIRMATIONS, IMMUTABLE_HINT, organizationLd, txIndexable, websiteLd } from './lib/seo';
import { WHALE_MIN } from './lib/whales';
import { mwebHint } from './lib/chain';
import { guideRoute } from './views/learn';
import {
  AddressPage,
  AdminPage,
  ApiPage,
  BlockPage,
  BlocksPage,
  HomePage,
  LabelsPage,
  MempoolPage,
  MessagePage,
  NewLabelPage,
  RichListPage,
  SearchPage,
  TxPage,
} from './views/pages';

const app = new Hono<AppEnv>();
type C = Context<AppEnv>;

function useEnv(env: Env) {
  setCoin(env.CHAIN);
  setSoChainKey(env.SOCHAIN_KEY);
  setBlockchairKey(env.BLOCKCHAIR_KEY);
  setBlockbooks({ ltc: env.BLOCKBOOK_LTC, doge: env.BLOCKBOOK_DOGE }, accessHeaders(env));
  setSpaceDb(env.DB);
}
app.use('*', async (c, next) => {
  useEnv(c.env);
  await next();
});

/** Marks a deeply confirmed tx or block page as final, so the edge keeps it a week (src/lib/seo.ts edgeObject). */
function final(isFinal: boolean, res: Response): Response {
  if (isFinal && res.status === 200) res.headers.set(IMMUTABLE_HINT, 'immutable');
  return res;
}

function page(c: C, title: string, body: Child, opts: Partial<PageMeta> = {}, status = 200) {
  const meta: PageMeta = {
    title,
    path: new URL(c.req.url).pathname,
    site: c.env.SITE_NAME,
    siteUrl: c.env.SITE_URL,
    brand: c.env.HUB_NAME,
    rootUrl: c.env.ROOT_URL,
    donate: { ltc: c.env.DONATE_LTC, doge: c.env.DONATE_DOGE },
    sister: c.env.SISTER_URL && c.env.SISTER_NAME ? { name: c.env.SISTER_NAME, url: c.env.SISTER_URL } : null,
    coins: c.env.COIN_LINKS ?? null,
    ...opts,
  };
  // Without the doctype browsers fall back to quirks mode (forms gain a 1em bottom margin, etc).
  return c.html('<!doctype html>' + String(<Layout meta={meta}>{body}</Layout>), status as 200);
}

const ts = () => Math.floor(Date.now() / 1000);

// Halving, supply, fees, converters, tools, distribution, whale archive and the Dogecoin mining and
// chart pages (src/features.tsx). Registered first so the Dogecoin handlers answer before the
// Litecoin-only routes below.
featurePages(app, page);

// ---------- data helpers ----------

async function richRows(env: Env, where = '', binds: unknown[] = [], limit = 100, offset = 0): Promise<RichRow[]> {
  const t = ts();
  const d1 = day(t - 86400), d7 = day(t - 7 * 86400), d30 = day(t - 30 * 86400);
  const { results } = await env.DB.prepare(
    `SELECT r.rank, r.address, r.balance, r.updated_at, i.tx_count, i.last_active, i.first_seen,
       (SELECT balance FROM rich_daily WHERE address = r.address AND day <= ? ORDER BY day DESC LIMIT 1) AS d1,
       (SELECT balance FROM rich_daily WHERE address = r.address AND day <= ? ORDER BY day DESC LIMIT 1) AS d7,
       (SELECT balance FROM rich_daily WHERE address = r.address AND day <= ? ORDER BY day DESC LIMIT 1) AS d30
     FROM rich_list r LEFT JOIN address_info i ON i.address = r.address
     ${where} ORDER BY r.rank LIMIT ? OFFSET ?`,
  )
    .bind(d1, d7, d30, ...binds, limit, offset)
    .all<RichRow>();
  return results;
}

function filterSql(f: string): { where: string; binds: unknown[] } {
  const visible = `SELECT address FROM labels WHERE status != 'hidden' AND score > ${HIDE_SCORE}`;
  switch (f) {
    case 'labelled':
      return { where: `WHERE r.address IN (${visible} AND category != 'cluster')`, binds: [] };
    case 'unlabelled':
      return { where: `WHERE r.address NOT IN (${visible} AND category != 'cluster')`, binds: [] };
    case 'dormant':
      return { where: 'WHERE i.last_active IS NOT NULL AND i.last_active < ?', binds: [ts() - 365 * 86400] };
    case 'movers':
      return {
        where: `WHERE r.balance != COALESCE((SELECT balance FROM rich_daily WHERE address = r.address AND day <= ? ORDER BY day DESC LIMIT 1), r.balance)`,
        binds: [day(ts() - 7 * 86400)],
      };
    default:
      if (CATEGORIES[f]) return { where: `WHERE r.address IN (${visible} AND category = ?)`, binds: [f] };
      return { where: '', binds: [] };
  }
}

async function richMeta(env: Env) {
  return (await kvGet<{ source: string; at: number; count: number; top?: number }>(env.DB, 'richlist:meta'))?.v ?? null;
}

async function ensureRichList(c: C) {
  // First boot: no rich list yet, build it inline so the first visitor sees data.
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM rich_list').first<{ n: number }>();
  if (!n?.n) {
    try {
      await refreshRichList(c.env);
    } catch (e) {
      console.error('inline richlist failed', String(e));
    }
  }
}

const DIST_SQL = `SELECT COALESCE(TOTAL(CASE WHEN rank <= 10 THEN balance END), 0) AS top10,
  COALESCE(TOTAL(CASE WHEN rank <= 100 THEN balance END), 0) AS top100,
  COALESCE(TOTAL(CASE WHEN rank <= 1000 THEN balance END), 0) AS top1000,
  COALESCE(TOTAL(balance), 0) AS top10000, COUNT(*) AS n FROM rich_list`;
type Dist = { top10: number; top100: number; top1000: number; top10000: number; n: number };
const NO_DIST: Dist = { top10: 0, top100: 0, top1000: 0, top10000: 0, n: 0 };

/** Coins held in MWEB (Litecoin only), or null when unknown. */
async function mwebBalance(c: C): Promise<number | null> {
  if (COIN.id !== 'ltc') return null;
  return mweb
    .supply(c.executionCtx)
    .then((s) => s.currentLitoshi)
    .catch(() => null);
}

function ioAddresses(txs: Tx[]): string[] {
  const out: string[] = [];
  for (const t of txs) {
    for (const i of t.vin) if (i.prevout?.scriptpubkey_address) out.push(i.prevout.scriptpubkey_address);
    for (const o of t.vout) if (o.scriptpubkey_address) out.push(o.scriptpubkey_address);
  }
  return out;
}

/** Daily total held by the top 100, last 8 days (for the home sparkline). Cached: it scans rich_daily. */
function top100Series(c: C): Promise<number[]> {
  return computed(`top100:${COIN.id}`, 3600, c.executionCtx, async () => {
    const { results } = await c.env.DB.prepare('SELECT day, TOTAL(balance) AS b FROM rich_daily WHERE day >= ? AND rank <= 100 GROUP BY day ORDER BY day')
      .bind(day(ts() - 8 * 86400))
      .all<{ day: string; b: number }>();
    return results.map((r) => r.b);
  }).catch(() => []);
}

// ---------- pages ----------

app.get('/', async (c) => {
  await ensureRichList(c);
  const [stats, rows, blocks, dist, recent, meta, mw, whales] = await Promise.all([
    getStats(c.env, c.executionCtx),
    richRows(c.env, '', [], 25),
    chain.blocks(undefined, c.executionCtx).catch(() => []),
    c.env.DB.prepare(DIST_SQL).first<Dist>(),
    c.env.DB.prepare(`SELECT * FROM labels WHERE source IN ('community','admin') AND status != 'hidden' AND score > ? ORDER BY created_at DESC LIMIT 8`)
      .bind(HIDE_SCORE)
      .all<Label>(),
    richMeta(c.env),
    mwebBalance(c),
    listWhales(c.env.DB, { limit: 6 }).catch(() => []),
  ]);
  const promo = await promoFor(c.env.HUB_DB, COIN.id as SiteId);
  const [fees, diff, price, pending, hist, top100] = await Promise.all([
    COIN.id === 'ltc' ? chain.fees(c.executionCtx).catch(() => null) : null,
    COIN.id === 'ltc' ? space.diffAdj(c.executionCtx).catch(() => null) : null,
    COIN.id === 'ltc' ? chain.prices(c.executionCtx).then((p) => p.USD).catch(() => 0) : 0,
    COIN.id === 'ltc' ? space.mempoolBlocks(c.executionCtx).catch(() => []) : [],
    statsHistory(c.env.DB),
    top100Series(c),
  ]);
  const labels = await labelsFor(c.env.DB, [...rows.map((r) => r.address), ...whales.flatMap((w) => [w.from_addr ?? '', w.to_addr ?? ''])]);
  return page(
    c,
    `${COIN.name} Explorer and Rich List`,
    <HomePage stats={stats} rows={rows} labels={labels} blocks={blocks} dist={dist ?? NO_DIST} recentLabels={recent.results} meta={meta} mweb={mw} network={fees || diff ? { fees: fees ? projectedFees(fees, pending) : null, diff, price } : null} whales={<WhaleMovesCard rows={whales} labels={labels} price={stats?.price_usd ?? 0} />} hist={hist} top100={top100} pending={pending} promo={<PromoRow site={COIN.id as SiteId} sponsor={promo.sponsor} links={promo.affiliates} />} />,
    {
      description: `${COIN.name} (${COIN.ticker}) block explorer and rich list: the top 10,000 ${COIN.ticker} addresses with owner labels, balance changes${COIN.id === 'ltc' ? ', MWEB activity' : ''}, live blocks and a free API.`,
      jsonld: [
        websiteLd(SITES[COIN.id as SiteId].name, c.env.SITE_URL, SITES[COIN.id as SiteId].tagline),
        organizationLd(SITES[COIN.id as SiteId].name, c.env.SITE_URL, `${c.env.SITE_URL}/icon-${COIN.id}-512.png`),
      ],
    },
  );
});

app.get('/rich-list', async (c) => {
  await ensureRichList(c);
  const jump = Number(c.req.query('rank'));
  if (jump >= 1) return c.redirect(`/rich-list?page=${Math.ceil(Math.min(jump, 10_000) / 100)}#r${Math.floor(Math.min(jump, 10_000))}`);
  const pageNo = Math.max(1, Math.min(100, Number(c.req.query('page')) || 1));
  const filter = c.req.query('filter') ?? '';
  const { where, binds } = filterSql(filter);
  const w = COIN.whale; // band edges scale with the coin
  const edges = [w * 10, w, w / 10, w / 100, w / 1000];
  const [rows, total, stats, meta, byCat, dist, bands, mw] = await Promise.all([
    richRows(c.env, where, binds, 100, (pageNo - 1) * 100),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM rich_list r LEFT JOIN address_info i ON i.address = r.address ${where}`)
      .bind(...binds)
      .first<{ n: number }>(),
    getStats(c.env, c.executionCtx),
    richMeta(c.env),
    c.env.DB.prepare(
      `SELECT l.category, COUNT(DISTINCT r.address) AS n, TOTAL(r.balance) AS bal FROM rich_list r
       JOIN (SELECT address, category FROM labels WHERE status != 'hidden' AND score > ? AND category != 'cluster' GROUP BY address) l ON l.address = r.address
       GROUP BY l.category ORDER BY bal DESC`,
    )
      .bind(HIDE_SCORE)
      .all<{ category: string; n: number; bal: number }>(),
    pageNo === 1 && !filter ? c.env.DB.prepare(DIST_SQL).first<Dist>() : Promise.resolve(null),
    pageNo === 1 && !filter
      ? c.env.DB.prepare(
          `SELECT ${edges.map((e, i) => `COALESCE(SUM(balance >= ${e * LITOSHI}${i ? ` AND balance < ${edges[i - 1] * LITOSHI}` : ''}), 0) AS n${i}, COALESCE(TOTAL(CASE WHEN balance >= ${e * LITOSHI}${i ? ` AND balance < ${edges[i - 1] * LITOSHI}` : ''} THEN balance END), 0) AS b${i}`).join(', ')},
             COALESCE(SUM(balance < ${edges[edges.length - 1] * LITOSHI}), 0) AS nx, COALESCE(TOTAL(CASE WHEN balance < ${edges[edges.length - 1] * LITOSHI} THEN balance END), 0) AS bx
           FROM rich_list`,
        ).first<Record<string, number>>()
      : Promise.resolve(null),
    filter ? Promise.resolve(null) : mwebBalance(c),
  ]);
  const labels = await labelsFor(c.env.DB, rows.map((r) => r.address));
  const pages = Math.max(1, Math.ceil((total?.n ?? 0) / 100));
  const distView =
    dist && bands
      ? {
          tiers: [10, 100, 1000, 10000].filter((n) => n <= Math.max(dist.n, 10)).map((n) => ({ n: Math.min(n, dist.n), bal: n === 10 ? dist.top10 : n === 100 ? dist.top100 : n === 1000 ? dist.top1000 : dist.top10000 })),
          bands: [
            ...edges.map((e, i) => ({ min: e, max: i ? edges[i - 1] : null, n: bands[`n${i}`], bal: bands[`b${i}`] })),
            ...(bands.nx ? [{ min: 0, max: edges[edges.length - 1], n: bands.nx, bal: bands.bx }] : []),
          ].filter((b) => b.n > 0),
        }
      : null;
  const count = meta?.count ?? total?.n ?? 1000;
  return page(
    c,
    pageNo > 1 ? `${COIN.name} rich list, page ${pageNo}` : `${COIN.name} Rich List: Top ${count.toLocaleString('en-US')} ${COIN.ticker} Addresses`,
    <RichListPage rows={rows} labels={labels} stats={stats} page={pageNo} pages={pages} filter={filter} total={total?.n ?? 0} meta={meta} byCategory={byCat.results} dist={distView} mweb={mw} />,
    {
      description:
        pageNo > 1
          ? `${COIN.name} rich list page ${pageNo}: ${COIN.ticker} addresses ranked ${((pageNo - 1) * 100 + 1).toLocaleString('en-US')} to ${(pageNo * 100).toLocaleString('en-US')} by balance, with owner labels and 24h, 7d and 30d changes.`
          : `${COIN.name} rich list: the ${count.toLocaleString('en-US')} largest ${COIN.ticker} addresses ranked by balance, with owner labels (exchanges, funds, whales), wealth distribution and 24h, 7d and 30d changes.`,
      noindex: pageNo > 10 || !!filter,
      canonical: pageNo > 1 && !filter ? `/rich-list?page=${pageNo}` : '/rich-list',
      jsonld:
        pageNo === 1 && !filter
          ? [
              datasetLd({
                name: `${COIN.name} rich list: top ${count.toLocaleString('en-US')} ${COIN.ticker} addresses`,
                description: `The ${count.toLocaleString('en-US')} largest ${COIN.name} (${COIN.ticker}) addresses ranked by balance, with community owner labels, transaction counts and daily balance snapshots for 24h, 7d and 30d changes.`,
                url: `${c.env.SITE_URL}/rich-list`,
                keywords: [COIN.name, COIN.ticker, 'rich list', 'top addresses', 'wealth distribution'],
                modified: meta?.at ?? null,
                download: [{ url: `${c.env.SITE_URL}/rich-list.csv`, format: 'text/csv' }, { url: `${c.env.SITE_URL}/api/v1/richlist`, format: 'application/json' }],
              }),
            ]
          : undefined,
      crumbs: [['Home', '/'], [COIN.name, `/${COIN.id}`], ['Rich list', `/${COIN.id}/rich-list`]],
    },
  );
});

app.get('/rich-list.csv', async (c) => {
  // 10,000 rows: no balance-change subqueries (the CSV does not show them), and an edge copy for 10 minutes.
  // Only the filter changes the output, so only the filter goes in the key (random query strings
  // must not force a fresh 10,000 row query).
  const filter = c.req.query('filter') ?? '';
  const key = new Request(`https://csv.internal/${COIN.id}/rich-list.csv?filter=${encodeURIComponent(filter)}`);
  const hit = await caches.default.match(key);
  if (hit) return new Response(hit.body, hit);
  const { where, binds } = filterSql(filter);
  const { results: rows } = await c.env.DB.prepare(
    `SELECT r.rank, r.address, r.balance, i.tx_count, i.last_active FROM rich_list r LEFT JOIN address_info i ON i.address = r.address ${where} ORDER BY r.rank LIMIT 10000`,
  )
    .bind(...binds)
    .all<{ rank: number; address: string; balance: number; tx_count: number | null; last_active: number | null }>();
  const labels = await labelsFor(c.env.DB, rows.map((r) => r.address));
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = [`rank,address,balance_${COIN.id},label,category,tx_count,last_active`];
  for (const r of rows) {
    const l = labels.get(r.address)?.[0];
    lines.push([r.rank, r.address, coinsExact(r.balance), esc(l?.name ?? ''), l?.category ?? '', r.tx_count ?? '', r.last_active ? new Date(r.last_active * 1000).toISOString() : ''].join(','));
  }
  const res = new Response(lines.join('\n'), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${COIN.slug}-rich-list.csv"`, 'cache-control': 'public, max-age=600' },
  });
  c.executionCtx.waitUntil(caches.default.put(key, res.clone()));
  return res;
});

/** Base units as a decimal coin string. Above 2^53 the last digits of a JS number are not exact, so those decimals are dropped. */
function coinsExact(v: number): string {
  const a = Math.abs(v);
  if (a < 2 ** 53) return (v / LITOSHI).toFixed(8);
  return (v / LITOSHI).toFixed(Math.max(0, 7 - Math.ceil(Math.log10(a / 2 ** 53))));
}

app.get('/address/:addr', async (c) => {
  const a = normalizeAddress(c.req.param('addr'));
  if (classify(a) === 'mweb') return page(c, 'MWEB address', <MessagePage title="MWEB address" body="MWEB (MimbleWimble Extension Block) addresses are private: balances and history are not visible on chain." />, {}, 200);
  // A bad base58 checksum (a typo, or a bot that lowercased the address) is a 404 without an upstream call.
  if (!isAddress(a) || !(await b58ChecksumOk(a))) return page(c, 'Not found', <MessagePage title={`Not a ${COIN.name} address`} body={`"${a}" does not look like a ${COIN.name} address.`} />, { noindex: true }, 404);
  if (a !== c.req.param('addr')) return c.redirect(`/address/${a}`, 301);
  const after = c.req.query('after');
  try {
    const [stats, txPage, tip, price, labels, rankRow, info, flows, daily, promo, netStats] = await Promise.all([
      chain.address(a, c.executionCtx),
      chain.addressTxs(a, after && /^([0-9a-f]{64}|\d{1,6})$/.test(after) ? after : undefined, c.executionCtx),
      chain.tipHeight(c.executionCtx).catch(() => 0),
      chain.prices(c.executionCtx).then((p) => p.USD).catch(() => 0),
      allLabelsForAddress(c.env.DB, a),
      c.env.DB.prepare('SELECT rank FROM rich_list WHERE address = ?').bind(a).first<{ rank: number }>(),
      c.env.DB.prepare('SELECT tx_count, last_active, first_seen FROM address_info WHERE address = ?').bind(a).first<{ tx_count: number; last_active: number; first_seen: number }>(),
      COIN.id === 'ltc' && !after ? flowsForAddresses(c.env.DB, [a], 10).catch(() => null) : Promise.resolve(null),
      after
        ? Promise.resolve([] as { day: string; balance: number }[])
        : c.env.DB.prepare('SELECT day, balance FROM rich_daily WHERE address = ? AND day >= ? ORDER BY day')
            .bind(a, day(ts() - 90 * 86400))
            .all<{ day: string; balance: number }>()
            .then((r) => r.results)
            .catch(() => [] as { day: string; balance: number }[]),
      promoFor(c.env.HUB_DB, COIN.id as SiteId),
      getStats(c.env, c.executionCtx).catch(() => null),
    ]);
    const txs = txPage.txs;
    if (!stats.chain_stats.tx_count && info?.tx_count) stats.chain_stats.tx_count = info.tx_count;
    const voter = await clientHash(c.req.raw, c.env);
    const visible = labels.filter((l) => l.score > HIDE_SCORE);
    const [ioLabels, votes] = await Promise.all([labelsFor(c.env.DB, ioAddresses(txs)), myVotes(c.env.DB, voter, visible.map((l) => l.id))]);

    // Balance history: walk confirmed txs backwards from the current confirmed balance (first page only).
    const history: [number, number][] = [];
    if (!after) {
      let b = stats.chain_stats.funded_txo_sum - stats.chain_stats.spent_txo_sum;
      const conf = txs.filter((t) => t.status.confirmed && t.status.block_time);
      for (const t of conf) {
        history.push([t.status.block_time!, b / LITOSHI]);
        let n = 0;
        for (const i of t.vin) if (i.prevout?.scriptpubkey_address === a) n -= i.prevout.value;
        for (const o of t.vout) if (o.scriptpubkey_address === a) n += o.value;
        b -= n;
      }
      if (conf.length) history.push([conf[conf.length - 1].status.block_time! - 1, b / LITOSHI]);
      history.reverse();
      // extend the line to now at the current balance
      if (history.length) history.push([ts(), (stats.chain_stats.funded_txo_sum - stats.chain_stats.spent_txo_sum) / LITOSHI]);
    }
    // The header chart covers 90 days: daily rich list snapshots when we have them, else the
    // reconstruction above clipped to the window (holding the balance that was current at its start).
    const from90 = ts() - 90 * 86400;
    let chart: [number, number][] = [];
    let chartSource: 'daily' | 'txs' = 'txs';
    // Daily snapshots win when they cover (nearly) the whole window or nothing else is known.
    const dailyFull = daily.length >= 2 && Date.parse(daily[0].day + 'T00:00:00Z') / 1000 <= from90 + 7 * 86400;
    if (daily.length >= 2 && (dailyFull || history.length <= 2)) {
      chart = daily.map((d) => [Date.parse(d.day + 'T00:00:00Z') / 1000, d.balance / LITOSHI] as [number, number]);
      chart.push([ts(), (stats.chain_stats.funded_txo_sum - stats.chain_stats.spent_txo_sum) / LITOSHI]);
      chartSource = 'daily';
    } else if (history.length > 2) {
      const before = history.filter((p) => p[0] < from90).pop();
      chart = history.filter((p) => p[0] >= from90);
      if (before) chart.unshift([from90, before[1]]);
    }
    const confirmed = txs.filter((t) => t.status.confirmed);
    const nextCursor = txPage.next && (after || stats.chain_stats.tx_count > confirmed.length) ? txPage.next : null;

    // Same BitInfoCharts cluster
    const clusters = labels.filter((l) => l.category === 'cluster' && l.entity).map((l) => l.entity!);
    let related: { address: string; balance: number | null }[] = [];
    if (clusters.length) {
      const { results } = await c.env.DB.prepare(
        `SELECT l.address, r.balance FROM labels l LEFT JOIN rich_list r ON r.address = l.address WHERE l.entity = ? AND l.address != ? LIMIT 20`,
      )
        .bind(clusters[0], a)
        .all<{ address: string; balance: number | null }>();
      related = results;
    }
    const top = visible[0]?.name;
    const owned = visible.filter((l) => l.category !== 'cluster');
    const balance = stats.chain_stats.funded_txo_sum - stats.chain_stats.spent_txo_sum;
    const indexable = !after && addressIndexable({ labelled: owned.length > 0, rank: rankRow?.rank ?? null, balance });
    return page(
      c,
      top ? `${top} (${a.slice(0, 10)}…)` : `${COIN.name} address ${a}`,
      <AddressPage
        address={a}
        stats={stats}
        txs={txs}
        labels={visible}
        ioLabels={ioLabels}
        myVotes={votes}
        rank={rankRow?.rank ?? null}
        history={chart.length > 1 ? chart : []}
        historySource={chartSource}
        tip={tip}
        price={price}
        info={info ?? null}
        nextCursor={nextCursor}
        isFirstPage={!after}
        turnstileKey={c.env.TURNSTILE_SITE_KEY}
        related={related}
        mwebFlows={flows && (flows.totals.in_n || flows.totals.out_n) ? { flows: flows.rows, totals: flows.totals, labels: ioLabels, self: a } : null}
        promo={
          <>
            {rankRow && !after ? <ShareRank site={COIN.id as SiteId} address={a} rank={rankRow.rank} topPct={topPct(rankRow.rank, netStats?.hodling_addresses || null)} /> : null}
            <SponsorSlot site={COIN.id as SiteId} sponsor={promo.sponsor} />
            <BuySwap site={COIN.id as SiteId} links={promo.affiliates} />
          </>
        }
      />,
      {
        description: addressDescription({ chain: COIN.name, ticker: COIN.ticker, address: a, label: owned[0]?.name ?? null, rank: rankRow?.rank ?? null, balanceCoins: balance / LITOSHI, txCount: stats.chain_stats.tx_count }),
        noindex: !indexable,
        crumbs: [['Home', '/'], ...(rankRow ? ([['Rich list', '/rich-list']] as [string, string][]) : []), [owned[0]?.name ?? 'Address', `/address/${a}`]],
        // Ranked addresses share their rank card (rendered at the edge); the v= tail refreshes previews when the rank moves.
        image: rankRow && !after ? `/card/${a}.png?v=${rankRow.rank}` : undefined,
      },
    );
  } catch (e) {
    if (e instanceof NotFound) return page(c, 'Not found', <MessagePage title="Address not found" body={`This does not look like a valid ${COIN.name} address. Check it for typos, or search for it instead.`} />, { noindex: true }, 404);
    throw e;
  }
});

const ltcOnly = (c: C) => (COIN.id === 'ltc' ? null : page(c, 'Not found', <MessagePage title="Not available" body={`Mining data is not available for ${COIN.name} yet.`} />, { noindex: true }, 404));

app.get('/tx/push', (c) => page(c, `Broadcast a ${COIN.name} Transaction`, <BroadcastPage />, { description: `Broadcast a signed ${COIN.name} transaction to the network. Paste the raw hex; nothing is stored.`, crumbs: [['Home', '/'], [COIN.name, `/${COIN.id}`], ['Broadcast', `/${COIN.id}/tx/push`]] }));

app.post('/tx/push', async (c) => {
  const form = await c.req.parseBody();
  const hex = String(form.hex ?? '').trim().replace(/\s+/g, '');
  if (!/^[0-9a-fA-F]{120,400000}$/.test(hex) || hex.length % 2) return page(c, 'Broadcast a transaction', <BroadcastPage hex={hex} error="That is not a raw transaction in hex." />, { noindex: true }, 400);
  if (!(await rateLimit(c.env.DB, 'push:' + (await clientHash(c.req.raw, c.env)), 20, 3600))) return page(c, 'Broadcast a transaction', <BroadcastPage hex={hex} error="Too many broadcasts from your connection. Try later." />, { noindex: true }, 429);
  const r = await broadcastTx(COIN.id, hex);
  if (r.ok) return c.redirect(`/tx/${r.txid}`, 303);
  return page(c, 'Broadcast a transaction', <BroadcastPage hex={hex} error={`Rejected: ${r.error}`} />, { noindex: true }, 400);
});

app.get('/tx/:id', async (c) => {
  const id = c.req.param('id').toLowerCase();
  if (!isTxid(id)) return page(c, 'Not found', <MessagePage title="Not a transaction id" body="Transaction ids are 64 hex characters." />, { noindex: true }, 404);
  try {
    const [tx, tip, price] = await Promise.all([chain.tx(id, c.executionCtx), chain.tipHeight(c.executionCtx).catch(() => 0), chain.prices(c.executionCtx).then((p) => p.USD).catch(() => 0)]);
    const ctx = c.executionCtx;
    const ltc = COIN.id === 'ltc';
    const [labels, firstSeen, cpfp, rbf, pblocks] = await Promise.all([
      labelsFor(c.env.DB, ioAddresses([tx])),
      ltc && !tx.status.confirmed ? space.firstSeen(id, ctx).catch(() => null) : Promise.resolve(null),
      ltc && !tx.status.confirmed ? space.cpfp(id, ctx).catch(() => null) : Promise.resolve(null),
      ltc ? space.rbf(id, ctx).catch(() => null) : Promise.resolve(null),
      ltc && !tx.status.confirmed ? space.mempoolBlocks(ctx).catch(() => []) : Promise.resolve([]),
    ]);
    const feeRate = tx.weight ? tx.fee / (tx.weight / 4) : 0;
    const extra = ltc ? (
      <TxNetworkCard confirmed={tx.status.confirmed} feeRate={feeRate} firstSeen={firstSeen} eta={tx.status.confirmed ? null : etaFor(cpfp?.effectiveFeePerVsize ?? feeRate, pblocks, COIN.blockSeconds)} cpfp={cpfp} rbf={rbf} txid={id} />
    ) : null;
    const outCoins = tx.vout.reduce((s, o) => s + (o.value ?? 0), 0) / LITOSHI;
    const labelled = [...labels.values()].some((ls) => ls.some((l) => l.category !== 'cluster'));
    const mw = ltc ? mwebHint(tx) : null;
    const indexable = txIndexable({ whale: outCoins >= WHALE_MIN[COIN.id as 'ltc' | 'doge'], labelled, mweb: !!mw });
    const when = tx.status.block_time ? new Date(tx.status.block_time * 1000).toISOString().slice(0, 10) : null;
    return final(tx.status.confirmed && tip > 0 && tip - (tx.status.block_height ?? tip) + 1 >= FINAL_CONFIRMATIONS, page(c, `Transaction ${id.slice(0, 12)}…`, <TxPage tx={tx} labels={labels} tip={tip} price={price} extra={extra} />, {
      description: `${COIN.name} transaction ${id.slice(0, 16)}…: ${outCoins.toLocaleString('en-US', { maximumFractionDigits: 8 })} ${COIN.ticker} out to ${tx.vout.length} output${tx.vout.length === 1 ? '' : 's'} from ${tx.vin.length} input${tx.vin.length === 1 ? '' : 's'}${tx.status.confirmed ? `, block ${tx.status.block_height}${when ? ` on ${when}` : ''}` : ', unconfirmed'}${mw ? ` (${mw})` : ''}.`,
      noindex: !indexable,
    }));
  } catch (e) {
    if (e instanceof NotFound) {
      // maybe it is a block hash
      try {
        // A 64-digit id can parse as a height upstream, so the block must really have this hash.
        const b = await chain.block(id, c.executionCtx);
        if (b.id === id) return c.redirect(`/block/${id}`);
      } catch {}
      if (COIN.id === 'ltc') {
        // MWEB kernel and output ids are 64 hex too
        const k = await mweb.kernel(id, c.executionCtx).catch(() => null);
        if (k?.tier1 || k?.tier3) return c.redirect(`/mweb/kernel/${id}`);
        const o = await mweb.output(id, c.executionCtx).catch(() => null);
        if (o?.output) return c.redirect(`/mweb/output/${id}`);
      }
      return page(c, 'Not found', <MessagePage title="Transaction not found" body={`No transaction with this id on ${COIN.name} mainnet.`} />, { noindex: true }, 404);
    }
    throw e;
  }
});

app.get('/block/:id', async (c) => {
  const id = c.req.param('id');
  try {
    const ps = chain.blockPageSize;
    const start = Math.max(0, Math.floor((Number(c.req.query('start')) || 0) / ps) * ps);
    const isHeight = /^\d{1,10}$/.test(id);
    // Junk ids are a 404 here, not an upstream call that answers 501 and reads as an outage.
    if (!isHeight && !/^[0-9a-fA-F]{64}$/.test(id)) throw new NotFound(id);
    const block = await chain.block(isHeight ? id : id.toLowerCase(), c.executionCtx);
    if (!isHeight && block.id !== id.toLowerCase()) throw new NotFound();
    const first = COIN.id === 'ltc' && start === 0;
    const [txs, tip, price, mb, summary, audit] = await Promise.all([
      chain.blockTxs(block.id, start, c.executionCtx),
      chain.tipHeight(c.executionCtx).catch(() => 0),
      chain.prices(c.executionCtx).then((p) => p.USD).catch(() => 0),
      first ? mweb.block(block.id, c.executionCtx).catch(() => null) : Promise.resolve(null),
      first ? space.blockSummary(block.id, c.executionCtx).catch(() => null) : Promise.resolve(null),
      first ? space.audit(block.id, c.executionCtx).catch(() => null) : Promise.resolve(null),
    ]);
    const pegoutAddrs = (mb?.hogEx?.pegoutOutputs ?? []).map((o) => o.addresses?.[0]).filter((x): x is string => !!x);
    const labels = await labelsFor(c.env.DB, [...ioAddresses(txs), ...pegoutAddrs, ...((block.extras as any)?.coinbaseAddresses ?? [])]);
    return final(tip > 0 && tip - block.height + 1 >= FINAL_CONFIRMATIONS, page(
      c,
      `Block ${block.height}`,
      <BlockPage block={block} txs={txs} labels={labels} tip={tip} price={price} start={start} pageSize={ps} extra={
        first ? (
          <>
            <BlockFeesSection b={block} summary={summary} audit={audit} labels={labels} />
            {mb ? <MwebBlockSection d={mb} labels={labels} /> : null}
          </>
        ) : null
      } />,
      {
        description: `${COIN.name} block ${block.height.toLocaleString('en-US')}: ${block.tx_count.toLocaleString('en-US')} transactions, mined ${new Date(block.timestamp * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
        noindex: start > 0 || !blockIndexable(block.timestamp),
        canonical: `/block/${block.height}`,
        crumbs: [['Home', '/'], ['Blocks', '/blocks'], [`Block ${block.height}`, `/block/${block.height}`]],
      },
    ));
  } catch (e) {
    if (e instanceof NotFound) return page(c, 'Not found', <MessagePage title="Block not found" body="No block with this height or hash." />, { noindex: true }, 404);
    throw e;
  }
});

app.get('/blocks', async (c) => {
  const fromQ = c.req.query('from');
  const from = fromQ && /^\d+$/.test(fromQ) ? Number(fromQ) : null;
  const blocks = await chain.blocks(from ?? undefined, c.executionCtx);
  return page(c, from === null ? `Latest ${COIN.name} Blocks (Live)` : `${COIN.name} blocks before #${from + 1}`, <BlocksPage blocks={blocks} from={from} />, {
    description: `Live ${COIN.name} blocks as they are mined: height, transactions, size, fees and the miner of each ${COIN.ticker} block, updating on its own.`,
    noindex: from !== null,
    crumbs: [['Home', '/'], [COIN.name, `/${COIN.id}`], ['Blocks', `/${COIN.id}/blocks`]],
  });
});

app.get('/mempool', async (c) => {
  const ctx = c.executionCtx;
  if (COIN.id !== 'ltc') {
    const [mp, recent, fees] = await Promise.all([chain.mempool(ctx), chain.mempoolRecent(ctx), chain.fees(ctx).catch(() => null)]);
    const seen = new Set<string>();
    const uniq = recent.filter((r) => (seen.has(r.txid) ? false : (seen.add(r.txid), true)));
    return page(c, `${COIN.name} mempool`, <MempoolPage mp={mp} recent={uniq} fees={fees} />);
  }
  const range = pickRange(c.req.query('range'), STAT_RANGES, '2h');
  const [mp, recent, fees, blocks, diff, stats, repl, price] = await Promise.all([
    space.mempoolInfo(ctx),
    chain.mempoolRecent(ctx).catch(() => []),
    chain.fees(ctx).catch(() => null),
    space.mempoolBlocks(ctx).catch(() => []),
    space.diffAdj(ctx).catch(() => null),
    space.stats(range, ctx).catch(() => null),
    space.replacements(ctx).catch(() => []),
    chain.prices(ctx).then((p) => p.USD).catch(() => 0),
  ]);
  const seen = new Set<string>();
  const uniq = recent.filter((r) => (seen.has(r.txid) ? false : (seen.add(r.txid), true)));
  return page(
    c,
    `${COIN.name} mempool and fees`,
    <NetMempoolPage mp={mp} fees={fees ? projectedFees(fees, blocks) : null} blocks={blocks} diff={diff} stats={stats} range={range} recent={uniq} replacements={repl} price={price} />,
    { description: `${COIN.name} fee estimates, projected blocks, mempool size by fee rate and recent replace-by-fee activity.`, noindex: range !== '2h' },
  );
});

// ---------- mining, graphs, broadcast (Litecoin) ----------


app.get('/mining', async (c) => {
  const no = ltcOnly(c);
  if (no) return no;
  const ctx = c.executionCtx;
  const [diff, pools, hr, reward, adj, blocks, price] = await Promise.all([
    space.diffAdj(ctx).catch(() => null),
    space.pools('1w', ctx).catch(() => null),
    space.hashrate('3m', ctx).catch(() => null),
    space.rewardStats(144, ctx).catch(() => null),
    space.adjustments('1y', ctx).catch(() => []),
    chain.blocks(undefined, ctx).catch(() => []),
    chain.prices(ctx).then((p) => p.USD).catch(() => 0),
  ]);
  return page(c, `${COIN.name} mining`, <MiningPage diff={diff} pools={pools} hr={hr} reward={reward} adjustments={adj} blocks={blocks} price={price} />, {
    description: `${COIN.name} hashrate, difficulty adjustment, mining pool ranking and miner revenue.`,
  });
});

app.get('/mining/pools', async (c) => {
  const no = ltcOnly(c);
  if (no) return no;
  const range = pickRange(c.req.query('range'), MINING_RANGES, '1w');
  const pools = await space.pools(range, c.executionCtx).catch(() => null);
  return page(c, `${COIN.name} mining pools`, <PoolsPage pools={pools} range={range} />, { description: `${COIN.name} mining pools ranked by blocks found.`, noindex: range !== '1w' });
});

app.get('/mining/pool/:slug', async (c) => {
  const no = ltcOnly(c);
  if (no) return no;
  const slug = c.req.param('slug').toLowerCase();
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return page(c, 'Not found', <MessagePage title="Pool not found" body="No pool with this name." />, { noindex: true }, 404);
  const bq = c.req.query('before');
  const before = bq && /^\d+$/.test(bq) ? Number(bq) : null;
  const ctx = c.executionCtx;
  try {
    const [d, hr, blocks, price] = await Promise.all([
      space.pool(slug, ctx),
      poolHistory(slug, ctx).catch(() => null),
      space.poolBlocks(slug, before, ctx).catch(() => []),
      chain.prices(ctx).then((p) => p.USD).catch(() => 0),
    ]);
    const labels = await labelsFor(c.env.DB, d.pool.addresses);
    return page(c, `${d.pool.name} mining pool`, <PoolPage d={d} hr={hr} blocks={blocks.slice(0, 15)} before={before} labels={labels} price={price} />, {
      description: `${d.pool.name}: ${COIN.name} blocks mined, hashrate and share.`,
      noindex: before !== null,
    });
  } catch (e) {
    if (e instanceof NotFound) return page(c, 'Not found', <MessagePage title="Pool not found" body="No pool with this name." />, { noindex: true }, 404);
    throw e;
  }
});

app.get('/graphs', (c) => {
  const no = ltcOnly(c);
  if (no) return no;
  // Old query URLs (/graphs?chart=fees&range=1y) move to one path per chart.
  const old = GRAPHS.find((x) => x.id === c.req.query('chart'));
  if (old) {
    const r = c.req.query('range');
    return c.redirect(`/graphs/${old.id}${r && r !== old.dflt && (old.ranges as readonly string[]).includes(r) ? `?range=${r}` : ''}`, 301);
  }
  return page(c, `${COIN.name} Charts: Hashrate, Difficulty, Fees and Mempool`, <GraphsIndexPage />, {
    description: `Free ${COIN.name} charts: network hashrate, difficulty adjustments, mining pool dominance, block fees and rewards, fee rates, block sizes and the mempool over time.`,
    crumbs: [['Home', '/'], ['Charts', '/graphs']],
  });
});

app.get('/graphs/:chart', async (c) => {
  const no = ltcOnly(c);
  if (no) return no;
  const g = GRAPHS.find((x) => x.id === c.req.param('chart'));
  if (!g) return page(c, 'Not found', <MessagePage title="Chart not found" body="There is no chart with this name. See all charts on the charts page." />, { noindex: true }, 404);
  const range = pickRange(c.req.query('range'), g.ranges, g.dflt);
  const ctx = c.executionCtx;
  const id = g.id as GraphId;
  const data = await (async () => {
    if (id === 'hashrate') return space.hashrate(range, ctx);
    if (id === 'difficulty') {
      const [h, a] = await Promise.all([space.hashrate(range, ctx), space.adjustments(range === 'all' ? 'all' : '1y', ctx).catch(() => [])]);
      return { ...h, adjustments: a };
    }
    if (id === 'dominance') return space.dominance(range, ctx);
    if (id === 'mempool' || id === 'txrate') return space.stats(range, ctx);
    return space.blockSeries(id, range, ctx);
  })().catch(() => null);
  const seo = GRAPH_SEO[id];
  return page(c, seo.title, <GraphsPage chart={id} range={range} body={graphBody(id, data)} />, {
    description: seo.description,
    noindex: range !== g.dflt,
    canonical: `/graphs/${id}`,
    jsonld: [datasetLd({ name: seo.title, description: seo.description, url: `${c.env.SITE_URL}/graphs/${id}`, keywords: [COIN.name, COIN.ticker, g.name, 'chart', 'history'] })],
    crumbs: [['Home', '/'], ['Charts', '/graphs'], [g.name, `/graphs/${id}`]],
  });
});

// ---------- MWEB (Litecoin) ----------

const mwebOnly = (c: C) => (COIN.id === 'ltc' ? null : page(c, 'Not found', <MessagePage title="Not available" body={`${COIN.name} has no MWEB.`} />, { noindex: true }, 404));

app.get('/mweb', async (c) => {
  const no = mwebOnly(c);
  if (no) return no;
  const t = ts();
  const ctx = c.executionCtx;
  const [supply, stats, day1, now1, hist, daily, blocks, tip, pool, topIn, topOut, largest, cov] = await Promise.all([
    mweb.supply(ctx).catch(() => null),
    getStats(c.env, ctx),
    mweb.series('1d', ctx).catch(() => null),
    mweb.seriesNow('1d', ctx).catch(() => null),
    mweb.series('all', ctx).catch(() => null),
    mweb.series('3m', ctx).catch(() => null),
    mweb.blocks(undefined, 25, ctx).catch(() => null),
    chain.tipHeight(ctx).catch(() => 0),
    mweb.mempool(ctx).catch(() => null),
    topCounterparties(c.env.DB, 'in', t - 30 * 86400).catch(() => []),
    topCounterparties(c.env.DB, 'out', t - 30 * 86400).catch(() => []),
    largestFlows(c.env.DB, t - 7 * 86400).catch(() => []),
    flowCoverage(c.env.DB).catch(() => ({ from: null, to: null, n: 0 })),
  ]);
  // Last 24 closed hourly buckets plus the open one, trimmed to 24h.
  const hours = [...(day1?.buckets ?? []), ...(now1 ? [now1] : [])].filter((b) => b.t > t - 86400 - 3600).slice(-24);
  const rank = supply ? await c.env.DB.prepare('SELECT COUNT(*) + 1 AS r FROM rich_list WHERE balance > ?').bind(supply.currentLitoshi).first<{ r: number }>() : null;
  const labels = await labelsFor(c.env.DB, [...topIn, ...topOut, ...largest].map((r) => r.address).filter((x): x is string => !!x));
  // Mempool entries the indexer has held for over a day are stale, not pending.
  const pending = (pool?.items ?? []).filter((p) => p.Status === 'pending' && Date.parse(p.ObservedAt) > Date.now() - 86400_000);
  return page(
    c,
    'Litecoin MWEB explorer',
    <MwebPage
      supply={supply}
      circulating={stats?.supply ?? 0}
      price={stats?.price_usd ?? 0}
      day={hours.length ? sumBuckets(hours) : null}
      rank={rank?.r ?? null}
      history={hist?.buckets ?? []}
      daily={daily?.buckets ?? []}
      blocks={blocks?.items ?? []}
      asOf={blocks?.as_of_height ?? 0}
      tip={tip}
      pending={pending}
      topIn={topIn}
      topOut={topOut}
      largest={largest}
      labels={labels}
      coverage={cov}
    />,
    { description: 'Litecoin MWEB (MimbleWimble Extension Block) explorer: coins held in MWEB, peg-ins and peg-outs by address, kernels, outputs and pending MWEB transactions.' },
  );
});

app.get('/mweb/blocks', async (c) => {
  const no = mwebOnly(c);
  if (no) return no;
  const q = c.req.query('before');
  const before = q && /^\d{1,8}$/.test(q) ? Number(q) : null;
  const r = await mweb.blocks(before ?? undefined, 50, c.executionCtx);
  return page(c, 'MWEB blocks', <MwebBlocksPage rows={r.items} before={before} asOf={r.as_of_height} />, { noindex: !!before });
});

app.get('/mweb/kernel/:id', async (c) => {
  const no = mwebOnly(c);
  if (no) return no;
  const id = c.req.param('id').toLowerCase();
  try {
    const k = await mweb.kernel(id, c.executionCtx);
    const addrs = (k.tier1?.kernel.pegouts ?? []).map((o) => o.addresses?.[0]).filter((x): x is string => !!x);
    const labels = await labelsFor(c.env.DB, addrs);
    return page(c, `MWEB kernel ${id.slice(0, 12)}…`, <MwebKernelPage k={k} labels={labels} />, { description: `Litecoin MWEB kernel ${id}` });
  } catch (e) {
    if (e instanceof NotFound) return page(c, 'Not found', <MessagePage title="Kernel not found" body="No MWEB kernel with this id is indexed yet." />, { noindex: true }, 404);
    throw e;
  }
});

app.get('/mweb/output/:id', async (c) => {
  const no = mwebOnly(c);
  if (no) return no;
  const id = c.req.param('id').toLowerCase();
  try {
    const o = await mweb.output(id, c.executionCtx);
    const spend = await mweb.spendOf(id, c.executionCtx).catch(() => null);
    return page(c, `MWEB output ${id.slice(0, 12)}…`, <MwebOutputPage o={o} spend={spend?.input ? spend : null} />, { description: `Litecoin MWEB output ${id}` });
  } catch (e) {
    if (e instanceof NotFound) return page(c, 'Not found', <MessagePage title="Output not found" body="No MWEB output with this id is indexed yet." />, { noindex: true }, 404);
    throw e;
  }
});

app.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim();
  const kind = classify(q);
  if (kind === 'empty') return c.redirect('/');
  if (kind === 'address' || kind === 'mweb') return c.redirect(`/address/${normalizeAddress(q)}`);
  if (kind === 'height') return c.redirect(`/block/${q}`);
  if (kind === 'tx-or-block') return c.redirect(`/tx/${q.toLowerCase()}`);
  const like = `%${q.slice(0, 40).replace(/[%_]/g, '')}%`;
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM labels WHERE (name LIKE ? OR entity LIKE ?) AND status != 'hidden' AND score > ? ORDER BY status = 'verified' DESC, score DESC LIMIT 100`,
  )
    .bind(like, like, HIDE_SCORE)
    .all<Label>();
  if (results.length && new Set(results.map((r) => r.entity)).size === 1 && results[0].entity) return c.redirect(`/entity/${results[0].entity}`);
  return page(c, `Search: ${q}`, <SearchPage q={q} labels={results} />, { q, noindex: true });
});

// ---------- registry ----------

app.get('/labels', async (c) => {
  const tab = c.req.query('tab') === 'recent' ? 'recent' : 'entities';
  const q = (c.req.query('q') ?? '').trim().slice(0, 40);
  const cat = CATEGORIES[c.req.query('cat') ?? ''] ? c.req.query('cat')! : '';
  const conds = [`l.status != 'hidden'`, `l.score > ${HIDE_SCORE}`];
  const binds: unknown[] = [];
  if (q) {
    conds.push('l.name LIKE ?');
    binds.push(`%${q.replace(/[%_]/g, '')}%`);
  }
  if (cat) {
    conds.push('l.category = ?');
    binds.push(cat);
  }
  const where = conds.join(' AND ');
  const [entities, recent, totals] = await Promise.all([
    tab === 'entities'
      ? c.env.DB.prepare(
          `SELECT l.entity, MIN(l.name) AS name, MIN(l.category) AS category, COUNT(DISTINCT l.address) AS n,
             COALESCE(TOTAL(r.balance), 0) AS bal, MAX(l.status = 'verified') AS verified
           FROM labels l LEFT JOIN rich_list r ON r.address = l.address
           WHERE ${where} AND l.entity IS NOT NULL ${cat ? '' : "AND l.category != 'cluster'"}
           GROUP BY l.entity ORDER BY verified DESC, bal DESC, n DESC LIMIT 300`,
        )
          .bind(...binds)
          .all<{ entity: string; name: string; category: string; n: number; bal: number; verified: number }>()
      : Promise.resolve({ results: [] }),
    tab === 'recent'
      ? c.env.DB.prepare(`SELECT l.* FROM labels l WHERE ${where} AND l.category != 'cluster' ORDER BY l.created_at DESC LIMIT 200`)
          .bind(...binds)
          .all<Label>()
      : Promise.resolve({ results: [] as Label[] }),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS labels, COUNT(DISTINCT address) AS addresses, COUNT(DISTINCT entity) AS entities,
         COALESCE(SUM(source = 'community'), 0) AS community FROM labels WHERE status != 'hidden'`,
    ).first<{ labels: number; addresses: number; entities: number; community: number }>(),
  ]);
  // Show clusters on the entity tab too when nothing else exists yet
  let ents = entities.results;
  if (tab === 'entities' && !ents.length && !q && !cat) {
    ents = (
      await c.env.DB.prepare(
        `SELECT l.entity, MIN(l.name) AS name, MIN(l.category) AS category, COUNT(DISTINCT l.address) AS n, COALESCE(TOTAL(r.balance),0) AS bal, 0 AS verified
         FROM labels l LEFT JOIN rich_list r ON r.address = l.address WHERE l.status != 'hidden' GROUP BY l.entity ORDER BY bal DESC LIMIT 300`,
      ).all<{ entity: string; name: string; category: string; n: number; bal: number; verified: number }>()
    ).results;
  }
  return page(
    c,
    `${COIN.name} Address Labels: Exchanges, Funds and Whales`,
    <LabelsPage tab={tab} entities={ents} recent={recent.results} q={q} cat={cat} totals={totals ?? { labels: 0, addresses: 0, entities: 0, community: 0 }} />,
    { description: `Open registry of ${COIN.name} address labels: exchanges, custodians, funds, miners and whales. Community maintained, free API.` },
  );
});

app.get('/labels/new', (c) => {
  const address = c.req.query('address') ?? '';
  return page(c, 'Submit a label', <NewLabelPage turnstileKey={c.env.TURNSTILE_SITE_KEY} values={{ address }} />);
});

async function handleSubmit(c: C, body: Record<string, string>, asJson: boolean) {
  if (body.website) return asJson ? c.json({ error: 'spam' }, 400) : c.redirect('/labels');
  const who = await clientHash(c.req.raw, c.env);
  if (!(await verifyTurnstile(c.env, body['cf-turnstile-response'], c.req.header('cf-connecting-ip') ?? null))) {
    const err = 'Please complete the bot check.';
    return asJson ? c.json({ error: err }, 400) : page(c, 'Submit a label', <NewLabelPage turnstileKey={c.env.TURNSTILE_SITE_KEY} error={err} values={body} />, {}, 400);
  }
  if (!(await rateLimit(c.env.DB, `sub:${who}`, 20, 3600))) {
    const err = 'Too many submissions. Try again in an hour.';
    return asJson ? c.json({ error: err }, 429) : page(c, 'Slow down', <MessagePage title="Slow down" body={err} />, {}, 429);
  }
  const isAdmin = !!c.env.ADMIN_TOKEN && (c.req.header('authorization') === `Bearer ${c.env.ADMIN_TOKEN}` || c.req.query('token') === c.env.ADMIN_TOKEN);
  const r = await submitLabel(
    c.env,
    { address: body.address, name: body.name, category: body.category, url: body.url, note: body.note, entity: body.entity, replaces: body.replaces ? Number(body.replaces) || undefined : undefined },
    who,
    isAdmin ? 'admin' : 'community',
  );
  if (!r.ok) return asJson ? c.json({ error: r.error }, 400) : page(c, 'Submit a label', <NewLabelPage turnstileKey={c.env.TURNSTILE_SITE_KEY} error={r.error} values={body} />, {}, 400);
  if (asJson) return c.json({ ok: true, id: r.id, merged: r.merged });
  return c.redirect(`/address/${normalizeAddress(body.address)}#labels`, 303);
}

app.post('/labels', async (c) => {
  const form = await c.req.parseBody();
  const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, String(v)]));
  return handleSubmit(c, body, false);
});

app.post('/labels/:id/vote', async (c) => {
  const id = Number(c.req.param('id'));
  const { value } = (await c.req.json().catch(() => ({}))) as { value?: number };
  if (!id || (value !== 1 && value !== -1)) return c.json({ error: 'bad request' }, 400);
  const who = await clientHash(c.req.raw, c.env);
  if (!(await rateLimit(c.env.DB, `vote:${who}`, 120, 3600))) return c.json({ error: 'Too many votes, slow down.' }, 429);
  const score = await vote(c.env.DB, id, who, value);
  if (score === null) return c.json({ error: 'not found' }, 404);
  const mine = await myVotes(c.env.DB, who, [id]);
  return c.json({ ok: true, score, mine: mine.get(id) ?? 0 });
});

/** "Binance: 12 labelled Litecoin addresses holding 1,234,567 LTC, the largest ranked #3 on the rich list." */
function entityDescription(name: string, n: number, bals: { balance: number; rank: number }[]): string {
  const held = bals.reduce((s, b) => s + b.balance, 0) / LITOSHI;
  const best = bals.reduce((m, b) => Math.min(m, b.rank), Infinity);
  const holds = bals.length ? ` holding ${held.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${COIN.ticker}${Number.isFinite(best) ? `, the largest ranked #${best.toLocaleString('en-US')} on the rich list` : ''}` : '';
  return `${name}: ${n} labelled ${COIN.name} address${n === 1 ? '' : 'es'}${holds}. Balances, a 90 day holdings chart and recent flows.`;
}

app.get('/entity/:slug', async (c) => {
  const slug = c.req.param('slug');
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM labels WHERE entity = ? AND status != 'hidden' AND score > ? ORDER BY status = 'verified' DESC, score DESC`,
  )
    .bind(slug, HIDE_SCORE)
    .all<Label>();
  if (!results.length) return page(c, 'Not found', <MessagePage title="Entity not found" body="No labels use this entity yet." />, { noindex: true }, 404);
  const addrs = [...new Set(results.map((l) => l.address))].slice(0, 90);
  const inList = addrs.map(() => '?').join(',');
  const [{ results: bals }, reserves, price, flows, dayFlows, whales] = await Promise.all([
    c.env.DB.prepare(`SELECT address, balance, rank FROM rich_list WHERE address IN (${inList})`).bind(...addrs).all<{ address: string; balance: number; rank: number }>(),
    // Holdings history: the entity's addresses summed per day from the rich list snapshots.
    c.env.DB.prepare(`SELECT day, TOTAL(balance) AS b FROM rich_daily WHERE address IN (${inList}) AND day >= ? AND rank > 0 GROUP BY day ORDER BY day`)
      .bind(...addrs, day(ts() - 90 * 86400))
      .all<{ day: string; b: number }>()
      .then((r) => r.results)
      .catch(() => [] as { day: string; b: number }[]),
    chain.prices(c.executionCtx).then((p) => p.USD).catch(() => 0),
    COIN.id === 'ltc' ? flowsForAddresses(c.env.DB, addrs, 15).catch(() => null) : Promise.resolve(null),
    entityFlows(c.env.DB, slug, 30).catch(() => []),
    listWhales(c.env.DB, { entity: slug, limit: 10 }).catch(() => []),
  ]);
  const flowLabels = flows?.rows.length ? await labelsFor(c.env.DB, flows.rows.map((f) => f.address).filter((x): x is string => !!x)) : new Map<string, Label[]>();
  const whaleLabels = await labelsFor(c.env.DB, whales.flatMap((w) => [w.from_addr ?? '', w.to_addr ?? '']).filter(Boolean));
  const balances = new Map(bals.map((b) => [b.address, b]));
  const now = bals.reduce((s, b) => s + b.balance, 0) / LITOSHI;
  const series: [number, number][] = reserves.map((r) => [Date.parse(r.day + 'T00:00:00Z') / 1000, r.b / LITOSHI]);
  if (series.length) series.push([ts(), now]);
  const names = [...new Set(results.map((l) => l.name))];
  // One name for the page even when the entity mixes wallets ("Robinhood hot wallet" + "Robinhood cold wallet" = "Robinhood").
  const name = names.length === 1 ? names[0] : entityName(results.find((l) => l.status === 'verified')?.name ?? results[0].name, slug);
  const cat = results[0].category;
  const mwebName = name;
  return page(
    c,
    `${name} ${COIN.name} ${cat === 'exchange' || cat === 'custodian' ? 'Reserves and Wallets' : 'Addresses'}`,
    <EntityPage
      slug={slug}
      labels={results}
      balances={balances}
      price={price}
      reserves={series}
      flows={dayFlows}
      whales={whales}
      whaleLabels={whaleLabels}
      mwebFlows={flows && (flows.totals.in_n || flows.totals.out_n) ? <MwebFlowsCard flows={flows.rows} totals={flows.totals} labels={flowLabels} title={`${mwebName} and MWEB`} /> : null}
    />,
    {
      description: entityDescription(name, addrs.length, bals),
      crumbs: [['Home', '/'], [COIN.name, `/${COIN.id}`], ['Labels', `/${COIN.id}/labels`], [name, `/${COIN.id}/entity/${slug}`]],
    },
  );
});

// ---------- admin ----------

function isAdmin(c: C) {
  const t = c.req.query('token') ?? '';
  return !!c.env.ADMIN_TOKEN && t === c.env.ADMIN_TOKEN;
}

app.get('/admin', async (c) => {
  if (!isAdmin(c)) return c.text('forbidden', 403);
  const f = c.req.query('f') ?? 'recent';
  const sql =
    f === 'hidden'
      ? `SELECT * FROM labels WHERE status = 'hidden' ORDER BY updated_at DESC LIMIT 300`
      : f === 'low'
        ? `SELECT * FROM labels WHERE score <= 0 AND source = 'community' ORDER BY score ASC LIMIT 300`
        : `SELECT * FROM labels WHERE source IN ('community','admin') ORDER BY created_at DESC LIMIT 300`;
  const { results } = await c.env.DB.prepare(sql).all<Label>();
  return page(c, 'Admin', <AdminPage labels={results} token={c.req.query('token')!} filter={f} />, { noindex: true });
});

app.post('/admin/label/:id', async (c) => {
  if (!isAdmin(c)) return c.text('forbidden', 403);
  const id = Number(c.req.param('id'));
  const { action } = await c.req.parseBody();
  const t = ts();
  if (action === 'delete') {
    await c.env.DB.batch([c.env.DB.prepare('DELETE FROM label_votes WHERE label_id = ?').bind(id), c.env.DB.prepare('DELETE FROM labels WHERE id = ?').bind(id)]);
  } else {
    const status = action === 'verify' ? 'verified' : action === 'hide' ? 'hidden' : 'active';
    await c.env.DB.prepare('UPDATE labels SET status = ?, updated_at = ? WHERE id = ?').bind(status, t, id).run();
  }
  return c.redirect(`/admin?token=${encodeURIComponent(c.req.query('token')!)}`, 303);
});

app.post('/admin/run/:job', async (c) => {
  if (!isAdmin(c)) return c.text('forbidden', 403);
  const job = c.req.param('job');
  if (job === 'richlist') return c.json(await refreshRichList(c.env));
  if (job === 'enrich') return c.json({ enriched: await enrichAddresses(c.env, Number(c.req.query('n')) || 20) });
  if (job === 'stats') return c.json(await refreshStats(c.env));
  if (job === 'deep') return c.json(await refreshDeep(c.env, Number(c.req.query('n')) || 6));
  if (job === 'mweb' && COIN.id === 'ltc') return c.json(await indexMweb(c.env, Number(c.req.query('n')) || 50));
  if (job === 'charts' && COIN.id === 'ltc') return c.json(await warmCharts(Number(c.req.query('n')) || 3));
  if (job === 'whales') return c.json(await scanWhales(c.env));
  if (job === 'whales-relabel') return c.json(await relabelWhales(c.env));
  if (job === 'whales-backfill') {
    // Several scan steps in one call, to fill the history faster than the cron does.
    const out = [];
    for (let i = 0; i < Math.max(1, Math.min(10, Number(c.req.query('n')) || 3)); i++) out.push(await scanWhales(c.env));
    return c.json(out);
  }
  if (job === 'daily') return c.json(await syncDaily(c.env, true));
  return c.json({ error: 'unknown job' }, 404);
});

// ---------- API ----------

const api = new Hono<AppEnv>();
api.use('*', cors());
featureApi(api);

const caps = (c: { env: Env }) => limitsFor(c.env.API_PLAN);

api.get('/rich-list', async (c) => {
  const limit = Math.min(caps(c).rows, Math.max(1, Number(c.req.query('limit')) || 100));
  const offset = Math.min(9_999, Math.max(0, Number(c.req.query('offset')) || 0));
  const rows = await richRows(c.env, '', [], limit, offset);
  const labels = await labelsFor(c.env.DB, rows.map((r) => r.address));
  const meta = await richMeta(c.env);
  return c.json({
    updated_at: meta?.at ?? null,
    source: meta?.source ?? null,
    data: rows.map((r) => ({
      rank: r.rank,
      address: r.address,
      balance: r.balance / LITOSHI,
      [COIN.id === 'doge' ? 'balance_koinu' : 'balance_litoshi']: r.balance,
      change_24h: r.d1 === null ? null : (r.balance - r.d1) / LITOSHI,
      change_7d: r.d7 === null ? null : (r.balance - r.d7) / LITOSHI,
      tx_count: r.tx_count,
      last_active: r.last_active,
      labels: (labels.get(r.address) ?? []).map(pubLabel),
    })),
  });
});

function pubLabel(l: Label) {
  return { id: l.id, address: l.address, name: l.name, category: l.category, entity: l.entity, url: l.url, note: l.note, source: l.source, verified: l.status === 'verified', score: l.score, created_at: l.created_at };
}

api.get('/labels', async (c) => {
  const since = Number(c.req.query('since')) || 0;
  const limit = Math.min(caps(c).labels, Math.max(1, Number(c.req.query('limit')) || 500));
  const { results } = await c.env.DB.prepare(`SELECT * FROM labels WHERE status != 'hidden' AND score > ? AND updated_at >= ? ORDER BY updated_at DESC LIMIT ?`)
    .bind(HIDE_SCORE, since, limit)
    .all<Label>();
  return c.json({ license: 'CC0-1.0', data: results.map(pubLabel) });
});

api.get('/labels/:address', async (c) => {
  const a = normalizeAddress(c.req.param('address'));
  const ls = (await allLabelsForAddress(c.env.DB, a)).filter((l) => l.score > HIDE_SCORE);
  return c.json({ address: a, data: ls.map(pubLabel) });
});

api.post('/labels', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, string>;
  return handleSubmit(c as unknown as C, body, true);
});

api.post('/labels/:id/vote', async (c) => {
  const id = Number(c.req.param('id'));
  const { value } = (await c.req.json().catch(() => ({}))) as { value?: number };
  if (!id || (value !== 1 && value !== -1)) return c.json({ error: 'bad request' }, 400);
  const who = await clientHash(c.req.raw, c.env);
  if (!(await rateLimit(c.env.DB, `vote:${who}`, 120, 3600))) return c.json({ error: 'rate limited' }, 429);
  const score = await vote(c.env.DB, id, who, value);
  return score === null ? c.json({ error: 'not found' }, 404) : c.json({ ok: true, score });
});

api.get('/entity/:slug', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT l.*, r.rank AS rich_rank, r.balance AS rich_balance FROM labels l LEFT JOIN rich_list r ON r.address = l.address
     WHERE l.entity = ? AND l.status != 'hidden' AND l.score > ? ORDER BY r.balance DESC`,
  )
    .bind(c.req.param('slug'), HIDE_SCORE)
    .all<Label & { rich_rank: number | null; rich_balance: number | null }>();
  const listed = results.filter((r) => r.rich_balance !== null);
  return c.json({
    entity: c.req.param('slug'),
    rich_list_addresses: listed.length,
    rich_list_balance: listed.reduce((s, r) => s + (r.rich_balance ?? 0), 0) / LITOSHI,
    data: results.map((r) => ({ ...pubLabel(r), rank: r.rich_rank, balance: r.rich_balance === null ? null : r.rich_balance / LITOSHI })),
  });
});

api.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 40);
  if (q.length < 2) return c.json({ error: 'query too short' }, 400);
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const { results } = await c.env.DB.prepare(
    `SELECT l.*, r.rank AS rich_rank, r.balance AS rich_balance FROM labels l LEFT JOIN rich_list r ON r.address = l.address
     WHERE (l.name LIKE ? OR l.entity LIKE ?) AND l.status != 'hidden' AND l.score > ? ORDER BY l.status = 'verified' DESC, r.balance DESC, l.score DESC LIMIT 100`,
  )
    .bind(like, like, HIDE_SCORE)
    .all<Label & { rich_rank: number | null; rich_balance: number | null }>();
  return c.json({ q, data: results.map((r) => ({ ...pubLabel(r), rank: r.rich_rank, balance: r.rich_balance === null ? null : r.rich_balance / LITOSHI })) });
});

api.get('/block/:id', async (c) => {
  const id = c.req.param('id');
  try {
    const isHeight = /^\d{1,10}$/.test(id);
    if (!isHeight && !/^[0-9a-fA-F]{64}$/.test(id)) return c.json({ error: 'not found' }, 404);
    const block = await chain.block(isHeight ? id : id.toLowerCase(), c.executionCtx);
    if (!isHeight && block.id !== id.toLowerCase()) throw new NotFound();
    return c.json(block);
  } catch (e) {
    if (e instanceof NotFound) return c.json({ error: 'not found' }, 404);
    throw e;
  }
});

api.get('/blocks', async (c) => {
  const fromQ = c.req.query('from');
  return c.json({ data: await chain.blocks(fromQ && /^\d+$/.test(fromQ) ? Number(fromQ) : undefined, c.executionCtx) });
});

api.get('/address/:address', async (c) => {
  const a = normalizeAddress(c.req.param('address'));
  if (!isAddress(a)) return c.json({ error: 'invalid address' }, 400);
  try {
    const [st, ls, rank] = await Promise.all([
      chain.address(a, c.executionCtx),
      allLabelsForAddress(c.env.DB, a),
      c.env.DB.prepare('SELECT rank FROM rich_list WHERE address = ?').bind(a).first<{ rank: number }>(),
    ]);
    const bal = st.chain_stats.funded_txo_sum - st.chain_stats.spent_txo_sum;
    return c.json({
      address: a,
      balance: bal / LITOSHI,
      [COIN.id === 'doge' ? 'balance_koinu' : 'balance_litoshi']: bal,
      received: st.chain_stats.funded_txo_sum / LITOSHI,
      sent: st.chain_stats.spent_txo_sum / LITOSHI,
      tx_count: st.chain_stats.tx_count,
      unconfirmed: (st.mempool_stats.funded_txo_sum - st.mempool_stats.spent_txo_sum) / LITOSHI,
      rank: rank?.rank ?? null,
      labels: ls.filter((l) => l.score > HIDE_SCORE).map(pubLabel),
    });
  } catch (e) {
    if (e instanceof NotFound) return c.json({ error: 'not found' }, 404);
    throw e;
  }
});

api.get('/tx/:id', async (c) => {
  const id = c.req.param('id').toLowerCase();
  if (!isTxid(id)) return c.json({ error: 'invalid txid' }, 400);
  try {
    const tx = await chain.tx(id, c.executionCtx);
    const labels = await labelsFor(c.env.DB, ioAddresses([tx]));
    const lab = (a?: string) => (a ? (labels.get(a) ?? []).map((l) => l.name) : []);
    return c.json({
      ...tx,
      vin: tx.vin.map((i) => ({ ...i, labels: lab(i.prevout?.scriptpubkey_address) })),
      vout: tx.vout.map((o) => ({ ...o, labels: lab(o.scriptpubkey_address) })),
    });
  } catch (e) {
    if (e instanceof NotFound) return c.json({ error: 'not found' }, 404);
    throw e;
  }
});

// Plain-text supply numbers for listing sites and wallets (CoinGecko, CMC): one number, whole coins.
const supplyText = (v: string) => new Response(v + '\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' } });
async function circulatingBase(c: C): Promise<bigint | null> {
  const [s, raw] = await Promise.all([getStats(c.env, c.executionCtx), kvGet<string>(c.env.DB, 'supply:raw').then((r) => r?.v ?? null).catch(() => null)]);
  return raw && /^\d+(\.\d+)?$/.test(raw) ? decimalToBase(raw) : s?.supply ? BigInt(Math.round(s.supply)) : null;
}
const baseText = (b: bigint) => `${b / 100_000_000n}.${(b % 100_000_000n).toString().padStart(8, '0')}`.replace(/\.?0+$/, '');
api.get('/supply/circulating', async (c) => {
  const b = await circulatingBase(c);
  return b === null ? c.text('supply unavailable', 503, { 'retry-after': '60' }) : supplyText(baseText(b));
});
// Litecoin: what exists today (circulating) and the hard cap (max). Dogecoin has no cap: total = circulating.
api.get('/supply/total', async (c) => {
  const b = await circulatingBase(c);
  return b === null ? c.text('supply unavailable', 503, { 'retry-after': '60' }) : supplyText(baseText(b));
});
api.get('/supply/max', (c) => (COIN.id === 'ltc' ? supplyText(baseText(BigInt(Math.round(LTC_MAX_SUPPLY)))) : c.text('Dogecoin has no maximum supply', 404)));

api.get('/stats', async (c) => {
  // Sums split into whole coins and remainders so they stay exact: Dogecoin's top 10,000 hold more
  // koinu than a signed 64-bit integer (and far more than a JS number) can carry.
  const parts = [10, 100, 1000, 0].map((n) => (n ? `CASE WHEN rank <= ${n} THEN balance END` : 'balance'));
  const [s, sums, raw, tip] = await Promise.all([
    getStats(c.env, c.executionCtx),
    c.env.DB.prepare(`SELECT COUNT(*) AS n, ${parts.map((p, i) => `COALESCE(SUM((${p}) / 100000000), 0) AS w${i}, COALESCE(SUM((${p}) % 100000000), 0) AS f${i}`).join(', ')} FROM rich_list`).first<Record<string, number>>(),
    kvGet<string>(c.env.DB, 'supply:raw').then((r) => r?.v ?? null).catch(() => null),
    // Network stats refresh every few minutes; the tip height comes live from the block source.
    chain.tipHeight(c.executionCtx).catch(() => 0),
  ]);
  const base = (i: number) => BigInt(sums?.[`w${i}`] ?? 0) * 100_000_000n + BigInt(sums?.[`f${i}`] ?? 0);
  const coins = (b: bigint) => Number(b) / LITOSHI;
  const top = [0, 1, 2, 3].map(base);
  const doge = COIN.id === 'doge';
  // Dogecoin base units go out as strings (exact); Litecoin's fit in a JS number and stay numbers.
  const unit = (b: bigint) => (doge ? b.toString() : Number(b));
  const supplyBase = raw && /^\d+(\.\d+)?$/.test(raw) ? decimalToBase(raw) : s?.supply ? BigInt(Math.round(s.supply)) : null;
  return c.json({
    ...s,
    height: Math.max(tip, s?.height ?? 0) || null,
    supply: supplyBase === null ? null : unit(supplyBase),
    supply_coins: supplyBase === null ? null : coins(supplyBase),
    volume_24h: s ? unit(BigInt(Math.round(s.volume_24h || 0))) : null,
    volume_24h_coins: s ? (s.volume_24h || 0) / LITOSHI : null,
    base_unit: doge ? 'koinu (string: values exceed 2^53)' : 'litoshi',
    distribution: {
      top10: unit(top[0]),
      top100: unit(top[1]),
      top1000: unit(top[2]),
      top10000: unit(top[3]),
      n: sums?.n ?? 0,
      top10_coins: coins(top[0]),
      top100_coins: coins(top[1]),
      top1000_coins: coins(top[2]),
      top10000_coins: coins(top[3]),
    },
  });
});

/** "157337006383.70523312" -> 15733700638370523312n (8 decimals). */
function decimalToBase(v: string): bigint {
  const [w, f = ''] = v.split('.');
  return BigInt(w) * 100_000_000n + BigInt((f + '00000000').slice(0, 8));
}

api.get('/mweb', async (c) => {
  if (COIN.id !== 'ltc') return c.json({ error: 'no MWEB on this chain' }, 404);
  const t = ts();
  const [supply, day1, now1] = await Promise.all([mweb.supply(c.executionCtx), mweb.series('1d', c.executionCtx).catch(() => null), mweb.seriesNow('1d', c.executionCtx).catch(() => null)]);
  const hours = [...(day1?.buckets ?? []), ...(now1 ? [now1] : [])].filter((b) => b.t > t - 86400 - 3600).slice(-24);
  const d = hours.length ? sumBuckets(hours) : null;
  return c.json({
    supply: supply.currentLitoshi / LITOSHI,
    supply_litoshi: supply.currentLitoshi,
    last_24h: d && {
      change: d.delta_litoshi / LITOSHI,
      pegins: d.pegin_count,
      pegin_amount: d.pegin_amount / LITOSHI,
      pegouts: d.pegout_count,
      pegout_amount: d.pegout_amount / LITOSHI,
      kernels: d.kernel_count,
      fees: d.fees_total / LITOSHI,
    },
    source: 'litecoinspace.org MWEB indexer',
  });
});

api.get('/mweb/flows/:address', async (c) => {
  if (COIN.id !== 'ltc') return c.json({ error: 'no MWEB on this chain' }, 404);
  const a = normalizeAddress(c.req.param('address'));
  if (!isAddress(a)) return c.json({ error: 'invalid address' }, 400);
  const f = await flowsForAddresses(c.env.DB, [a], Math.min(500, Number(c.req.query('limit')) || 100));
  return c.json({
    address: a,
    pegged_in: { count: f.totals.in_n, amount: f.totals.in_v / LITOSHI },
    pegged_out_to: { count: f.totals.out_n, amount: f.totals.out_v / LITOSHI },
    data: f.rows.map((r) => ({ ...r, amount: r.value / LITOSHI })),
  });
});

api.get('/fees', async (c) => {
  if (COIN.id !== 'ltc') return c.json({ error: 'not available' }, 404);
  const ctx = c.executionCtx;
  const [recommended, projected, mempool] = await Promise.all([chain.fees(ctx), space.mempoolBlocks(ctx).catch(() => []), space.mempoolInfo(ctx).catch(() => null)]);
  // recommended matches the /fees page: estimator rates lifted to what the projected mempool blocks pay.
  return c.json({ unit: `${COIN.small}/vB`, recommended: projectedFees(recommended, projected), estimator: recommended, projected_blocks: projected, mempool: mempool ? { count: mempool.count, vsize: mempool.vsize, total_fee: mempool.total_fee } : null });
});

api.get('/mining', async (c) => {
  if (COIN.id !== 'ltc') return c.json({ error: 'not available' }, 404);
  const ctx = c.executionCtx;
  const range = pickRange(c.req.query('range'), MINING_RANGES, '1w');
  const [hr, diff, pools, reward] = await Promise.all([
    space.hashrate('1m', ctx).catch(() => null),
    space.diffAdj(ctx).catch(() => null),
    space.pools(range, ctx).catch(() => null),
    space.rewardStats(144, ctx).catch(() => null),
  ]);
  return c.json({
    hashrate: hr?.currentHashrate ?? null,
    difficulty: hr?.currentDifficulty ?? null,
    difficulty_adjustment: diff,
    reward_stats_144: reward,
    pools: pools ? { range, blocks: pools.blockCount, estimated_hashrate: pools.lastEstimatedHashrate, pools: pools.pools.map((p) => ({ rank: p.rank, name: p.name, slug: p.slug, blocks: p.blockCount, share: p.blockCount / (pools.blockCount || 1), empty_blocks: p.emptyBlocks })) } : null,
  });
});

whaleRoutes(app, api, page);
revenueRoutes(app, api);

app.route('/api/v1', api);

app.get('/about', (c) => {
  const site = SITES[COIN.id as SiteId];
  return page(c, 'About', <SiteAbout site={site}>
    <p>
      {site.name} covers {COIN.name} end to end: the top {COIN.ticker} addresses with owner labels and balance history, every block and transaction, the mempool and fees{COIN.id === 'ltc' ? ', mining pools and MWEB' : ''}, and a free JSON API. Data comes from {COIN.sources}.
    </p>
  </SiteAbout>, { description: `About ${site.name}: ${site.tagline}`, crumbs: [['Home', '/'], ['About', '/about']] });
});

app.get('/api', (c) => page(c, 'API', <ApiPage base={c.env.SITE_URL} />, { description: `Free JSON API for the ${COIN.name} rich list, whale alerts, exchange flows and address label registry.` }));

// ---------- guides ----------

const learn = (c: C) => {
  const g = guideRoute(COIN.id as SiteId, new URL(c.req.url).pathname);
  if (!g) return page(c, 'Not found', <MessagePage title="Guide not found" body="There is no guide at this address. See all guides on the Learn page." />, { noindex: true }, 404);
  return page(c, g.title, g.body, { description: g.description, jsonld: g.jsonld, crumbs: g.crumbs });
};
app.get('/learn', learn);
app.get('/learn/:slug', learn);

app.notFound((c) =>
  c.req.path.startsWith('/api/')
    ? c.json({ error: 'not found' }, 404)
    : page(c, 'Not found', <NotFoundCard site={COIN.id} body={`There is no ${COIN.name} page at this address. Search for an address, transaction, block or label, or try one of these.`} placeholder="Address, tx, block or label" />, { noindex: true }, 404),
);

app.onError((err, c) => {
  const id = requestId(c.req.raw);
  const u = new URL(c.req.url);
  logEvent('page_error', { request_id: id, chain: COIN.id, path: u.pathname, error: String(err), stack: err instanceof Error ? err.stack?.split('\n').slice(0, 4).join(' | ') : undefined }, 'error');
  // A body that cannot be parsed is the client's mistake, not a busy upstream.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && /form ?data|multipart|boundary|parsing a body|body as|urlencoded|parseFormData|parseBody/i.test(`${err} ${err instanceof Error ? err.stack ?? '' : ''}`)) {
    if (c.req.path.startsWith('/api/')) return c.json({ error: 'malformed request body', request_id: id }, 400);
    return page(c, 'Bad request', <RetryCard status={400} title="That form could not be read" requestId={id} retry={u.pathname} body="The request body was malformed. Go back, check the form and send it again." />, { noindex: true }, 400);
  }
  const busy = { 'retry-after': '120', 'cache-control': 'no-store' };
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'upstream or server error', request_id: id }, 503, busy);
  c.header('retry-after', busy['retry-after']);
  c.header('cache-control', busy['cache-control']);
  return page(c, 'Data source busy', <RetryCard status={503} requestId={id} retry={u.pathname + u.search} body={`The ${COIN.name} data source did not answer in time. Nothing is wrong with the page you asked for; try again in a few seconds.`} />, { noindex: true }, 503);
});

/** The per-coin app. src/worker.tsx mounts it under /{coin} with that coin's env and context. */
export { app as coinApp, useEnv };

/** Scheduled jobs for one coin (the caller sets the coin context). */
export function coinScheduled(env: Env, cron: string) {
  useEnv(env);
  return runScheduled(env, cron);
}
