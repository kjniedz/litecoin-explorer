// Entry point. One Worker serves every chain:
//   /                 all-chains home
//   /search?q=        finds the right chain for an address, txid, block or label
//   /{coin}/...       that coin's explorer (the per-coin app in index.tsx, unchanged routes)
//   anything else     301 to /ltc/... (this URL was the Litecoin-only site before)
// The per-coin app renders root-relative links; responses are rewritten to add the /{coin} prefix.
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

export interface RootEnv extends Omit<Env, 'DB'> {
  DB_LTC: D1Database;
  DB_DOGE: D1Database;
  HUB_NAME?: string;
  /** Redirect-only deployment (the old Dogecoin Worker): send everything to REDIRECT_TO/{REDIRECT_COIN}/... */
  REDIRECT_TO?: string;
  REDIRECT_COIN?: string;
}

/** Files in public/, served at the root for every coin. */
const ASSETS = new Set(['style.css', 'app.js', 'favicon.svg', 'favicon-doge.svg', 'logo.svg', 'og.png', 'og-ltc.png', 'og-doge.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'site.webmanifest', 'opensearch.xml']);

const root = (env: RootEnv) => env.SITE_URL.replace(/\/$/, '');
const dbFor = (env: RootEnv, id: CoinId): D1Database => (env as unknown as Record<string, D1Database>)[`DB_${id.toUpperCase()}`];
const hubName = (env: RootEnv) => env.HUB_NAME || 'ScryptScan';

function coinLinks(env: RootEnv, on?: CoinId) {
  return COIN_IDS.map((id) => ({ id, name: COINS[id].name, url: `/${id}`, on: id === on }));
}

function coinEnv(env: RootEnv, id: CoinId, plan: 'free' | 'pro' = 'free'): Env {
  return {
    ...(env as unknown as Env),
    DB: dbFor(env, id),
    CHAIN: id,
    SITE_NAME: `${COINS[id].name} Explorer`,
    SITE_URL: `${root(env)}/${id}`,
    ROOT_URL: root(env),
    HUB_NAME: hubName(env),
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

// ---------- link prefixing ----------

function prefixPath(v: string | null, prefix: string): string | null {
  if (!v || !v.startsWith('/') || v.startsWith('//')) return null;
  const first = v.slice(1).split(/[/?#]/)[0];
  if (ASSETS.has(first)) return null;
  if (coinById(first)) return null; // already prefixed
  return v === '/' ? prefix : prefix + v;
}

class Prefixer {
  constructor(private attr: string, private prefix: string) {}
  element(el: Element) {
    if (el.hasAttribute('data-root')) return; // links to the all-chains root stay as written
    const v = prefixPath(el.getAttribute(this.attr), this.prefix);
    if (v) el.setAttribute(this.attr, v);
  }
}

function rewrite(res: Response, prefix: string): Response {
  const loc = res.headers.get('location');
  const fixed = prefixPath(loc, prefix);
  if (fixed) {
    res = new Response(res.body, res);
    res.headers.set('location', fixed);
  }
  if (!(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  return new HTMLRewriter()
    .on('a[href]', new Prefixer('href', prefix))
    .on('link[href]', new Prefixer('href', prefix))
    .on('form[action]', new Prefixer('action', prefix))
    .on('html', { element: (el) => void el.setAttribute('data-base', prefix) })
    .transform(res);
}

async function coinFetch(id: CoinId, req: Request, env: RootEnv, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const prefix = `/${id}`;
  url.pathname = url.pathname.slice(prefix.length) || '/';
  // JSON API: key check and rate limit before the coin app sees the request.
  let plan: 'free' | 'pro' = 'free';
  let extra: Record<string, string> = {};
  if (url.pathname.startsWith('/api/v1/')) {
    const g = await gate(req, env.DB_LTC, { free: env.RL_FREE, pro: env.RL_PRO }, root(env));
    if (g.res) return g.res;
    plan = g.plan;
    extra = g.headers;
  }
  const inner = new Request(url.toString(), req);
  let res = await asCoin(env, id, (e) => coinApp.fetch(inner, e, ctx), plan);
  if (Object.keys(extra).length) {
    res = new Response(res.body, res);
    for (const [k, v] of Object.entries(extra)) res.headers.set(k, v);
  }
  return rewrite(res, prefix);
}

// ---------- all-chains pages ----------

function hubPage(env: RootEnv, path: string, title: string, body: Child, opts: Partial<PageMeta> = {}, status = 200): Response {
  const meta: PageMeta = { title, path, site: hubName(env), brand: hubName(env), siteUrl: root(env), rootUrl: root(env), hub: true, coins: coinLinks(env), donate: { ltc: env.DONATE_LTC, doge: env.DONATE_DOGE }, ...opts };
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
  // Addresses: formats do not overlap between chains, so the first match wins.
  for (const id of COIN_IDS) {
    const c = COINS[id];
    if (c.isPrivate(q) || c.isAddress(q)) return back(`/${id}/address/${encodeURIComponent(c.normalize(q))}`);
  }
  const hits: HubHit[] = [];
  const timeout = <T,>(p: Promise<T>) => Promise.race([p, new Promise<T>((_, r) => setTimeout(() => r(new Error('timeout')), 6000))]);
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
    const tips = await Promise.all(COIN_IDS.map((id) => asCoin(env, id, (e) => getStats(e, ctx).then((x) => x?.height ?? Infinity, () => Infinity))));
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
  hits.sort((a, b) => COIN_IDS.indexOf(a.coin.id) - COIN_IDS.indexOf(b.coin.id));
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
    const coins = await Promise.all(COIN_IDS.map((id) => hubCoin(env, id, ctx)));
    return hubPage(env, '/', hubName(env), <HubPage coins={coins} site={hubName(env)} />, { jsonld: ORG_LD(env), title: 'Litecoin and Dogecoin Rich List, Labels and Explorer' });
  }
  if (p === '/search') return hubSearch(env, (url.searchParams.get('q') ?? '').trim(), ctx);
  const site = await siteFetch(req, env, ctx, p);
  if (site) return site;
  if (p === '/robots.txt') {
    const maps = COIN_IDS.map((id) => `Sitemap: ${root(env)}/${id}/sitemap.xml`).join('\n');
    return new Response(`User-agent: *\nAllow: /\nDisallow: /search\nDisallow: /pay/\nDisallow: /pricing/checkout\nDisallow: /admin/\nDisallow: /api/key\nSitemap: ${root(env)}/sitemap-site.xml\n${COIN_IDS.map((id) => `Disallow: /${id}/admin\nDisallow: /${id}/search`).join('\n')}\n${maps}\n`, { headers: { 'content-type': 'text/plain' } });
  }
  if (p === '/sitemap-site.xml') {
    const urls = ['/', '/about', '/developers', '/pricing', '/mcp'].map((u) => `<url><loc>${root(env)}${u}</loc></url>`).join('');
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, { headers: { 'content-type': 'application/xml' } });
  }
  if (p === '/sitemap.xml') {
    const items = [`${root(env)}/sitemap-site.xml`, ...COIN_IDS.map((id) => `${root(env)}/${id}/sitemap.xml`)].map((u) => `<sitemap><loc>${u}</loc></sitemap>`).join('');
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${items}</sitemapindex>`, { headers: { 'content-type': 'application/xml' } });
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
      description: 'ScryptScan is a free explorer for Litecoin and Dogecoin: rich lists, an open address label registry, live blocks, a free API and an MCP server.',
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

export default {
  async fetch(req: Request, env: RootEnv, ctx: ExecutionContext): Promise<Response> {
    if (env.REDIRECT_TO) return redirectTo(`${env.REDIRECT_TO.replace(/\/$/, '')}/${env.REDIRECT_COIN ?? 'doge'}`, req);
    const url = new URL(req.url);
    // One public address: the workers.dev URL and www send visitors to SITE_URL. /mcp keeps answering
    // on every host so MCP clients configured with the old URL keep working.
    const canon = new URL(root(env));
    if (url.hostname !== canon.hostname && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1' && url.pathname !== '/mcp') {
      return redirectTo(canon.origin, req);
    }
    const first = url.pathname.split('/')[1];
    const id = coinById(first) ? (first as CoinId) : null;
    if (id) return coinFetch(id, req, env, ctx);
    const hub = await hubFetch(req, env, ctx);
    if (hub) return hub;
    // Old Litecoin-only URLs.
    return redirectTo('/ltc', req);
  },

  async scheduled(event: ScheduledController, env: RootEnv, ctx: ExecutionContext) {
    if (env.REDIRECT_TO) return;
    if (event.cron === '*/5 * * * *') ctx.waitUntil(sweepInvoices(billing(env, ctx)).catch((e) => console.error('invoice sweep', String(e))));
    ctx.waitUntil(
      Promise.allSettled(COIN_IDS.map((id) => asCoin(env, id, (e) => coinScheduled(e, event.cron)))).then((r) =>
        r.forEach((x, i) => x.status === 'rejected' && console.error('scheduled', COIN_IDS[i], String(x.reason))),
      ),
    );
  },
} satisfies ExportedHandler<RootEnv>;
