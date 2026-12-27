// Live explorers for bellscoinscan.com, pepecoinscan.com and dingocoinscan.com. Each chain registers a
// handler with views/soon.tsx; anything a handler does not answer (POST /notify, unknown methods)
// falls through to the family fallback there. Imported once from worker.tsx.
import type { Child } from 'hono/jsx';
import { registerChain, renderSite, SiteAbout, type SiteDeps } from '../views/soon';
import { origin, SITES, type Site, type SiteId } from '../lib/sites';
import type { PageMeta } from '../views/layout';
import { CHAINS, LIVE_IDS, type ChainConf } from './config';
import { addressKind, collectionItems, collectionsLive, HEX64, INSC_ID, inscriptionInfo, inscriptionsOf, inscriptionText, looksLikeAddress, mempoolOf, NotFound, sourceFor, type Ctx, type Source } from './source';
import { AboutText, AddressInscPage, AddressPage, ApiDocs, BlockPage, BlocksPage, HomePage, InscriptionPage, Message, TxPage } from './views';
import * as alts from '../alts';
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

function page(site: Site, c: ChainConf, deps: SiteDeps, path: string, title: string, body: Child, opts: Partial<PageMeta> = {}, status = 200): Response {
  return renderSite(site, deps, path, title, body, { nav: navFor(c), sources: c.sources, ...opts }, status);
}

// ---------- indexer data (DB_ALTS) ----------

type AltChain = Parameters<typeof alts.richList>[1];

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

function dayTs(d: unknown): number {
  if (typeof d === 'number') return d > 1e11 ? Math.floor(d / 1000) : d;
  const t = Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? t / 1000 : 0;
}

function distOf(d: unknown): DistV | null {
  if (!d || typeof d !== 'object') return null;
  const o = d as { tiers?: unknown; bands?: unknown };
  const tiers = Array.isArray(o.tiers) ? o.tiers.filter((t) => n(t?.n) !== null && n(t?.bal) !== null).map((t) => ({ n: n(t.n)!, bal: n(t.bal)! })) : [];
  const bands = Array.isArray(o.bands) ? o.bands.filter((b) => n(b?.min) !== null && n(b?.n) !== null).map((b) => ({ min: n(b.min)!, max: n(b.max), n: n(b.n)!, bal: n(b.bal) ?? 0 })) : [];
  return tiers.length || bands.length ? { tiers, bands } : null;
}

async function richPage(deps: SiteDeps, chain: AltChain, pg: number) {
  const r = await safe((db) => alts.richList(db, chain, pg), deps, null);
  const rows: RichRowV[] = (r?.rows ?? []).map((x) => ({ rank: Number(x.rank), address: String(x.address), balance: n(x.balance) ?? 0, txCount: n(x.tx_count) }));
  return { rows, total: n(r?.total) ?? rows.length, updated: n(r?.updated_at) };
}

async function richMetaOf(deps: SiteDeps, chain: AltChain) {
  const m = await safe((db) => alts.richMeta(db, chain), deps, null);
  return m ? { source: String(m.source ?? ''), supply: n(m.supply), dist: distOf(m.dist), at: n(m.at) ?? 0 } : null;
}

async function bigOf(deps: SiteDeps, chain: AltChain, hours: number): Promise<BigTxV[]> {
  const r = await safe((db) => alts.bigTxs(db, chain, hours), deps, []);
  return r.map((t) => ({ txid: String(t.txid), height: Number(t.height), time: Number(t.time), value: n(t.value) ?? 0, fee: n(t.fee), top: t.top_address ? String(t.top_address) : null }));
}

async function minersOf(deps: SiteDeps, chain: AltChain, days: number): Promise<MinerV[]> {
  const r = await safe((db) => alts.miners(db, chain, days), deps, []);
  const total = r.reduce((s, m) => s + (n(m.blocks) ?? 0), 0) || 1;
  // Share is computed here from block counts, so it is percent whatever unit the data layer uses.
  return r
    .map((m) => ({ address: String(m.address), blocks: n(m.blocks) ?? 0, pct: ((n(m.blocks) ?? 0) / total) * 100 }))
    .sort((a, b) => b.blocks - a.blocks);
}

