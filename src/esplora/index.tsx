// Live explorers for bellscoinscan.com, pepecoinscan.com and dingocoinscan.com. Each chain registers a
// handler with views/soon.tsx; anything a handler does not answer (POST /notify, unknown methods)
// falls through to the family fallback there. Imported once from worker.tsx.
import type { Child } from 'hono/jsx';
import { registerChain, renderSite, SiteAbout, type SiteDeps } from '../views/soon';
import { origin, SITES, type Site, type SiteId } from '../lib/sites';
import type { PageMeta } from '../views/layout';
import { CHAINS, LIVE_IDS, type ChainConf } from './config';
import { addressKind, b58ChecksumOk, collectionItems, collectionsLive, HEX64, INSC_ID, inscriptionInfo, inscriptionsOf, inscriptionText, looksLikeAddress, mempoolOf, NotFound, sourceFor, type Ctx, type Source } from './source';
import { AboutText, AddressInscPage, AddressPage, ApiDocs, BlockPage, BlocksPage, HomePage, InscriptionPage, Message, TxPage } from './views';
import * as alts from '../alts';
import { auxPrice } from '../lib/aux';
import { unitsStr, unitsToCoins } from '../lib/units';
import { NotFoundCard, RetryCard } from '../views/ui';
import { logEvent, requestId } from '../lib/health';
import { promoFor } from '../lib/promo';
import { PromoRow, ShareRank, SponsorSlot, BuySwap } from '../views/revenue';
import { cardResponse, edgeCached, embedHtml, embedLimit, embedResponse, fmtCoins, fmtUsd, ago, ListBody, parseCardPath, PriceBody, shortAddr as cut, type RankData } from '../embeds';
import { guideRoute } from '../views/learn';
import { addressDescription, addressIndexable, blockIndexable, datasetLd, edgeSwr, FINAL_CONFIRMATIONS, IMMUTABLE_HINT, organizationLd, txIndexable, websiteLd } from '../lib/seo';
import {
  CollectionPage,
  CollectionsPage,
  MempoolPage,
  MINER_RANGES,
  MinersPage,
  RICH_PAGE,
  RichListPage,
  STAT_DAYS,
  STAT_RANGES,
  StatsPage,
  TopTxsPage,
  TX_RANGES,
  type BigTxV,
  type CollectionV,
  type DayV,
  type DistV,
  type MinerRange,
  type MinerV,
  type RichRowV,
  type StatRange,
  type TxRange,
} from './depth';

export { CHAINS } from './config';

