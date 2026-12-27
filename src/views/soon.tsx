// Family sites that are not one of the per-coin apps in index.tsx: Bellscoin, Pepecoin, Dingocoin
// and LitVM. chainSiteFetch routes a request on one of those domains. Until a chain has its own
// explorer it gets a landing page, an About page and an email list for launch news.
import type { Child } from 'hono/jsx';
import { Layout, type PageMeta } from './layout';
import { CHAIN_SITE_IDS, origin, SITES, type Site, type SiteId } from '../lib/sites';

export interface SiteDeps {
  db: D1Database; // shared D1 (signups table lives in the Litecoin database)
  alts?: D1Database; // Bellscoin, Pepecoin, Dingocoin indexer data (DB_ALTS)
  coins: { id: string; name: string; url: string; on: boolean }[];
  donate: { ltc?: string; doge?: string };
  hubUrl: string;
}

export function renderSite(site: Site, deps: SiteDeps, path: string, title: string, body: Child, opts: Partial<PageMeta> = {}, status = 200): Response {
  const meta: PageMeta = {
    title,
    path,
    site: site.name,
    brand: site.name,
    siteUrl: origin(site.id),
    rootUrl: origin(site.id),
    hub: true,
    siteId: site.id,
    coins: deps.coins,
    donate: deps.donate,
    ...opts,
  };
  const html = '<!doctype html>' + String(<Layout meta={meta}>{body}</Layout>);
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

/** About text for any family site, with the not-affiliated notice Kyle asked for on every site. */
export function SiteAbout(props: { site: Site; children?: Child }) {
  const { site } = props;
  return (
    <div class="narrow">
      <h1>About {site.name}</h1>
      <p class="lead">{site.tagline}</p>
      {props.children}
      <h2>Part of the ScryptScan family</h2>
      <p>
        {site.name} is one of a family of free explorers for Litecoin and the chains merge-mined with it. They share one address label registry, one API key and one MCP server, run from{' '}
        <a href="/" data-root>
          ScryptScan
        </a>
        .
      </p>
      <div class="family">
        {CHAIN_SITE_IDS.map((id) => (
          <a href={`/${id}`}>
            <b>{SITES[id].name}</b>
            <span class="small muted">{SITES[id].chain}</span>
          </a>
        ))}
      </div>
      <h2 id="independent">Independent and unofficial</h2>
      <p class="notice">
        {site.name} is an independent project. It is not affiliated with, endorsed by, sponsored by or connected to {site.owners}. {site.chain === 'Scrypt chains' ? 'Coin' : site.chain} names and logos belong to their owners and are used here only to describe the chain this site
        explores. Nothing here is financial advice. Address labels are community submitted and can be wrong: verify before relying on them.
      </p>
      <h2>Contact</h2>
      <p>
        Found a bug or a wrong label? <a href="https://github.com/kjniedz/litecoin-explorer/issues">Open an issue on GitHub</a>. The code is open source under the MIT license.
      </p>
    </div>
  );
}

const SOON_COPY: Partial<Record<SiteId, { lead: string; points: string[] }>> = {
  bells: {
    lead: 'A Bellscoin explorer with addresses, transactions, blocks and inscriptions is being built.',
    points: ['Address balances and full history', 'Inscriptions and Bells NFTs by owner', 'Which pool merge-mined each block', 'A free API for BELLS'],
  },
  pep: {
    lead: 'A Pepecoin explorer with addresses, transactions and blocks is being built.',
    points: ['Address balances and full history', 'Rich list and address labels', 'Which pool merge-mined each block', 'A free API for PEP'],
  },
  dingo: {
    lead: 'A Dingocoin explorer with addresses, transactions and blocks is being built.',
    points: ['Address balances and full history', 'Rich list and address labels', 'Which pool merge-mined each block', 'A free API for DINGO'],
  },
  litvm: {
    lead: 'LitVM is the zero-knowledge layer 2 for Litecoin. Its mainnet is not live yet. LitVMScan will index it from day one.',
    points: ['Blocks, transactions, addresses and tokens', 'zkLTC bridge flows to and from Litecoin', 'Verified contracts and token holders', 'The same free API and MCP server as the rest of the family'],
  },
};

function SoonPage(props: { site: Site; done?: string; error?: string }) {
  const { site } = props;
  const copy = SOON_COPY[site.id] ?? { lead: site.tagline, points: [] };
  return (
    <div class="soon">
      <p class="chip">Coming soon</p>
      <h1>{site.name}</h1>
      <p class="lead">{copy.lead}</p>
      {copy.points.length ? (
        <ul style="text-align:left;display:inline-block">
          {copy.points.map((p) => (
            <li>{p}</li>
          ))}
        </ul>
      ) : null}
      <form class="signup" method="post" action="/notify">
        <input type="email" name="email" required placeholder="you@example.com" aria-label="Email for launch news" autocomplete="email" />
        <input type="text" name="website" tabindex={-1} autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true" />
        <button class="btn" type="submit">
          Tell me when it launches
        </button>
      </form>
      {props.done ? <p class="notice">{props.done}</p> : null}
      {props.error ? <p class="notice">{props.error}</p> : null}
      <p class="small muted">One email when {site.name} launches. No spam, no sharing, unsubscribe any time.</p>
      <h2>Explore the family now</h2>
      <div class="family">
        {CHAIN_SITE_IDS.filter((id) => id !== site.id).map((id) => (
          <a href={`/${id}`}>
            <b>{SITES[id].name}</b>
            <span class="small muted">{SITES[id].tagline}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;

async function notify(site: Site, req: Request, deps: SiteDeps): Promise<Response> {
  const f = await req.formData().catch(() => null);
  const email = String(f?.get('email') ?? '').trim().toLowerCase();
  const trap = String(f?.get('website') ?? '');
  if (trap) return renderSite(site, deps, '/', site.name, <SoonPage site={site} done="Thanks, you are on the list." />, { noindex: true });
  if (!EMAIL.test(email)) return renderSite(site, deps, '/', site.name, <SoonPage site={site} error="That email address does not look right." />, { noindex: true }, 400);
  await deps.db
    .prepare('INSERT INTO signups (email, site, created_at) VALUES (?, ?, ?) ON CONFLICT (email, site) DO NOTHING')
    .bind(email, site.id, Math.floor(Date.now() / 1000))
    .run();
  return renderSite(site, deps, '/', site.name, <SoonPage site={site} done="Thanks, you are on the list. One email when it launches." />, { noindex: true });
}

/** Explorers for these chains plug in here (see src/esplora when present). */
export type ChainHandler = (site: Site, req: Request, ctx: ExecutionContext, deps: SiteDeps) => Promise<Response | null>;
const handlers: Partial<Record<SiteId, ChainHandler>> = {};
export function registerChain(id: SiteId, h: ChainHandler) {
  handlers[id] = h;
}

export async function chainSiteFetch(site: Site, req: Request, ctx: ExecutionContext, deps: SiteDeps): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/$/, '') || '/';
  const h = handlers[site.id];
  if (h) {
    const r = await h(site, req, ctx, deps);
    if (r) return r;
  }
  if (p === '/' && req.method === 'GET') {
    return renderSite(site, deps, '/', `${site.chain} explorer`, <SoonPage site={site} />, {
      description: site.tagline,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: site.name, url: origin(site.id) + '/' }],
    });
  }
  if (p === '/notify' && req.method === 'POST') return notify(site, req, deps);
  if (p === '/about') return renderSite(site, deps, '/about', 'About', <SiteAbout site={site} />, { description: `About ${site.name}: ${site.tagline}`, crumbs: [['Home', '/'], ['About', '/about']] });
  if (p === '/robots.txt') return new Response(`User-agent: *\nAllow: /\nSitemap: ${origin(site.id)}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain' } });
  if (p === '/sitemap.xml') {
    const urls = ['/', '/about'].map((u) => `<url><loc>${origin(site.id)}${u}</loc></url>`).join('');
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, { headers: { 'content-type': 'application/xml' } });
  }
  if (p === '/search') return new Response(null, { status: 302, headers: { location: `${deps.hubUrl}/search${url.search}` } });
  return renderSite(site, deps, p, 'Not found', <div class="narrow center"><h1>Page not found</h1><p><a href="/">{site.name} home</a></p></div>, { noindex: true }, 404);
}