async function daysOf(deps: SiteDeps, chain: AltChain, days: number): Promise<DayV[]> {
  const r = await safe((db) => alts.statsDaily(db, chain, days), deps, []);
  return r
    .map((d) => ({ t: dayTs(d.day), txs: n(d.txs), volume: n(d.volume), difficulty: n(d.difficulty), hashrate: n(d.hashrate), blocks: n(d.blocks) }))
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
async function edge(req: Request, ctx: ExecutionContext, ttl: number, build: () => Promise<Response>): Promise<Response> {
  if (req.method !== 'GET') return build();
  const key = new Request(req.url, { method: 'GET' });
  const cache = caches.default;
  const hit = await cache.match(key).catch(() => undefined);
  if (hit) return hit;
  const res = await build();
  if (res.status !== 200) return res;
  const out = new Response(res.body, res);
  out.headers.set('cache-control', `public, max-age=${ttl}`);
  ctx.waitUntil(cache.put(key, out.clone()).catch(() => {}));
  return out;
}

function jsonRes(data: unknown, status = 200, maxAge = 15): Response {
  return Response.json(data, { status, headers: { ...CORS, 'cache-control': status === 200 ? `public, max-age=${maxAge}` : 'no-store' } });
}

const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });

/** Hashes and heights: a tx first, then a block. */
async function findHash(src: Source, id: string): Promise<'tx' | 'block' | null> {
  const [tx, block] = await Promise.all([src.tx(id).then(() => true, () => false), src.block(id).then(() => true, () => false)]);
  return tx ? 'tx' : block ? 'block' : null;
}