/** Main nav: Collections only on chains with inscriptions. */
function navFor(c: ChainConf): [string, string][] {
  return [
    ['/', 'Home'],
    ['/blocks', 'Blocks'],
    ['/rich-list', 'Rich list'],
    ['/top-txs', 'Top txs'],
    ['/miners', 'Miners'],
    ...(c.insc ? ([['/collections', 'Collections']] as [string, string][]) : []),
    ['/stats', 'Stats'],
    ['/api', 'API'],
    ['/about', 'About'],
  ];
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS' };
/** Preflight answer: API Pro keys travel in Authorization or X-API-Key, so allow those headers. */
const PREFLIGHT = { ...CORS, 'access-control-allow-headers': 'authorization, x-api-key, content-type', 'access-control-max-age': '86400' };

function page(site: Site, c: ChainConf, deps: SiteDeps, path: string, title: string, body: Child, opts: Partial<PageMeta> = {}, status = 200): Response {
  return renderSite(site, deps, path, title, body, { nav: navFor(c), sources: c.sources, ...opts }, status);
}

// ---------- indexer data (DB_ALTS) ----------

type AltChain = alts.AltChain;

/** Indexer reads never break a page: a missing table, an empty DB or a timeout is "no data yet". */
async function safe<T>(f: (db: D1Database) => Promise<T>, deps: SiteDeps, fallback: T, ms = 4000): Promise<T> {
  if (!deps.alts) return fallback;
  try {
    return await Promise.race([f(deps.alts), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
  } catch (e) {
    console.error('alts', String(e));
    return fallback;
  }
}

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

const UNIT = 1e8;

function dayTs(d: string): number {
  const t = Date.parse(`${d.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? t / 1000 : 0;
}

/** Holder bands from the data layer (coins) to base units for the views. */
function distOf(d: alts.DistTier[] | null): DistV | null {
  const tiers = (d ?? []).filter((t) => t && typeof t.label === 'string' && Number.isFinite(t.coins)).map((t) => ({ label: t.label, bal: t.coins * UNIT, percent: Number(t.percent) || 0 }));
  return tiers.length ? { tiers } : null;
}

async function richPage(deps: SiteDeps, chain: AltChain, pg: number) {
  const r = await safe((db) => alts.richList(db, chain, pg, RICH_PAGE), deps, null);
  const rows: RichRowV[] = (r?.rows ?? []).map((x) => ({ rank: x.rank, address: x.address, balance: n(x.balance) ?? 0, balanceStr: unitsStr(x.balanceStr ?? x.balance), txCount: x.txCount }));
  return { rows, total: r?.total ?? rows.length, updated: r?.updatedAt ?? null };
}

/** Supply comes back in whole coins; the views work in base units. */
async function richMetaOf(deps: SiteDeps, chain: AltChain) {
  const m = await safe((db) => alts.richMeta(db, chain), deps, null);
  return m ? { source: m.source, supply: m.supplyCoins ? m.supplyCoins * UNIT : null, dist: distOf(m.dist), at: m.at } : null;
}

async function bigOf(deps: SiteDeps, chain: AltChain, window: alts.TxWindow): Promise<BigTxV[]> {
  const r = await safe((db) => alts.bigTxs(db, chain, window, 25), deps, []);
  return r.map((t) => ({ txid: t.txid, height: t.height, time: t.time, value: n(t.value) ?? 0, fee: n(t.fee), top: t.topAddress }));
}

async function minersOf(deps: SiteDeps, chain: AltChain, days: number, limit = 500): Promise<MinerV[]> {
  const r = await safe((db) => alts.miners(db, chain, days, limit), deps, null);
  return (r?.rows ?? []).map((m) => ({ address: m.address, blocks: m.blocks, pct: m.share * 100 }));
}

async function daysOf(deps: SiteDeps, chain: AltChain, days: number): Promise<DayV[]> {
  const r = await safe((db) => alts.statsDaily(db, chain, days), deps, []);
  return r
    .map((d) => ({ t: dayTs(d.day), txs: n(d.txs), volume: n(d.volume), volumeStr: d.volume === null || d.volume === undefined ? null : unitsStr(d.volumeStr ?? d.volume), difficulty: n(d.difficulty), hashrate: n(d.hashrate), blocks: n(d.blocks) }))
    .filter((d) => d.t > 0)
    .sort((a, b) => a.t - b.t);
}

/** Collections from the indexer, or Nintondo's registry until it has them. */
async function collectionsOf(c: ChainConf, deps: SiteDeps, ctx: Ctx): Promise<{ rows: CollectionV[]; live: boolean }> {
  const stored = await safe((db) => alts.collections(db, c.id as AltChain), deps, []);
  if (stored.length) {
    return { rows: stored.map((x) => ({ slug: String(x.slug), name: String(x.name), supply: n(x.supply), owners: n(x.owners), icon: x.icon ? String(x.icon) : null })).sort((a, b) => (b.owners ?? 0) - (a.owners ?? 0)), live: false };
  }
  if (!c.insc) return { rows: [], live: false };
  const live = await collectionsLive(c.insc, ctx).catch(() => []);
  return { rows: live.map((x) => ({ slug: x.slug, name: x.name, supply: x.supply, owners: x.owners, icon: null })).sort((a, b) => (b.owners ?? 0) - (a.owners ?? 0)), live: true };
}

const rangeOf = <T extends string>(v: string | null, all: readonly T[], dflt: T): T => (all.includes(v as T) ? (v as T) : dflt);

// ---------- edge cache for list pages ----------

/** Serve a GET page from the edge cache for `ttl` seconds; only 200s are stored. */
/**
 * Edge cache for a built page. The key is origin + path plus only the normalized params the route
 * reads (`params`), so junk query strings (/?x=1) share the cached copy instead of rebuilding it.
 */
async function edge(req: Request, ctx: ExecutionContext, ttl: number, build: () => Promise<Response>, params: Record<string, string | number | null> = {}): Promise<Response> {
  // Stale-while-revalidate: a stale copy is served at once for up to 10x the TTL while a fresh one builds.
  return edgeSwr(req, ctx, { ttl, swr: Math.max(ttl * 10, 300), params }, build);
}

function jsonRes(data: unknown, status = 200, maxAge = 15): Response {
  return Response.json(data, { status, headers: { ...CORS, 'cache-control': status === 200 ? `public, max-age=${maxAge}` : 'no-store' } });
}

const safeDecode = (v: string): string | null => {
  try {
    return decodeURIComponent(v);
  } catch {
    return null;
  }
};

const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });

/** Hashes and heights: a tx first, then a block. */
async function findHash(src: Source, id: string): Promise<'tx' | 'block' | null> {
  const [tx, block] = await Promise.all([src.tx(id).then(() => true, () => false), src.block(id).then(() => true, () => false)]);
  return tx ? 'tx' : block ? 'block' : null;
}

// ---------- widgets and share cards (src/embeds.tsx) ----------

/** Rank card data for an address on this chain's published rich list (not backfill ranks). */
async function altRank(c: ChainConf, site: Site, src: Source, deps: SiteDeps, ctx: ExecutionContext, address: string): Promise<RankData | null> {
  const chain = c.id as AltChain;
  const r = await safe((db) => alts.addressRank(db, chain, address), deps, null, 2000);
  if (!r || r.source !== 'rich_list' || !n(r.rank)) return null;
  const px = await Promise.all([src.stats().then((s) => s.priceUsd).catch(() => null), auxPrice(deps.db, ctx, chain).catch(() => null)]).then(([a, b]) => a ?? b ?? null);
  const coins = (n(r.balance) ?? 0) / UNIT;
  return { site: site.id, address, rank: Number(r.rank), balanceCoins: coins, usd: px ? coins * px : null, holders: null, label: null };
}

async function altEmbed(c: ChainConf, site: Site, deps: SiteDeps, ctx: ExecutionContext, req: Request, kind: string, q: URLSearchParams): Promise<Response> {
  const chain = c.id as AltChain;
  const theme = q.get('theme');
  const lim = embedLimit(q.get('limit'));
  const o = origin(site.id);
  return edgeCached(req, ctx, 60, async () => {
    const src = sourceFor(c, ctx);
    if (kind === 'price') {
      const [st, px] = await Promise.all([src.stats().catch(() => null), auxPrice(deps.db, ctx, chain).catch(() => null)]);
      const price = st?.priceUsd ?? px ?? null;
      return embedResponse(embedHtml(site.id, 'price', <PriceBody site={site.id} d={{ price, change24h: null, height: st?.height ?? null, marketCap: null }} />, theme));
    }
    if (kind === 'whales') {
      const rows = (await bigOf(deps, chain, '24h')).slice(0, lim);
      const list = rows.map((t) => ({ lead: ago(t.time), name: t.top ? cut(t.top, 8) : cut(t.txid, 8), href: `${o}/tx/${t.txid}`, amount: fmtCoins(t.value / UNIT, c.ticker), sub: `Block ${t.height.toLocaleString('en-US')}` }));
      return embedResponse(embedHtml(site.id, 'whales', <ListBody rows={list} empty="No large transactions in the last 24 hours." />, theme, 'largest, 24h'));
    }
    if (kind === 'richlist') {
      const r = await richPage(deps, chain, 1);
      const list = r.rows.slice(0, lim).map((x) => ({ lead: `#${x.rank}`, name: cut(x.address, 8), href: `${o}/address/${x.address}`, amount: fmtCoins(Number(unitsToCoins(x.balanceStr)), c.ticker) }));
      return embedResponse(embedHtml(site.id, 'richlist', <ListBody rows={list} empty="The rich list is not available yet." />, theme, 'by balance'));
    }
    return embedResponse(embedHtml(site.id, 'price', <p class="e">Unknown widget. See the widgets page on ScryptScan.</p>, theme), 404);
  });
}

async function handle(c: ChainConf, site: Site, req: Request, ctx: ExecutionContext, deps: SiteDeps): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, '') || '/';
  if (req.method === 'OPTIONS' && p.startsWith('/api/')) return new Response(null, { status: 204, headers: PREFLIGHT });
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  const src = sourceFor(c, ctx);
  const q = url.searchParams;
  const o = origin(site.id);

  if (p.startsWith('/api/v1/')) return api(c, src, p.slice(7), q, ctx, deps);
  const chain = c.id as AltChain;

  try {
    if (p.startsWith('/embed/')) return await altEmbed(c, site, deps, ctx, req, p.slice(7), q);
    const card = parseCardPath(p);
    if (card) {
      if (!looksLikeAddress(card.address, c)) return new Response('not found', { status: 404 });
      return await edgeCached(req, ctx, 3600, async () => cardResponse(site.id, card.fmt, await altRank(c, site, src, deps, ctx, card.address)), []);
    }
    if (p === '/') {
      return await edge(req, ctx, 30, async () => {
      const [stats, blocks, insc, big, top, cols, days, rich, richMeta, promo] = await Promise.all([
        // Price falls back to the merge-mining feed, the same number the hub and /merge-mining show.
        Promise.all([src.stats(), auxPrice(deps.db, ctx, chain)]).then(([st, px]) => ({ ...st, priceUsd: st.priceUsd ?? px })),
        src.blocks(undefined, 10),
        c.insc ? inscriptionsOf(c.insc, null, 1, 60, ctx).then((r) => r.items, () => []) : Promise.resolve(null),
        bigOf(deps, chain, '24h'),
        minersOf(deps, chain, 7),
        c.insc ? collectionsOf(c, deps, ctx).then((r) => r.rows, () => []) : Promise.resolve([]),
        daysOf(deps, chain, 9),
        richPage(deps, chain, 1).then((r) => r.rows.slice(0, 10), () => [] as RichRowV[]),
        richMetaOf(deps, chain),
        promoFor(deps.db, site.id),
      ]);
      return page(site, c, deps, '/', c.title, <HomePage c={c} stats={stats} blocks={blocks} insc={insc} big={big} miners={top} cols={cols} days={days} rich={rich} supply={richMeta?.supply ?? null} promo={<PromoRow site={site.id} sponsor={promo.sponsor} links={promo.affiliates} />} />, {
        hideSearch: true,
        title: c.title,
        description: c.description,
        jsonld: [websiteLd(site.name, o, site.tagline), organizationLd(site.name, o, `${o}/icon-${site.id}-512.png`)],
      });
      });
    }

    if (p === '/blocks') {
      const from = /^\d{1,9}$/.test(q.get('from') ?? '') ? Number(q.get('from')) : null;
      return await edge(req, ctx, from === null ? 30 : 600, async () => {
        const blocks = await src.blocks(from ?? undefined, 20);
        return page(site, c, deps, '/blocks', from === null ? `Latest ${c.name} blocks` : `${c.name} blocks from #${from}`, <BlocksPage c={c} blocks={blocks} from={from} />, {
          description: `The latest ${c.name} (${c.ticker}) blocks: height, time, transactions and size.`,
          crumbs: [['Home', '/'], ['Blocks', '/blocks']],
          noindex: from !== null,
        });
      }, { from });
    }

    if (p === '/mempool') {
      const mp = await mempoolOf(c, src, ctx);
      const res = page(site, c, deps, '/mempool', `${c.name} mempool`, <MempoolPage c={c} mp={mp} />, {
        description: `${c.name} (${c.ticker}) mempool: pending transactions, size and fee rates, live.`,
        crumbs: [['Home', '/'], ['Mempool', '/mempool']],
      });
      res.headers.set('cache-control', 'public, max-age=15');
      return res;
    }

    if (p === '/rich-list') {
      const pg = Math.max(1, Math.min(1000, Math.floor(Number(q.get('page'))) || 1));
      return await edge(req, ctx, 60, async () => {
        const [list, meta, progress] = await Promise.all([
          richPage(deps, chain, pg),
          richMetaOf(deps, chain),
          c.id === 'pep' ? safe((db) => alts.backfillProgress(db, chain), deps, null) : Promise.resolve(null),
        ]);
        const prog = progress && progress.tip ? { height: progress.height, tip: progress.tip, pct: progress.done ? 100 : progress.pct } : null;
        return page(site, c, deps, '/rich-list', pg > 1 ? `${c.name} rich list, page ${pg}` : `${c.name} rich list: top ${c.ticker} addresses`, <RichListPage c={c} rows={list.rows} total={list.total} page={pg} updated={list.updated} meta={meta} progress={prog} />, {
          description: `The richest ${c.name} (${c.ticker}) addresses ranked by balance, with the distribution of coins across holders. Free CSV and JSON.`,
          crumbs: [['Home', '/'], ['Rich list', '/rich-list']],
          noindex: pg > 1 || !list.rows.length,
          jsonld: list.rows.length
            ? [
                datasetLd({
                  name: `${c.name} rich list: top ${c.ticker} addresses`,
                  description: `The ${list.total.toLocaleString('en-US')} largest ${c.name} (${c.ticker}) addresses ranked by balance, with transaction counts and the distribution of coins across holders.`,
                  url: `${o}/rich-list`,
                  keywords: [c.name, c.ticker, 'rich list', 'top addresses'],
                  modified: list.updated,
                  download: [{ url: `${o}/rich-list.csv`, format: 'text/csv' }, { url: `${o}/api/v1/richlist`, format: 'application/json' }],
                }),
              ]
            : undefined,
        });
      }, { page: pg });
    }

    if (p === '/rich-list.csv') {
      return await edge(req, ctx, 300, async () => {
        const rows: RichRowV[] = [];
        for (let pg = 1; pg <= 100; pg++) {
          const r = await richPage(deps, chain, pg);
          rows.push(...r.rows);
          if (r.rows.length < RICH_PAGE || rows.length >= r.total) break;
        }
        // Exact string math: Dingocoin balances pass 2^53 and would round as numbers.
        const csv = 'rank,address,balance_' + c.ticker.toLowerCase() + ',tx_count\n' + rows.map((r) => `${r.rank},${r.address},${unitsToCoins(r.balanceStr)},${r.txCount ?? ''}`).join('\n') + '\n';
        return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${c.id}-rich-list.csv"`, ...CORS } });
      });
    }

    if (p === '/top-txs') {
      const range = rangeOf<TxRange>(q.get('range'), TX_RANGES, '24h');
      return await edge(req, ctx, 60, async () => {
        const rows = await bigOf(deps, chain, range === '24h' ? '24h' : '7d');
        return page(site, c, deps, '/top-txs', `Largest ${c.name} transactions, ${range}`, <TopTxsPage c={c} range={range} rows={rows} />, {
          description: `The largest ${c.name} (${c.ticker}) transactions in the last ${range === '24h' ? '24 hours' : '7 days'}, by value.`,
          crumbs: [['Home', '/'], ['Top transactions', '/top-txs']],
          noindex: range !== '24h',
        });
      }, { range });
    }

    if (p === '/miners') {
      const range = rangeOf<MinerRange>(q.get('range'), MINER_RANGES, '7d');
      return await edge(req, ctx, 60, async () => {
        const rows = await minersOf(deps, chain, range === '7d' ? 7 : 30);
        return page(site, c, deps, '/miners', `${c.name} miners, ${range}`, <MinersPage c={c} range={range} rows={rows} />, {
          description: `Who mines ${c.name} (${c.ticker}): share of blocks by coinbase payout address over the last ${range === '7d' ? '7' : '30'} days.`,
          crumbs: [['Home', '/'], ['Miners', '/miners']],
          noindex: range !== '7d',
        });
      }, { range });
    }

    if (p === '/stats') {
      const range = rangeOf<StatRange>(q.get('range'), STAT_RANGES, '30d');
      return await edge(req, ctx, 60, async () => {
        const days = await daysOf(deps, chain, STAT_DAYS[range]);
        return page(site, c, deps, '/stats', `${c.name} network stats`, <StatsPage c={c} range={range} days={days} />, {
          description: `${c.name} (${c.ticker}) charts: transactions, volume, blocks, difficulty and hashrate per day.`,
          jsonld: range === '30d' ? [datasetLd({ name: `${c.name} daily network statistics`, description: `Daily ${c.name} (${c.ticker}) transactions, transfer volume, blocks found, difficulty and estimated hashrate, computed from the chain by ${site.name}.`, url: `${o}/stats`, keywords: [c.name, c.ticker, 'hashrate', 'difficulty', 'transactions per day'], download: [{ url: `${o}/api/v1/stats/daily`, format: 'application/json' }] })] : undefined,
          crumbs: [['Home', '/'], ['Stats', '/stats']],
          noindex: range !== '30d',
        });
      }, { range });
    }

    if (p === '/collections' && c.insc) {
      const insc = c.insc;
      return await edge(req, ctx, 60, async () => {
        const r = await collectionsOf(c, deps, ctx);
        return page(site, c, deps, '/collections', `${c.name} inscription collections`, <CollectionsPage c={c} insc={insc} rows={r.rows} live={r.live} />, {
          description: `${c.name} inscription collections: supply, owners and every item.`,
          crumbs: [['Home', '/'], ['Collections', '/collections']],
          noindex: !r.rows.length,
        });
      });
    }

    // Slugs come from Nintondo as is (any characters, up to 120): the grid and sitemap link them
    // encoded, so the route takes any one encoded segment and keeps the slug's exact case.
    const cm = p.match(/^\/collection\/([^/]{1,400})$/);
    const slugRaw = cm ? safeDecode(cm[1]) : null;
    if (slugRaw && slugRaw.length <= 120 && c.insc) {
      const insc = c.insc;
      const pg = Math.max(1, Math.min(400, Math.floor(Number(q.get('page'))) || 1));
      return await edge(req, ctx, 60, async () => {
        const cols = await collectionsOf(c, deps, ctx);
        // Exact slug first; an old lowercased link still finds its collection.
        const col = cols.rows.find((x) => x.slug === slugRaw) ?? cols.rows.find((x) => x.slug.toLowerCase() === slugRaw.toLowerCase()) ?? null;
        const slug = col?.slug ?? slugRaw;
        const items = await collectionItems(insc, slug, pg, 24, ctx);
        if (!col && !items.count) return notFound(site, c, deps, p, `There is no ${c.name} collection called "${slug}".`);
        return page(site, c, deps, `/collection/${encodeURIComponent(slug)}`, `${col?.name ?? slug}: ${c.name} collection`, <CollectionPage c={c} insc={insc} col={col} slug={slug} items={items.items} count={items.count} page={pg} pages={items.pages} />, {
          description: `${col?.name ?? slug} on ${c.name}: ${items.count} inscriptions${col?.owners ? ` held by ${col.owners} owners` : ''}.`,
          crumbs: [['Home', '/'], ['Collections', '/collections'], [col?.name ?? slug, `/collection/${encodeURIComponent(slug)}`]],
          noindex: pg > 1,
        });
      }, { page: pg });
    }

    let m = p.match(/^\/block\/([0-9a-fA-F]{64}|\d{1,9})$/);
    if (m) {
      const [b, tip] = await Promise.all([src.block(m[1]), src.tip()]);
      const pg = Math.max(1, Math.min(Math.ceil(b.txCount / 25), Number(q.get('page')) || 1));
      const { txs, pageSize } = await src.blockTxs(b, pg);
      return final(tip > 0 && tip - b.height + 1 >= FINAL_CONFIRMATIONS, page(site, c, deps, `/block/${b.height}`, `${c.name} block #${b.height}`, <BlockPage c={c} b={b} txs={txs} tip={tip} page={pg} pageSize={pageSize} />, {
        description: `${c.name} block ${b.height}: ${b.txCount} transactions, mined ${new Date(b.time * 1000).toISOString().slice(0, 10)}.`,
        crumbs: [['Home', '/'], ['Blocks', '/blocks'], [`Block ${b.height}`, `/block/${b.height}`]],
        noindex: pg > 1 || !blockIndexable(b.time),
      }));
    }

    m = p.match(/^\/tx\/([0-9a-fA-F]{64})$/);
    if (m) {
      const [tx, tip, big] = await Promise.all([
        src.tx(m[1]),
        src.tip(),
        // Whale moves: the forward crawl keeps the largest transactions of each block in big_txs.
        safe((db) => db.prepare('SELECT 1 AS x FROM big_txs WHERE chain = ? AND txid = ?').bind(chain, m![1].toLowerCase()).first<{ x: number }>(), deps, null, 1500),
      ]);
      return final(tx.height !== null && tip > 0 && tip - tx.height + 1 >= FINAL_CONFIRMATIONS, page(site, c, deps, `/tx/${tx.txid}`, `${c.name} transaction ${tx.txid.slice(0, 12)}`, <TxPage c={c} tx={tx} tip={tip} />, {
        description: `${c.name} transaction ${tx.txid}: ${tx.vin.length} inputs, ${tx.vout.length} outputs${tx.height !== null ? `, block ${tx.height}` : ', unconfirmed'}.`,
        crumbs: [['Home', '/'], ['Transaction', `/tx/${tx.txid}`]],
        noindex: !txIndexable({ whale: !!big }),
      }));
    }

    m = p.match(/^\/address\/([0-9A-Za-z]{14,90})(\/inscriptions)?$/);
    if (m) {
      const a = m[1];
      const kind = await addressKind(a, c);
      if (!kind && (!looksLikeAddress(a, c) || !(await b58ChecksumOk(a)))) return notFound(site, c, deps, p, `That is not a ${c.name} address.`);
      if (m[2]) {
        if (!c.insc) return null;
        const pg = Math.max(1, Math.min(10000, Number(q.get('page')) || 1));
        const r = await inscriptionsOf(c.insc, a, pg, 24, ctx);
        return page(site, c, deps, `/address/${a}/inscriptions`, `Inscriptions held by ${a}`, <AddressInscPage c={c} insc={c.insc} address={a} items={r.items} count={r.count} page={pg} pages={r.pages} />, {
          description: `${r.count} ${c.name} inscriptions held by ${a}.`,
          crumbs: [['Home', '/'], ['Address', `/address/${a}`], ['Inscriptions', `/address/${a}/inscriptions`]],
          noindex: true,
        });
      }
      const cursor = q.get('after');
      const [info, list, tip, insc, rank, promo] = await Promise.all([
        src.address(a),
        src.addressTxs(a, cursor),
        src.tip(),
        c.insc && !cursor ? inscriptionsOf(c.insc, a, 1, 12, ctx).catch(() => null) : Promise.resolve(null),
        safe((db) => alts.addressRank(db, chain, a), deps, null, 2000),
        promoFor(deps.db, site.id),
      ]);
      // Dingocoin and Dogecoin share the D prefix: point an unused D address at DogecoinScan.
      const other =
        c.id === 'dingo' && info.txCount === 0 && a.startsWith('D') ? (
          <p class="note small">
            No {c.name} activity for this address. If it is a Dogecoin address, <a href={`/doge/address/${a}`}>view it on DogecoinScan</a>.
          </p>
        ) : undefined;
      const ranked = rank && n(rank.rank) && rank.source === 'rich_list' ? Number(rank.rank) : null;
      const promoEl = (
        <div class="rv-row rv-addr">
          {ranked && !cursor ? <ShareRank site={site.id} address={a} rank={ranked} /> : null}
          <SponsorSlot site={site.id} sponsor={promo.sponsor} />
          <BuySwap site={site.id} links={promo.affiliates} />
        </div>
      );
      return page(site, c, deps, `/address/${a}`, `${c.name} address ${a}`, <AddressPage c={c} info={info} kind={kind} txs={list.txs} next={list.next} cursor={cursor} total={list.total} tip={tip} insc={insc} other={<>{other}{promoEl}</>} rank={rank && n(rank.rank) ? { rank: Number(rank.rank), balance: n(rank.balance) ?? 0 } : null} />, {
        description: addressDescription({ chain: c.name, ticker: c.ticker, address: a, rank: rank && n(rank.rank) ? Number(rank.rank) : null, balanceCoins: info.balance / UNIT, txCount: info.txCount }),
        crumbs: [['Home', '/'], ...(rank && n(rank.rank) ? ([['Rich list', '/rich-list']] as [string, string][]) : []), ['Address', `/address/${a}`]],
        // The rich-list balance decides (the sitemap lists the same rows); a live balance counts too.
        noindex: !!cursor || !addressIndexable({ rank: rank && n(rank.rank) ? Number(rank.rank) : null, balance: Math.max(info.balance, n(rank?.balance) ?? 0) }),
        image: ranked && !cursor ? `/card/${a}.png?v=${ranked}` : undefined,
      });
    }

    m = p.match(/^\/inscription\/([0-9a-fA-F]{64}i\d{1,6})$/);
    if (m && c.insc) {
      const id = m[1].toLowerCase();
      const i = await inscriptionInfo(c.insc, id, ctx);
      const mime = (i.mime || '').toLowerCase();
      const textual = (mime.startsWith('text/plain') || mime.includes('json') || mime.startsWith('text/markdown')) && (i.file_size ?? 0) <= 20_000;
      const text = textual ? await inscriptionText(c.insc, id, ctx) : null;
      return page(site, c, deps, `/inscription/${id}`, `${c.name} inscription #${i.number}`, <InscriptionPage c={c} insc={c.insc} i={i} text={text} />, {
        description: `${c.name} inscription #${i.number} (${i.file_type}), created in block ${i.creation_block}.`,
        crumbs: [['Home', '/'], ['Inscription', `/inscription/${id}`]],
      });
    }

    if (p === '/search') return search(c, site, src, deps, (q.get('q') ?? '').trim());

    if (p === '/api') {
      return page(site, c, deps, '/api', `${c.name} API`, <ApiDocs c={c} origin={o} />, {
        description: `Free ${c.name} (${c.ticker}) JSON API: blocks, transactions, addresses${c.insc ? ', inscriptions' : ''} and stats. No key, CORS enabled.`,
        crumbs: [['Home', '/'], ['API', '/api']],
      });
    }

    if (p === '/about') {
      return page(
        site,
        c,
        deps,
        '/about',
        'About',
        <SiteAbout site={site}>
          <AboutText c={c} />
        </SiteAbout>,
        { description: `About ${site.name}: ${site.tagline}`, crumbs: [['Home', '/'], ['About', '/about']] },
      );
    }

    if (p === '/learn' || p.startsWith('/learn/')) {
      const g = guideRoute(site.id, p);
      if (g) return page(site, c, deps, p, g.title, g.body, { description: g.description, jsonld: g.jsonld, crumbs: g.crumbs });
    }

    // Static files and anything else: let the family fallback decide (404 page).
    if (p.includes('.') || p.startsWith('/notify')) return null;
    return page(site, c, deps, p, 'Not found', <NotFoundCard site={c.id} body={`There is no ${site.name} page at this address. Search the ${c.name} chain, or try one of these.`} placeholder="Address, tx or block" />, { noindex: true }, 404);
  } catch (e) {
    if (e instanceof NotFound) return notFound(site, c, deps, p, `Nothing on the ${c.name} chain matches that.`);
    const rid = requestId(req);
    logEvent('page_error', { request_id: rid, chain: c.id, path: p, error: String(e) }, 'error');
    return busy(page(
      site,
      c,
      deps,
      p,
      'Data source unavailable',
      <RetryCard status={503} requestId={rid} retry={p + url.search} body={<>{site.name} reads {c.name} data from {c.sources}, and it did not answer in time. Nothing is wrong with your request; it usually clears within a minute.</>} />,
      { noindex: true },
      503,
    ));
  }
}

