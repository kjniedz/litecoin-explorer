// Entry point. One Worker serves the whole scanner family (src/lib/sites.ts); the hostname picks the site:
//   scryptscan.com            hub: all-chains home, cross-chain search, API docs, API Pro, MCP, About
//   scryptscan.com/{coin}/*   301 to that coin's own domain (litecoinscan.com, dogecoinscan.com, ...)
//   litecoinscan.com/*        the per-coin app in index.tsx for Litecoin (same for dogecoinscan.com)
//   other chain domains       their own handlers (views/soon.tsx routes them)
// Pages link to other sites as /{siteId}/path (data-root links point at the hub); the response
// rewriter turns those into absolute URLs for the right domain.
import type { Child } from 'hono/jsx';
import type { Env, RichRow } from './lib/types';
import { coinApp, coinScheduled, useEnv } from './index';
import { COIN_IDS, COINS, coinById, type CoinId } from './lib/coin';
import { runAs } from './lib/ctx';
import { chain } from './lib/chain';
import { getStats } from './lib/jobs';
import { HIDE_SCORE } from './lib/labels';
import { mweb } from './lib/mweb';
import { Layout, type PageMeta } from './views/layout';
import { HubPage, HubSearchPage, McpPage, type HubCoin, type HubHit } from './views/hub';
import { handleMcp, toolList, type ApiCall, type McpContext } from './mcp';
import { clientHash, rateLimit } from './lib/labels';
import { checkInvoice, claimInvoice, createInvoice, gate, getInvoice, keyFrom, LIMITS, lookupKey, mintKey, sweepInvoices, type BillingEnv, type PayCoin } from './lib/billing';
import { AboutPage, DevelopersPage, FAQ, InvoicePage, PricingPage } from './views/site';
import { CHAIN_SITE_IDS, origin, originFrom, SITES, siteForHost, siteOfPath, type Site, type SiteId } from './lib/sites';
import { chainSiteFetch } from './views/soon';
import './views/litvm';
import { esploraSearchHits } from './esplora';
import { miningRoute, MINING_PATHS } from './views/mining-hub';
import { altsAdmin, altsScheduled, ALTS_CRON, HOURLY_CRON } from './alts';
import { altSummary } from './lib/hubtiles';
import { auxPrice } from './lib/aux';
import { edgeSwr } from './lib/seo';
import { seoFiles } from './sitemap';
import { guideRoute } from './views/learn';

export interface RootEnv extends Omit<Env, 'DB'> {
  DB_LTC: D1Database;
  DB_DOGE: D1Database;
  DB_ALTS: D1Database; // Bellscoin, Pepecoin, Dingocoin (rich lists, big txs, miners, stats)
  HUB_NAME?: string;
  /** Redirect-only deployment (the old Dogecoin Worker): send everything to REDIRECT_TO/{REDIRECT_COIN}/... */
  REDIRECT_TO?: string;
  REDIRECT_COIN?: string;
}