async function handle(c: ChainConf, site: Site, req: Request, ctx: ExecutionContext, deps: SiteDeps): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, '') || '/';
  if (req.method === 'OPTIONS' && p.startsWith('/api/')) return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  const src = sourceFor(c, ctx);
  const q = url.searchParams;
  const o = origin(site.id);

  if (p.startsWith('/api/v1/')) return api(c, src, p.slice(7), q, ctx, deps);
  const chain = c.id as AltChain;

  try {
    if (p === '/') {
      return await edge(req, ctx, 30, async () => {
      const [stats, blocks, insc, big, top, cols] = await Promise.all([
        src.stats(),
        src.blocks(undefined, 10),
        c.insc ? inscriptionsOf(c.insc, null, 1, 60, ctx).then((r) => r.items, () => []) : Promise.resolve(null),
        bigOf(deps, chain, 24),
        minersOf(deps, chain, 7),
        c.insc ? collectionsOf(c, deps, ctx).then((r) => r.rows, () => []) : Promise.resolve([]),
      ]);
      return page(site, c, deps, '/', c.title, <HomePage c={c} stats={stats} blocks={blocks} insc={insc} big={big} miners={top} cols={cols} />, {
        hideSearch: true,
        title: c.title,
        description: c.description,
        jsonld: [
          {
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: site.name,
            url: o + '/',
            potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${o}/search?q={search_term_string}` }, 'query-input': 'required name=search_term_string' },
          },
        ],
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
      });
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
        const prog = progress ? { height: Number(progress.height), tip: Number(progress.tip), pct: progress.tip ? Math.min(100, (Number(progress.height) / Number(progress.tip)) * 100) : 0 } : null;
        return page(site, c, deps, '/rich-list', pg > 1 ? `${c.name} rich list, page ${pg}` : `${c.name} rich list: top ${c.ticker} addresses`, <RichListPage c={c} rows={list.rows} total={list.total} page={pg} updated={list.updated} meta={meta} progress={prog} />, {
          description: `The richest ${c.name} (${c.ticker}) addresses ranked by balance, with the distribution of coins across holders. Free CSV and JSON.`,
          crumbs: [['Home', '/'], ['Rich list', '/rich-list']],
          noindex: pg > 1 || !list.rows.length,
        });
      });
    }

    if (p === '/rich-list.csv') {
      return await edge(req, ctx, 300, async () => {
        const rows: RichRowV[] = [];
        for (let pg = 1; pg <= 100; pg++) {
          const r = await richPage(deps, chain, pg);
          rows.push(...r.rows);
          if (r.rows.length < RICH_PAGE || rows.length >= r.total) break;
        }
        const coins = (v: number) => (v / 1e8).toFixed(8);
        const csv = 'rank,address,balance_' + c.ticker.toLowerCase() + ',tx_count\n' + rows.map((r) => `${r.rank},${r.address},${coins(r.balance)},${r.txCount ?? ''}`).join('\n') + '\n';
        return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${c.id}-rich-list.csv"`, ...CORS } });
      });
    }

    if (p === '/top-txs') {
      const range = rangeOf<TxRange>(q.get('range'), TX_RANGES, '24h');
      return await edge(req, ctx, 60, async () => {
        const rows = await bigOf(deps, chain, range === '24h' ? 24 : 168);
        return page(site, c, deps, '/top-txs', `Largest ${c.name} transactions, ${range}`, <TopTxsPage c={c} range={range} rows={rows} />, {
          description: `The largest ${c.name} (${c.ticker}) transactions in the last ${range === '24h' ? '24 hours' : '7 days'}, by value.`,
          crumbs: [['Home', '/'], ['Top transactions', '/top-txs']],
          noindex: range !== '24h',
        });
      });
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
      });
    }

    if (p === '/stats') {
      const range = rangeOf<StatRange>(q.get('range'), STAT_RANGES, '30d');
      return await edge(req, ctx, 60, async () => {
        const days = await daysOf(deps, chain, STAT_DAYS[range]);
        return page(site, c, deps, '/stats', `${c.name} network stats`, <StatsPage c={c} range={range} days={days} />, {
          description: `${c.name} (${c.ticker}) charts: transactions, volume, blocks, difficulty and hashrate per day.`,
          crumbs: [['Home', '/'], ['Stats', '/stats']],
          noindex: range !== '30d',
        });
      });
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

    let cm = p.match(/^\/collection\/([a-z0-9][a-z0-9_.-]{0,95})$/i);
    if (cm && c.insc) {
      const insc = c.insc;
      const slug = decodeURIComponent(cm[1]).toLowerCase();
      const pg = Math.max(1, Math.min(400, Math.floor(Number(q.get('page'))) || 1));
      return await edge(req, ctx, 60, async () => {
        const [cols, items] = await Promise.all([collectionsOf(c, deps, ctx), collectionItems(insc, slug, pg, 24, ctx)]);
        const col = cols.rows.find((x) => x.slug === slug) ?? null;
        if (!col && !items.count) return notFound(site, c, deps, p, `There is no ${c.name} collection called "${slug}".`);
        return page(site, c, deps, `/collection/${slug}`, `${col?.name ?? slug}: ${c.name} collection`, <CollectionPage c={c} insc={insc} col={col} slug={slug} items={items.items} count={items.count} page={pg} pages={items.pages} />, {
          description: `${col?.name ?? slug} on ${c.name}: ${items.count} inscriptions${col?.owners ? ` held by ${col.owners} owners` : ''}.`,
          crumbs: [['Home', '/'], ['Collections', '/collections'], [col?.name ?? slug, `/collection/${slug}`]],
          noindex: pg > 1,
        });
      });
    }

    let m = p.match(/^\/block\/([0-9a-fA-F]{64}|\d{1,9})$/);
    if (m) {
      const [b, tip] = await Promise.all([src.block(m[1]), src.tip()]);
      const pg = Math.max(1, Math.min(Math.ceil(b.txCount / 25), Number(q.get('page')) || 1));
      const { txs, pageSize } = await src.blockTxs(b, pg);
      return page(site, c, deps, `/block/${b.height}`, `${c.name} block #${b.height}`, <BlockPage c={c} b={b} txs={txs} tip={tip} page={pg} pageSize={pageSize} />, {
        description: `${c.name} block ${b.height}: ${b.txCount} transactions, mined ${new Date(b.time * 1000).toISOString().slice(0, 10)}.`,
        crumbs: [['Home', '/'], ['Blocks', '/blocks'], [`Block ${b.height}`, `/block/${b.height}`]],
        noindex: pg > 1,
      });
    }

    m = p.match(/^\/tx\/([0-9a-fA-F]{64})$/);
    if (m) {
      const [tx, tip] = await Promise.all([src.tx(m[1]), src.tip()]);
      return page(site, c, deps, `/tx/${tx.txid}`, `${c.name} transaction ${tx.txid.slice(0, 12)}`, <TxPage c={c} tx={tx} tip={tip} />, {
        description: `${c.name} transaction ${tx.txid}: ${tx.vin.length} inputs, ${tx.vout.length} outputs${tx.height !== null ? `, block ${tx.height}` : ', unconfirmed'}.`,
        crumbs: [['Home', '/'], ['Transaction', `/tx/${tx.txid}`]],
      });
    }

    m = p.match(/^\/address\/([0-9A-Za-z]{14,90})(\/inscriptions)?$/);
    if (m) {
      const a = m[1];
      const kind = await addressKind(a, c);
      if (!kind && !looksLikeAddress(a, c)) return notFound(site, c, deps, p, `That is not a ${c.name} address.`);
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
      const [info, list, tip, insc, rank] = await Promise.all([
        src.address(a),
        src.addressTxs(a, cursor),
        src.tip(),
        c.insc && !cursor ? inscriptionsOf(c.insc, a, 1, 12, ctx).catch(() => null) : Promise.resolve(null),
        safe((db) => alts.addressRank(db, chain, a), deps, null, 2000),
      ]);
      // Dingocoin and Dogecoin share the D prefix: point an unused D address at DogecoinScan.
      const other =
        c.id === 'dingo' && info.txCount === 0 && a.startsWith('D') ? (
          <p class="note small">
            No {c.name} activity for this address. If it is a Dogecoin address, <a href={`/doge/address/${a}`}>view it on DogecoinScan</a>.
          </p>
        ) : undefined;
      return page(site, c, deps, `/address/${a}`, `${c.name} address ${a}`, <AddressPage c={c} info={info} kind={kind} txs={list.txs} next={list.next} cursor={cursor} total={list.total} tip={tip} insc={insc} other={other} rank={rank && n(rank.rank) ? { rank: Number(rank.rank), balance: n(rank.balance) ?? 0 } : null} />, {
        description: `${c.name} address ${a}: balance, total received and sent, and transaction history${c.insc ? ', plus inscriptions held' : ''}.`,
        crumbs: [['Home', '/'], ['Address', `/address/${a}`]],
        noindex: !!cursor || info.txCount === 0,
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

    if (p === '/robots.txt') return new Response(`User-agent: *\nAllow: /\nDisallow: /search\nDisallow: /api/v1/\nSitemap: ${o}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain' } });
    if (p === '/sitemap.xml') {
      return await edge(req, ctx, 3600, async () => {
        const fixed = ['/', '/blocks', '/rich-list', '/top-txs', '/miners', '/stats', '/mempool', ...(c.insc ? ['/collections'] : []), '/about', '/api'];
        // Collections from the indexer or the registry, and the top 1,000 rich-list addresses.
        const [cols, rich] = await Promise.all([
          c.insc ? collectionsOf(c, deps, ctx).then((r) => r.rows.slice(0, 500).map((x) => `/collection/${encodeURIComponent(x.slug)}`)) : Promise.resolve([] as string[]),
          (async () => {
            const out: string[] = [];
            for (let pg = 1; pg <= Math.ceil(1000 / RICH_PAGE); pg++) {
              const r = await richPage(deps, chain, pg);
              out.push(...r.rows.map((x) => `/address/${x.address}`));
              if (r.rows.length < RICH_PAGE || out.length >= 1000) break;
            }
            return out.slice(0, 1000);
          })(),
        ]);
        const esc = (u: string) => u.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        const urls = [...fixed, ...cols, ...rich].map((u) => `<url><loc>${esc(o + u)}</loc></url>`).join('');
        return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, { headers: { 'content-type': 'application/xml' } });
      });
    }

    // Static files and anything else: let the family fallback decide (404 page).
    if (p.includes('.') || p.startsWith('/notify')) return null;
    return notFound(site, c, deps, p, 'There is nothing at this address.');
  } catch (e) {
    if (e instanceof NotFound) return notFound(site, c, deps, p, `Nothing on the ${c.name} chain matches that.`);
    console.error('esplora', c.id, p, String(e));
    return page(
      site,
      c,
      deps,
      p,
      'Data source unavailable',
      <Message title="The data source is not answering" body={<>{site.name} reads {c.name} data from {c.sources}, and it did not answer in time. Please try again in a minute.</>} />,
      { noindex: true },
      503,
    );
  }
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
    if (p === '/stats') return jsonRes({ chain: c.name, ticker: c.ticker, ...(await src.stats()) });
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
          rows: list.rows.map((r) => ({ rank: r.rank, address: r.address, balance: r.balance, tx_count: r.txCount })),
          ...(c.id === 'bells' && !list.rows.length ? { note: 'A full Bellscoin holder index needs a dedicated node; see /api/v1/top-txs and /api/v1/miners.' } : {}),
        },
        200,
        60,
      );
    }
    if (p === '/top-txs') {
      const range = rangeOf<TxRange>(q.get('range'), TX_RANGES, '24h');
      const rows = await bigOf(deps, chain, range === '24h' ? 24 : 168);
      return jsonRes({ chain: c.name, ticker: c.ticker, range, txs: rows.map((t) => ({ txid: t.txid, height: t.height, time: t.time, value: t.value, fee: t.fee, top_address: t.top })) }, 200, 60);
    }
    if (p === '/miners') {
      const range = rangeOf<MinerRange>(q.get('range'), MINER_RANGES, '7d');
      const rows = await minersOf(deps, chain, range === '7d' ? 7 : 30);
      return jsonRes({ chain: c.name, ticker: c.ticker, range, blocks: rows.reduce((s, m) => s + m.blocks, 0), miners: rows.map((m) => ({ address: m.address, blocks: m.blocks, share_pct: +m.pct.toFixed(3) })) }, 200, 60);
    }
    if (p === '/stats/daily') {
      const days = Math.max(1, Math.min(365, Math.floor(Number(q.get('days'))) || 30));
      const rows = await daysOf(deps, chain, days);
      return jsonRes({ chain: c.name, ticker: c.ticker, days: rows.map((d) => ({ day: new Date(d.t * 1000).toISOString().slice(0, 10), txs: d.txs, volume: d.volume, blocks: d.blocks, difficulty: d.difficulty, hashrate: d.hashrate })) }, 200, 60);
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
      return jsonRes(await src.address(a));
    }
    m = p.match(/^\/inscription\/([0-9a-fA-F]{64}i\d{1,6})$/);
    if (m && c.insc) {
      const i = await inscriptionInfo(c.insc, m[1].toLowerCase(), ctx);
      return jsonRes({ ...i, content_url: `${c.insc.content}/content/${i.id}`, preview_url: `${c.insc.content}/preview/${i.id}` }, 200, 300);
    }
    return jsonRes({ error: 'not found', docs: `${origin(c.id)}/api` }, 404);
  } catch (e) {
    if (e instanceof NotFound) return jsonRes({ error: 'not found' }, 404);
    return jsonRes({ error: 'data source unavailable, try again shortly' }, 503);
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