/** Marks a deeply confirmed tx or block page as final, so the edge keeps it a week (src/lib/seo.ts edgeObject). */
function final(isFinal: boolean, res: Response): Response {
  if (isFinal && res.status === 200) res.headers.set(IMMUTABLE_HINT, 'immutable');
  return res;
}

/** Upstream outages: tell crawlers to come back (503 + Retry-After) and never cache the error. */
function busy(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set('retry-after', '120');
  out.headers.set('cache-control', 'no-store');
  return out;
}

function notFound(site: Site, c: ChainConf, deps: SiteDeps, p: string, body: string): Response {
  return page(site, c, deps, p, 'Not found', <Message title="Not found" body={body} />, { noindex: true }, 404);
}

async function search(c: ChainConf, site: Site, src: Source, deps: SiteDeps, q: string): Promise<Response> {
  if (!q) return redirect('/');
  const id = q.toLowerCase();
  if (c.insc && INSC_ID.test(id)) return redirect(`/inscription/${id}`);
  if (/^\d{1,9}$/.test(q)) {
    const tip = await src.tip().catch(() => Infinity);
    if (Number(q) <= tip) return redirect(`/block/${Number(q)}`);
  } else if (HEX64.test(q)) {
    const kind = await findHash(src, id);
    if (kind) return redirect(`/${kind}/${id}`);
  } else if ((await addressKind(q, c)) || (c.hrp && looksLikeAddress(q, c))) {
    return redirect(`/address/${c.hrp && q.toLowerCase().startsWith(c.hrp + '1') ? q.toLowerCase() : q}`);
  }
  return page(site, c, deps, '/search', `Search: ${q}`, <Message title="No results" body={<>Nothing on the {c.name} chain matches "{q}". Try an address, a transaction id, a block height or a block hash.</>} />, { q, noindex: true }, 404);
}