/** Files in public/, served at the root for every coin. */
const ASSET_IDS = ['ltc', 'doge', 'bells', 'pep', 'dingo', 'litvm'];
const ASSETS = new Set([
  ...['style.css', 'app.js', 'favicon.svg', 'logo.svg', 'og.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'site.webmanifest', 'opensearch.xml'],
  ...ASSET_IDS.flatMap((id) => [`favicon-${id}.svg`, `og-${id}.png`, `apple-touch-icon-${id}.png`, `icon-${id}-192.png`, `icon-${id}-512.png`, `site-${id}.webmanifest`, `opensearch-${id}.xml`]),
]);

const root = (env: RootEnv) => env.SITE_URL.replace(/\/$/, '');
const dbFor = (env: RootEnv, id: CoinId): D1Database => (env as unknown as Record<string, D1Database>)[`DB_${id.toUpperCase()}`];
const hubName = (env: RootEnv) => env.HUB_NAME || 'ScryptScan';

function coinLinks(env: RootEnv, on?: SiteId) {
  return CHAIN_SITE_IDS.map((id) => ({ id, name: SITES[id].chain, url: `/${id}`, on: id === on }));
}

function coinEnv(env: RootEnv, id: CoinId, plan: 'free' | 'pro' = 'free'): Env {
  return {
    ...(env as unknown as Env),
    DB: dbFor(env, id),
    CHAIN: id,
    SITE_NAME: SITES[id].name,
    SITE_URL: origin(id),
    ROOT_URL: origin(id),
    HUB_NAME: SITES[id].name,
    API_PLAN: plan,
    SISTER_URL: undefined,
    SISTER_NAME: undefined,
    COIN_LINKS: coinLinks(env, id),
  };
}

/** Run fn as coin `id`: AsyncLocalStorage context plus the legacy module setters. */
function asCoin<T>(env: RootEnv, id: CoinId, fn: (e: Env) => T, plan: 'free' | 'pro' = 'free'): T {
  const e = coinEnv(env, id, plan);
  return runAs({ coin: id, db: e.DB }, () => {
    useEnv(e);
    return fn(e);
  });
}

// ---------- cross-site links ----------

/** Paths a chain domain answers itself even when linked with data-root. */
const CHAIN_LOCAL = new Set(['about', 'mcp', 'api']);

/**
 * Resolve a root-relative link written on site `cur`: /{siteId}/x goes to that site's domain (or stays
 * relative when it is this site), data-root links on a chain domain go to the hub. null = leave as is.
 */
function resolveLink(v: string | null, dataRoot: boolean, cur: Site, url: URL, hubOnly = false): string | null {
  if (!v || !v.startsWith('/') || v.startsWith('//')) return null;
  const id = siteOfPath(v);
  if (id) {
    let rest = v.slice(id.length + 1);
    if (!rest.startsWith('/')) rest = '/' + rest;
    return id === cur.id ? rest : originFrom(id, url.hostname, url.port) + rest;
  }
  if (cur.id !== 'hub' && dataRoot) {
    const first = v.slice(1).split(/[/?#]/)[0];
    if (!hubOnly && (CHAIN_LOCAL.has(first) || ASSETS.has(first))) return null;
    return originFrom('hub', url.hostname, url.port) + v;
  }
  return null;
}

class Linker {
  constructor(private attr: string, private cur: Site, private url: URL) {}
  element(el: Element) {
    const hubOnly = el.hasAttribute('data-hub');
    const v = resolveLink(el.getAttribute(this.attr), hubOnly || el.hasAttribute('data-root'), this.cur, this.url, hubOnly);
    if (v) el.setAttribute(this.attr, v);
  }
}

function rewrite(res: Response, cur: Site, url: URL): Response {
  const fixed = resolveLink(res.headers.get('location'), false, cur, url);
  if (fixed) {
    res = new Response(res.body, res);
    res.headers.set('location', fixed);
  }
  if (!(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  return new HTMLRewriter()
    .on('a[href]', new Linker('href', cur, url))
    .on('link[href]', new Linker('href', cur, url))
    .on('form[action]', new Linker('action', cur, url))
    .transform(res);
}

async function coinFetch(id: CoinId, req: Request, env: RootEnv, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  // JSON API: key check and rate limit before the coin app sees the request.
  let plan: 'free' | 'pro' = 'free';
  let extra: Record<string, string> = {};
  if (url.pathname.startsWith('/api/v1/')) {
    const g = await gate(req, env.DB_LTC, { free: env.RL_FREE, pro: env.RL_PRO }, root(env));
    if (g.res) return g.res;
    plan = g.plan;
    extra = g.headers;
  }
  let res = await asCoin(env, id, (e) => coinApp.fetch(req, e, ctx), plan);
  if (Object.keys(extra).length) {
    res = new Response(res.body, res);
    for (const [k, v] of Object.entries(extra)) res.headers.set(k, v);
  }
  return res;
}

// ---------- all-chains pages ----------

function hubPage(env: RootEnv, path: string, title: string, body: Child, opts: Partial<PageMeta> = {}, status = 200): Response {
  const meta: PageMeta = { title, path, site: hubName(env), brand: hubName(env), siteUrl: root(env), rootUrl: root(env), hub: true, siteId: 'hub', coins: coinLinks(env), donate: { ltc: env.DONATE_LTC, doge: env.DONATE_DOGE }, ...opts };
  const html = '<!doctype html>' + String(<Layout meta={meta}>{body}</Layout>);
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function hubCoin(env: RootEnv, id: CoinId, ctx: ExecutionContext): Promise<HubCoin> {
  return asCoin(env, id, async (e) => {
    const [stats, top, dist, mw] = await Promise.all([
      getStats(e, ctx).catch(() => null),
      e.DB.prepare('SELECT rank, address, balance, updated_at FROM rich_list ORDER BY rank LIMIT 5').all<RichRow>().then((r) => r.results).catch(() => [] as RichRow[]),
      e.DB.prepare('SELECT COALESCE(TOTAL(CASE WHEN rank <= 10 THEN balance END), 0) AS top10, COALESCE(TOTAL(CASE WHEN rank <= 100 THEN balance END), 0) AS top100, COUNT(*) AS n FROM rich_list')
        .first<{ top10: number; top100: number; n: number }>()
        .catch(() => null),
      id === 'ltc' ? mweb.supply(ctx).then((x) => x.currentLitoshi).catch(() => null) : Promise.resolve(null),
    ]);
    const names = new Map<string, string>();
    if (top.length) {
      const { results } = await e.DB.prepare(
        `SELECT address, name FROM labels WHERE address IN (${top.map(() => '?').join(',')}) AND status != 'hidden' AND score > ? AND category != 'cluster' ORDER BY status = 'verified' DESC, score DESC`,
      )
        .bind(...top.map((r) => r.address), HIDE_SCORE)
        .all<{ address: string; name: string }>();
      for (const r of results) if (!names.has(r.address)) names.set(r.address, r.name);
    }
    return { coin: COINS[id], base: `/${id}`, stats, top, topNames: names, dist, mweb: mw };
  });
}

const HEX64 = /^[0-9a-fA-F]{64}$/;

async function hubSearch(env: RootEnv, q: string, ctx: ExecutionContext): Promise<Response> {
  const back = (to: string) => new Response(null, { status: 302, headers: { location: to } });
  if (!q) return back('/');
  const hits: HubHit[] = [];
  const timeout = <T,>(p: Promise<T>) => Promise.race([p, new Promise<T>((_, r) => setTimeout(() => r(new Error('timeout')), 6000))]);
  // Litecoin addresses are unique to Litecoin.
  const ltc = COINS.ltc;
  if (ltc.isPrivate(q) || ltc.isAddress(q)) return back(`/ltc/address/${encodeURIComponent(ltc.normalize(q))}`);
  // Dogecoin's version bytes are shared: Dingocoin P2PKH and Bellscoin P2SH also start with D, and
  // PEP and Dingo P2SH with A or 9. Ask the other chains too, and only redirect when one chain knows it.
  const doge = COINS.doge;
  if (doge.isPrivate(q)) return back(`/doge/address/${encodeURIComponent(doge.normalize(q))}`);
  if (doge.isAddress(q)) {
    const a = doge.normalize(q);
    const [alt, onDoge] = await Promise.all([
      esploraSearchHits(a, ctx).catch(() => []),
      asCoin(env, 'doge', () => timeout(chain.address(a, ctx)).then((st) => st.chain_stats.tx_count + st.mempool_stats.tx_count > 0, () => false)),
    ]);
    const altAddr = alt.filter((h) => h.kind === 'address');
    if (!altAddr.length) return back(`/doge/address/${encodeURIComponent(a)}`);
    if (!onDoge && altAddr.length === 1) return back(altAddr[0].href);
    if (onDoge) hits.push({ coin: doge, base: '/doge', kind: 'labels', href: `/doge/address/${encodeURIComponent(a)}`, text: `${doge.name} address ${a.slice(0, 10)}…${a.slice(-6)}` });
    for (const h of altAddr) hits.push({ coin: { id: h.site, name: SITES[h.site].chain, ticker: SITES[h.site].ticker }, base: `/${h.site}`, kind: 'labels', href: h.href, text: h.text });
    const coins = COIN_IDS.map((id) => ({ coin: COINS[id], base: `/${id}` }));
    return hubPage(env, '/search', `Search: ${q}`, <HubSearchPage q={q} hits={hits} coins={coins} />, { q, noindex: true });
  }
  if (HEX64.test(q)) {
    const id64 = q.toLowerCase();
    await Promise.all(
      COIN_IDS.map((id) =>
        asCoin(env, id, async () => {
          const [tx, block] = await Promise.all([
            timeout(chain.tx(id64, ctx)).then(() => true, () => false),
            timeout(chain.block(id64, ctx)).then(() => true, () => false),
          ]);
          if (tx) hits.push({ coin: COINS[id], base: `/${id}`, kind: 'tx', href: `/${id}/tx/${id64}`, text: `${COINS[id].name} transaction ${id64.slice(0, 16)}…` });
          if (block) hits.push({ coin: COINS[id], base: `/${id}`, kind: 'block', href: `/${id}/block/${id64}`, text: `${COINS[id].name} block ${id64.slice(0, 16)}…` });
        }),
      ),
    );
  } else if (/^\d{1,8}$/.test(q)) {
    // Cached stats can trail the chain by up to 15 minutes: a height just above the cached tip asks the chain live.
    const tips = await Promise.all(
      COIN_IDS.map((id) =>
        asCoin(env, id, async (e) => {
          const cached = await getStats(e, ctx).then((x) => x?.height ?? Infinity, () => Infinity);
          if (Number(q) <= cached) return cached;
          if (Number(q) > cached + Math.ceil(1800 / COINS[id].blockSeconds)) return cached;
          return timeout(chain.tipHeight(ctx)).catch(() => cached);
        }),
      ),
    );
    for (const [i, id] of COIN_IDS.entries()) if (Number(q) <= tips[i]) hits.push({ coin: COINS[id], base: `/${id}`, kind: 'block', href: `/${id}/block/${q}`, text: `${COINS[id].name} block ${Number(q).toLocaleString('en-US')}` });
  } else {
    const like = `%${q.slice(0, 40).replace(/[%_]/g, '')}%`;
    await Promise.all(
      COIN_IDS.map(async (id) => {
        const n = await dbFor(env, id)
          .prepare(`SELECT COUNT(*) AS n FROM labels WHERE (name LIKE ? OR entity LIKE ?) AND status != 'hidden' AND score > ?`)
          .bind(like, like, HIDE_SCORE)
          .first<{ n: number }>()
          .catch(() => null);
        if (n?.n) hits.push({ coin: COINS[id], base: `/${id}`, kind: 'labels', href: `/${id}/search?q=${encodeURIComponent(q)}`, text: `${n.n} ${COINS[id].name} label${n.n === 1 ? '' : 's'} matching "${q}"` });
      }),
    );
  }
  // Bellscoin, Pepecoin and Dingocoin (their own explorers answer for addresses, txids, blocks, inscriptions).
  const extra = await esploraSearchHits(q, ctx).catch(() => [] as Awaited<ReturnType<typeof esploraSearchHits>>);
  for (const h of extra) hits.push({ coin: { id: h.site, name: SITES[h.site].chain, ticker: SITES[h.site].ticker }, base: `/${h.site}`, kind: h.kind === 'address' || h.kind === 'inscription' ? 'labels' : h.kind, href: h.href, text: h.text });
  const order = [...COIN_IDS, ...CHAIN_SITE_IDS] as string[];
  hits.sort((a, b) => order.indexOf(a.coin.id) - order.indexOf(b.coin.id));
  if (hits.length === 1) return back(hits[0].href);
  const coins = COIN_IDS.map((id) => ({ coin: COINS[id], base: `/${id}` }));
  return hubPage(env, '/search', `Search: ${q}`, <HubSearchPage q={q} hits={hits} coins={coins} />, { q, noindex: true }, hits.length ? 200 : 404);
}

function mcpContext(env: RootEnv, ctx: ExecutionContext): McpContext {
  const api: ApiCall = async (coin, path) => {
    const res = await asCoin(env, coin, (e) => coinApp.fetch(new Request(`https://internal/api/v1${path}`), e, ctx), 'pro');
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { site: root(env), api };
}

async function mcpFetch(req: Request, env: RootEnv, ctx: ExecutionContext): Promise<Response> {
  const m = mcpContext(env, ctx);
  // A browser opening /mcp gets the docs page; MCP clients POST JSON-RPC.
  if (req.method === 'GET' && (req.headers.get('accept') ?? '').includes('text/html')) {
    const tools = await toolList(m);
    return hubPage(env, '/mcp', 'MCP server', <McpPage url={`${root(env)}/mcp`} tools={tools} />, { description: 'Free read-only MCP server for Litecoin and Dogecoin rich lists, labels and explorer data.' });
  }
  const ltc = coinEnv(env, 'ltc');
  const key = keyFrom(req);
  const k = key && key !== 'invalid' ? await lookupKey(env.DB_LTC, key) : null;
  if (k && k.expires_at > Date.now() / 1000) {
    return handleMcp(req, m, async () => (env.RL_PRO ? (await env.RL_PRO.limit({ key: `mcp:${k.id}` })).success : true));
  }
  return handleMcp(req, m, async () => rateLimit(ltc.DB, `mcp:${await clientHash(req, ltc)}`, LIMITS.free.mcpPerMin, 60));
}

async function hubFetch(req: Request, env: RootEnv, ctx: ExecutionContext): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname;
  if (p === '/mcp' || p === '/mcp/') return mcpFetch(req, env, ctx);
  if (p === '/') {
    const [coins, alts] = await Promise.all([
      Promise.all(COIN_IDS.map((id) => hubCoin(env, id, ctx))),
      // Price comes from the merge-mining feed when the chain source has none, so the tile matches /merge-mining.
      Promise.all(
        (['bells', 'pep', 'dingo'] as const).map(async (id) => {
          const [a, px] = await Promise.all([altSummary(env.DB_LTC, id, ctx), auxPrice(env.DB_LTC, ctx, id)]);
          return { id, ...a, s: a.s ? { ...a.s, priceUsd: a.s.priceUsd ?? px } : null };
        }),
      ),
    ]);
    return hubPage(env, '/', hubName(env), <HubPage coins={coins} site={hubName(env)} alts={alts} />, { jsonld: ORG_LD(env), title: 'Scrypt Chain Explorers: Litecoin, Dogecoin, Bellscoin, Pepecoin, Dingocoin' });
  }
  if (p === '/search') return hubSearch(env, (url.searchParams.get('q') ?? '').trim(), ctx);
  if (MINING_PATHS.includes(p)) return miningRoute(p, url, { db: env.DB_LTC, ctx, render: (path, title, body, opts, status) => hubPage(env, path, title, body, opts, status) });
  const site = await siteFetch(req, env, ctx, p);
  if (site) return site;
  if (p === '/learn' || p.startsWith('/learn/')) {
    const g = guideRoute('hub', p);
    if (g) return hubPage(env, p, g.title, g.body, { description: g.description, jsonld: g.jsonld, crumbs: g.crumbs });
  }
  return null;
}

// ---------- site pages and API Pro ----------

function billing(env: RootEnv, ctx: ExecutionContext): BillingEnv {
  return {
    db: env.DB_LTC,
    pay: { ltc: env.PAY_LTC, doge: env.PAY_DOGE },
    run: (coin, fn) =>
      asCoin(env, coin, () =>
        fn({
          price: () => chain.prices(ctx).then((p) => p.USD),
          addressTxs: (a) => chain.addressTxs(a, undefined, ctx).then((p) => p.txs),
          tx: (id) => chain.tx(id, ctx),
        }),
      ),
  };
}

const ORG_LD = (env: RootEnv) => [
  {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: hubName(env),
    url: root(env) + '/',
    potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${root(env)}/search?q={search_term_string}` }, 'query-input': 'required name=search_term_string' },
  },
  { '@context': 'https://schema.org', '@type': 'Organization', name: hubName(env), url: root(env) + '/', logo: `${root(env)}/icon-512.png`, sameAs: ['https://github.com/kjniedz/litecoin-explorer'] },
];

async function siteFetch(req: Request, env: RootEnv, ctx: ExecutionContext, p: string): Promise<Response | null> {
  const donate = { ltc: env.DONATE_LTC, doge: env.DONATE_DOGE };
  if (p === '/about') {
    const faq = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) };
    return hubPage(env, p, 'About', <AboutPage donate={donate} />, {
      description: 'ScryptScan runs a family of free explorers for Litecoin and the merge-mined Scrypt chains: LitecoinScan, DogecoinScan, BellscoinScan, PepecoinScan, DingocoinScan and LitVMScan, with rich lists, address labels, whale alerts, a free API and an MCP server.',
      jsonld: [faq],
      crumbs: [['Home', '/'], ['About', '/about']],
    });
  }
  if (p === '/developers') {
    return hubPage(env, p, 'Developers: Litecoin and Dogecoin API', <DevelopersPage root={root(env)} />, {
      description: 'Free JSON API and MCP server for Litecoin and Dogecoin rich lists, address labels, transactions, blocks, fees and MWEB.',
      crumbs: [['Home', '/'], ['Developers', '/developers']],
    });
  }
  if (p === '/pricing' && req.method === 'GET') {
    return hubPage(env, p, 'API Pro pricing', <PricingPage pay={{ ltc: env.PAY_LTC, doge: env.PAY_DOGE }} />, {
      description: 'API Pro for the ScryptScan Litecoin and Dogecoin API: higher rate limits and bigger pages, paid in LTC or DOGE with no account.',
      crumbs: [['Home', '/'], ['Developers', '/developers'], ['API Pro', '/pricing']],
    });
  }
  if (p === '/pricing/checkout' && req.method === 'POST') {
    const f = await req.formData();
    const coin = String(f.get('coin') ?? '') as PayCoin;
    const err = (e: string) => hubPage(env, '/pricing', 'API Pro pricing', <PricingPage pay={{ ltc: env.PAY_LTC, doge: env.PAY_DOGE }} error={e} />, { noindex: true }, 400);
    if (coin !== 'ltc' && coin !== 'doge') return err('Pick a coin.');
    const who = await clientHash(req, coinEnv(env, 'ltc'));
    if (!(await rateLimit(env.DB_LTC, `inv:${who}`, 10, 3600))) return err('Too many invoices from your connection. Try again in an hour.');
    const key = String(f.get('key') ?? '').trim() || null;
    const r = await createInvoice(billing(env, ctx), coin, Number(f.get('months')), key);
    if (r.error) return err(r.error);
    return new Response(null, { status: 303, headers: { location: `/pay/${r.id}` } });
  }
  const pay = p.match(/^\/pay\/([0-9a-f]{32})(\/status|\/claim)?$/);
  if (pay) {
    const b = billing(env, ctx);
    let inv = await getInvoice(env.DB_LTC, pay[1]);
    if (!inv) return hubPage(env, p, 'Invoice not found', <div class="narrow center"><h1>Invoice not found</h1><p><a href="/pricing">API Pro</a></p></div>, { noindex: true }, 404);
    if (pay[2] === '/status') {
      inv = await checkInvoice(b, inv);
      return Response.json({ status: inv.status, seen: !!inv.seen_txid }, { headers: { 'cache-control': 'no-store' } });
    }
    let error: string | undefined;
    if (pay[2] === '/claim' && req.method === 'POST') {
      const f = await req.formData();
      const r = await claimInvoice(b, inv, String(f.get('txid') ?? '').trim().toLowerCase());
      inv = r.inv;
      error = r.error;
      if (!error) return new Response(null, { status: 303, headers: { location: `/pay/${inv.id}` } });
    } else inv = await checkInvoice(b, inv).catch(() => inv!);
    const res = hubPage(env, `/pay/${inv.id}`, 'Invoice', <InvoicePage inv={inv} error={error} root={root(env)} />, { noindex: true });
    res.headers.set('cache-control', 'no-store');
    res.headers.set('referrer-policy', 'no-referrer');
    return res;
  }
  if (p === '/api/key') {
    const key = keyFrom(req);
    if (!key) return Response.json({ plan: 'free', limits: LIMITS.free }, { headers: { 'access-control-allow-origin': '*' } });
    const k = key === 'invalid' ? null : await lookupKey(env.DB_LTC, key);
    if (!k) return Response.json({ error: 'unknown key' }, { status: 401, headers: { 'access-control-allow-origin': '*' } });
    const active = k.expires_at > Date.now() / 1000;
    return Response.json({ plan: active ? 'pro' : 'expired', expires_at: k.expires_at, expires: new Date(k.expires_at * 1000).toISOString(), limits: active ? LIMITS.pro : LIMITS.free }, { headers: { 'access-control-allow-origin': '*' } });
  }
  if (p === '/admin/keys' && req.method === 'POST') {
    if (!env.ADMIN_TOKEN || req.headers.get('x-admin-token') !== env.ADMIN_TOKEN) return new Response('forbidden', { status: 403 });
    const u = new URL(req.url);
    const k = await mintKey(env.DB_LTC, Math.max(1, Math.min(120, Number(u.searchParams.get('months')) || 12)), u.searchParams.get('note'));
    return Response.json(k);
  }
  return null;
}

function redirectTo(base: string, req: Request): Response {
  const url = new URL(req.url);
  const status = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308;
  return new Response(null, { status, headers: { location: base + url.pathname.replace(/\/$/, '') + url.search, 'cache-control': 'public, max-age=3600' } });
}

/** Hub domain: old /{coin}/... URLs move to the chain domains, the rest is the hub. */
async function hubRoute(req: Request, env: RootEnv, ctx: ExecutionContext, url: URL): Promise<Response> {
  const id = siteOfPath(url.pathname);
  if (id) {
    let rest = url.pathname.slice(id.length + 1);
    if (!rest.startsWith('/')) rest = '/' + rest;
    return permanent(originFrom(id, url.hostname, url.port) + rest + url.search, req);
  }
  const hub = await hubFetch(req, env, ctx);
  if (hub) return hub;
  // Old Litecoin-only URLs from before the hub move to LitecoinScan; anything else is a hub 404.
  const first = url.pathname.slice(1).split('/')[0];
  if (LEGACY_LTC.has(first)) return permanent(originFrom('ltc', url.hostname, url.port) + url.pathname + url.search, req);
  return hubPage(
    env,
    url.pathname,
    'Page not found',
    <div class="narrow center msg-card">
      <h1>Page not found</h1>
      <p class="muted">There is no page at this address. Search any chain for an address, transaction, block or label.</p>
      <form class="msg-search" action="/search" method="get" role="search">
        <input name="q" type="search" placeholder="Address, tx, block or label" aria-label="Search all chains" />
        <button class="btn" type="submit">Search</button>
      </form>
      <p>
        <a href="/">Back to {hubName(env)}</a>
      </p>
    </div>,
    { noindex: true },
    404,
  );
}

/** First path segments the Litecoin-only site served before the hub existed. */
const LEGACY_LTC = new Set(['api', 'rich-list', 'rich-list.csv', 'address', 'tx', 'block', 'blocks', 'labels', 'entity', 'mempool', 'mining', 'mweb', 'graphs', 'whales', 'whales.xml', 'flows']);

/** A chain domain. Hub-only pages redirect to the hub; /mcp and /api/key answer everywhere. */
async function chainRoute(site: Site, req: Request, env: RootEnv, ctx: ExecutionContext, url: URL): Promise<Response> {
  const p = url.pathname;
  if (p === '/mcp' || p === '/mcp/') return mcpFetch(req, env, ctx);
  if (p === '/api/key') return (await siteFetch(req, env, ctx, p))!;
  if (p === '/developers' || p === '/pricing' || p.startsWith('/pricing/') || p.startsWith('/pay/')) {
    return permanent(originFrom('hub', url.hostname, url.port) + p + url.search, req);
  }
  if (site.id === 'ltc' || site.id === 'doge') return coinFetch(site.id, req, env, ctx);
  // Bells, PEP and Dingo JSON API: the same key check and rate limit as Litecoin and Dogecoin, so one
  // scraper cannot exhaust the upstream explorers for every visitor.
  let extra: Record<string, string> = {};
  if (p.startsWith('/api/v1/') && req.method !== 'OPTIONS') {
    const g = await gate(req, env.DB_LTC, { free: env.RL_FREE, pro: env.RL_PRO }, root(env));
    if (g.res) return g.res;
    extra = g.headers;
  }
  let res = await chainSiteFetch(site, req, ctx, { db: env.DB_LTC, alts: env.DB_ALTS, coins: coinLinks(env, site.id), donate: { ltc: env.DONATE_LTC, doge: env.DONATE_DOGE }, hubUrl: root(env) });
  if (Object.keys(extra).length) {
    res = new Response(res.body, res);
    for (const [k, v] of Object.entries(extra)) res.headers.set(k, v);
  }
  return res;
}

/**
 * Where a request on a non-canonical host (www, workers.dev, plain http) finally belongs, resolved in
 * one step: hub paths for a chain domain go to the hub, /{coin}/... and the old Litecoin-only paths on
 * the hub go to the chain domain. A trailing slash is dropped (the apps use strict routes).
 */
function finalUrl(id: SiteId, url: URL): string {
  let path = url.pathname.length > 1 && !url.pathname.startsWith('/wallet/') ? url.pathname.replace(/\/+$/, '') : url.pathname;
  if (!path) path = '/';
  const to = (site: SiteId, p: string) => originFrom(site, url.hostname, url.port).replace(/^http:/, /localhost$|^127\./.test(url.hostname) ? 'http:' : 'https:') + p + url.search;
  if (id === 'hub') {
    const coin = siteOfPath(path);
    if (coin) return to(coin, path.slice(coin.length + 1) || '/');
    const first = path.slice(1).split('/')[0];
    if (LEGACY_LTC.has(first) && path !== '/api/key') return to('ltc', path);
    return to('hub', path);
  }
  if (path === '/developers' || path === '/pricing' || path.startsWith('/pricing/') || path.startsWith('/pay/')) return to('hub', path);
  return to(id, path);
}

/** Edge cache TTL (seconds) for list and static pages; 0 = build every time. Stale copies serve for 10x longer. */
function edgeTtl(id: SiteId, p: string): number {
  if (p.startsWith('/learn')) return 3600;
  if (p === '/about' || p === '/api' || p === '/developers' || p === '/graphs') return 3600;
  if (id === 'hub') return p === '/' ? 30 : MINING_PATHS.includes(p) ? 60 : 0;
  if (id !== 'ltc' && id !== 'doge') return 0; // Bells, PEP and Dingo cache inside src/esplora
  if (p === '/') return 30;
  if (p === '/mempool' || p === '/blocks' || p === '/mweb/blocks') return 15;
  if (p === '/rich-list' || p === '/labels' || p === '/flows' || p === '/mining/pools') return 120;
  if (p === '/whales' || p === '/mining' || p === '/mweb' || p.startsWith('/graphs/')) return 60;
  if (/^\/block\/\d{1,9}$/.test(p) || p.startsWith('/entity/')) return 60;
  return 0;
}

/** Every query param except tracking ones, so ?page=2 and ?filter=x get their own cached copy. */
function cacheParams(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of url.searchParams) if (!/^(utm_|fbclid|gclid|ref$)/.test(k)) out[k] = v;
  return out;
}

function permanent(to: string, req: Request): Response {
  const status = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308;
  return new Response(null, { status, headers: { location: to, 'cache-control': 'public, max-age=3600' } });
}

export default {
  async fetch(req: Request, env: RootEnv, ctx: ExecutionContext): Promise<Response> {
    if (env.REDIRECT_TO) return redirectTo(`${env.REDIRECT_TO.replace(/\/$/, '')}${env.REDIRECT_COIN ? `/${env.REDIRECT_COIN}` : ''}`, req);
    const url = new URL(req.url);
    const m = siteForHost(url.hostname);
    // Bellscoin / Pepecoin / Dingocoin data jobs (src/alts), on any host, behind ADMIN_TOKEN.
    if (url.pathname.startsWith('/admin/alts/')) return (await altsAdmin(req, env.DB_ALTS, env.ADMIN_TOKEN))!;
    const local = /localhost$|^127\./.test(url.hostname);
    if (!m) {
      // workers.dev and other hosts: /mcp keeps answering so MCP clients set up with the old URL work.
      if (url.pathname === '/mcp') return mcpFetch(req, env, ctx);
      return permanent(finalUrl('hub', url), req);
    }
    // www and plain http go straight to the final URL in one hop (no www -> apex -> chain domain chains).
    if (!m.canonical || (url.protocol === 'http:' && !local)) return permanent(finalUrl(m.site.id, url), req);
    const id = m.site.id;
    if (url.pathname === '/robots.txt' || url.pathname.startsWith('/sitemap')) {
      const coin = id === 'ltc' || id === 'doge' ? id : null;
      const files = await seoFiles(
        id,
        req,
        { site: id, db: coin ? dbFor(env, coin) : undefined, ltc: env.DB_LTC, alts: env.DB_ALTS, ctx, inCoin: coin ? (fn) => asCoin(env, coin, () => fn()) : undefined },
        local ? originFrom(id, url.hostname, url.port) : origin(id),
      );
      if (files) return files;
    }
    const route = () => (id === 'hub' ? hubRoute(req, env, ctx, url) : chainRoute(m.site, req, env, ctx, url));
    const ttl = edgeTtl(id, url.pathname);
    const res = ttl ? await edgeSwr(req, ctx, { ttl, params: cacheParams(url) }, route) : await route();
    return rewrite(res, m.site, url);
  },

  async scheduled(event: ScheduledController, env: RootEnv, ctx: ExecutionContext) {
    if (env.REDIRECT_TO) return;
    // Alts crawl has its own cron (and so its own subrequest budget); nothing else runs on it.
    if (event.cron === ALTS_CRON) return ctx.waitUntil(altsScheduled(env.DB_ALTS, event.cron).catch((e) => console.error('alts crawl', String(e))));
    if (event.cron === HOURLY_CRON) ctx.waitUntil(altsScheduled(env.DB_ALTS, event.cron).catch((e) => console.error('alts hourly', String(e))));
    if (event.cron === '*/5 * * * *') ctx.waitUntil(sweepInvoices(billing(env, ctx)).catch((e) => console.error('invoice sweep', String(e))));
    ctx.waitUntil(
      Promise.allSettled(COIN_IDS.map((id) => asCoin(env, id, (e) => coinScheduled(e, event.cron)))).then((r) =>
        r.forEach((x, i) => x.status === 'rejected' && console.error('scheduled', COIN_IDS[i], String(x.reason))),
      ),
    );
  },
} satisfies ExportedHandler<RootEnv>;