async function api(c: ChainConf, src: Source, p: string, q: URLSearchParams, ctx: Ctx, deps: SiteDeps): Promise<Response> {
  const chain = c.id as AltChain;
  try {
    if (p === '/stats') {
      // Same fallbacks as the home page: merge-mining price feed, and the tip block's difficulty.
      const [st, px, tip] = await Promise.all([src.stats(), auxPrice(deps.db, ctx, chain).catch(() => null), src.blocks(undefined, 1).catch(() => [])]);
      return jsonRes({ chain: c.name, ticker: c.ticker, ...st, difficulty: st.difficulty ?? tip[0]?.difficulty ?? null, priceUsd: st.priceUsd ?? px });
    }
    if (p === '/richlist') {
      const pg = Math.max(1, Math.min(1000, Math.floor(Number(q.get('page'))) || 1));
      const [list, meta] = await Promise.all([richPage(deps, chain, pg), richMetaOf(deps, chain)]);
      return jsonRes(
        {
          chain: c.name,
          ticker: c.ticker,
          page: pg,
          page_size: RICH_PAGE,
          total: list.total,
          updated_at: list.updated ?? meta?.at ?? null,
          source: meta?.source || null,
          supply: meta?.supply ?? null,
          distribution: pg === 1 ? (meta?.dist ?? null) : undefined,
          rows: list.rows.map((r) => ({ rank: r.rank, address: r.address, balance: r.balance, balance_str: r.balanceStr, tx_count: r.txCount })),
          ...(c.id === 'bells' && !list.rows.length ? { note: 'A full Bellscoin holder index needs a dedicated node; see /api/v1/top-txs and /api/v1/miners.' } : {}),
        },
        200,
        60,
      );
    }
    if (p === '/top-txs') {
      const range = rangeOf<TxRange>(q.get('range'), TX_RANGES, '24h');
      const rows = await bigOf(deps, chain, range === '24h' ? '24h' : '7d');
      return jsonRes({ chain: c.name, ticker: c.ticker, range, txs: rows.map((t) => ({ txid: t.txid, height: t.height, time: t.time, value: t.value, fee: t.fee, top_address: t.top })) }, 200, 60);
    }
    if (p === '/miners') {
      const range = rangeOf<MinerRange>(q.get('range'), MINER_RANGES, '7d');
      const rows = await minersOf(deps, chain, range === '7d' ? 7 : 30);
      return jsonRes({ chain: c.name, ticker: c.ticker, range, blocks: rows.reduce((s, m) => s + m.blocks, 0), miners: rows.map((m) => ({ address: m.address === '?' ? null : m.address, blocks: m.blocks, share_pct: +m.pct.toFixed(3) })) }, 200, 60);
    }
    if (p === '/stats/daily') {
      const days = Math.max(1, Math.min(365, Math.floor(Number(q.get('days'))) || 30));
      const rows = await daysOf(deps, chain, days);
      return jsonRes({ chain: c.name, ticker: c.ticker, days: rows.map((d) => ({ day: new Date(d.t * 1000).toISOString().slice(0, 10), txs: d.txs, volume: d.volume, volume_str: d.volumeStr, blocks: d.blocks, difficulty: d.difficulty, hashrate: d.hashrate })) }, 200, 60);
    }
    if (p === '/collections') {
      if (!c.insc) return jsonRes({ error: 'not found' }, 404);
      const r = await collectionsOf(c, deps, ctx);
      return jsonRes({ chain: c.name, source: r.live ? 'nintondo' : 'indexer', collections: r.rows }, 200, 300);
    }
    if (p === '/blocks') {
      const from = /^\d{1,9}$/.test(q.get('from') ?? '') ? Number(q.get('from')) : undefined;
      return jsonRes({ blocks: await src.blocks(from, 20) }, 200, from === undefined ? 15 : 300);
    }
    let m = p.match(/^\/block\/([0-9a-fA-F]{64}|\d{1,9})$/);
    if (m) {
      const [b, tip] = await Promise.all([src.block(m[1]), src.tip()]);
      const pg = Math.max(1, Math.min(Math.ceil(b.txCount / 25), Number(q.get('page')) || 1));
      const { txs, pageSize } = await src.blockTxs(b, pg);
      return jsonRes({ ...b, confirmations: tip - b.height + 1, page: pg, page_size: pageSize, txs }, 200, 60);
    }
    m = p.match(/^\/tx\/([0-9a-fA-F]{64})$/);
    if (m) {
      const [tx, tip] = await Promise.all([src.tx(m[1]), src.tip()]);
      return jsonRes({ ...tx, confirmations: tx.height === null ? 0 : tip - tx.height + 1 }, 200, tx.height === null ? 15 : 60);
    }
    m = p.match(/^\/address\/([0-9A-Za-z]{14,90})(\/txs|\/inscriptions)?$/);
    if (m) {
      const a = m[1];
      if (!(await addressKind(a, c)) && !looksLikeAddress(a, c)) return jsonRes({ error: `not a ${c.name} address` }, 400);
      if (m[2] === '/txs') {
        const r = await src.addressTxs(a, q.get('after'));
        return jsonRes({ address: a, txs: r.txs, next: r.next, total: r.total });
      }
      if (m[2] === '/inscriptions') {
        if (!c.insc) return jsonRes({ error: 'not found' }, 404);
        const pg = Math.max(1, Math.min(10000, Number(q.get('page')) || 1));
        const r = await inscriptionsOf(c.insc, a, pg, 24, ctx);
        return jsonRes({ address: a, count: r.count, pages: r.pages, page: pg, inscriptions: r.items }, 200, 60);
      }
      const info = await src.address(a);
      // *_str: exact base units as strings (Dingocoin amounts pass 2^53 and round as JSON numbers in JS).
      const { exact, ...rest } = info;
      return jsonRes({ ...rest, balance_str: exact?.balance ?? unitsStr(info.balance), received_str: exact?.received ?? unitsStr(info.received), sent_str: exact?.sent ?? unitsStr(info.sent) });
    }
    m = p.match(/^\/inscription\/([0-9a-fA-F]{64}i\d{1,6})$/);
    if (m && c.insc) {
      const i = await inscriptionInfo(c.insc, m[1].toLowerCase(), ctx);
      return jsonRes({ ...i, content_url: `${c.insc.content}/content/${i.id}`, preview_url: `${c.insc.content}/preview/${i.id}` }, 200, 300);
    }
    return jsonRes({ error: 'not found', docs: `${origin(c.id)}/api` }, 404);
  } catch (e) {
    if (e instanceof NotFound) return jsonRes({ error: 'not found' }, 404);
    return busy(jsonRes({ error: 'data source unavailable, try again shortly' }, 503));
  }
}

for (const id of LIVE_IDS) {
  const c = CHAINS[id]!;
  registerChain(id, (site, req, ctx, deps) => handle(c, site, req, ctx, deps));
}

// ---------- cross-chain search for the hub ----------

export interface EsploraHit {
  site: SiteId;
  kind: 'address' | 'tx' | 'block' | 'inscription';
  href: string; // /{siteId}/path, resolved by the worker's link rewriter
  text: string;
}

/**
 * Which live Esplora-style chains know `q` (address, txid, block hash or inscription id). Each check
 * is bounded to a few seconds; unknown or failed lookups are left out. Heights are not checked: every
 * chain has most heights.
 */
export async function esploraSearchHits(q: string, ctx?: Ctx, timeoutMs = 5000): Promise<EsploraHit[]> {
  const s = q.trim();
  if (!s) return [];
  const within = <T,>(p: Promise<T>) => Promise.race([p, new Promise<T>((_, r) => setTimeout(() => r(new Error('timeout')), timeoutMs))]);
  const hits: EsploraHit[] = [];
  await Promise.all(
    LIVE_IDS.map(async (id) => {
      const c = CHAINS[id]!;
      const src = sourceFor(c, ctx);
      const name = SITES[id].chain;
      try {
        const lower = s.toLowerCase();
        if (c.insc && INSC_ID.test(lower)) {
          await within(inscriptionInfo(c.insc, lower, ctx));
          hits.push({ site: id, kind: 'inscription', href: `/${id}/inscription/${lower}`, text: `${name} inscription ${lower.slice(0, 12)}…` });
        } else if (HEX64.test(s)) {
          const kind = await within(findHash(src, lower));
          if (kind) hits.push({ site: id, kind, href: `/${id}/${kind}/${lower}`, text: `${name} ${kind === 'tx' ? 'transaction' : 'block'} ${lower.slice(0, 16)}…` });
        } else if (await addressKind(s, c)) {
          // Version bytes overlap between chains (D is Dingocoin, Dogecoin and Bellscoin P2SH): ask the chain.
          const a = await within(src.address(c.hrp && lower.startsWith(c.hrp + '1') ? lower : s));
          if (a.txCount + a.pendingTxs > 0) hits.push({ site: id, kind: 'address', href: `/${id}/address/${a.address}`, text: `${name} address ${shortAddr(a.address)}` });
        }
      } catch {
        // not on this chain, or the source is down
      }
    }),
  );
  return hits.sort((a, b) => LIVE_IDS.indexOf(a.site) - LIVE_IDS.indexOf(b.site));
}

const shortAddr = (a: string) => (a.length > 20 ? `${a.slice(0, 10)}…${a.slice(-6)}` : a);
