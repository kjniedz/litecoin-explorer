// Family sites that are not one of the per-coin apps in index.tsx: Bellscoin, Pepecoin, Dingocoin
// and LitVM. chainSiteFetch routes a request on one of those domains. Until a chain has its own
// explorer it gets a landing page, an About page and an email list for launch news.
import type { Child } from 'hono/jsx';
import { Layout, Logo, type PageMeta } from './layout';
import { Card, HeroBand, NotFoundCard, SignupForm } from './ui';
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
    // LitVM has no explorer yet, so a header search would only bounce to the hub, which cannot read EVM data.
    hideSearch: site.id === 'litvm',
    ...opts,
  };
  const html = '<!doctype html>' + String(<Layout meta={meta}>{body}</Layout>);
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

/** The family as tiles with each site's viewfinder mark, in the site color. */
export function FamilyGrid(props: { except?: SiteId; sub?: 'tagline' | 'chain' }) {
  return (
    <div class="fam-grid">
      {CHAIN_SITE_IDS.filter((id) => id !== props.except).map((id) => (
        <a class="fam" href={`/${id}`} style={`--c:${SITES[id].accent}`}>
          <Logo id={id} size={36} />
          <span>
            <b>{SITES[id].name}</b>
            <span class="muted small">{props.sub === 'tagline' ? SITES[id].tagline : `${SITES[id].chain} explorer${SITES[id].ticker ? `, ${SITES[id].ticker}` : ''}`}</span>
          </span>
        </a>
      ))}
    </div>
  );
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
      <FamilyGrid sub="chain" />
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

/** Result of a POST /notify, carried back to the home page as ?notify=ok|bad (PRG, so refresh is safe). */
export function notifyNote(url: URL): { done?: string; error?: string } {
  const v = url.searchParams.get('notify');
  return v === 'ok' ? { done: 'Thanks, you are on the list. One email when it launches.' } : v === 'bad' ? { error: 'That email address does not look right. Please try again.' } : v === 'retry' ? { error: 'We could not save that just now. Please try again in a minute.' } : {};
}

export function NotifyResult(props: { done?: string; error?: string }) {
  if (props.done) return <p class="notice ok" role="status">{props.done}</p>;
  if (props.error) return <p class="notice bad" role="alert">{props.error}</p>;
  return null;
}

function SoonPage(props: { site: Site; done?: string; error?: string }) {
  const { site } = props;
  const copy = SOON_COPY[site.id] ?? { lead: site.tagline, points: [] };
  return (
    <>
      <HeroBand kicker={<span class="chip soon-chip">Coming soon</span>} title={site.name} lead={copy.lead}>
        <SignupForm button="Tell me when it launches" note={<>One email when {site.name} launches. No spam, no sharing, unsubscribe any time.</>} />
        <NotifyResult done={props.done} error={props.error} />
      </HeroBand>
      {copy.points.length ? (
        <Card title={`What ${site.name} will cover`}>
          <ul class="check-list">
            {copy.points.map((p) => (
              <li>{p}</li>
            ))}
          </ul>
        </Card>
      ) : null}
      <h2 class="sec-h">Explore the family now</h2>
      <FamilyGrid except={site.id} />
    </>
  );
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;

async function notify(site: Site, req: Request, deps: SiteDeps): Promise<Response> {
  const back = (v: 'ok' | 'bad' | 'retry') => new Response(null, { status: 303, headers: { location: `/?notify=${v}` } });
  const f = await req.formData().catch(() => null);
  const email = String(f?.get('email') ?? '').trim().toLowerCase();
  const trap = String(f?.get('website') ?? '');
  if (trap) return back('ok');
  if (!EMAIL.test(email)) return back('bad');
  const saved = await deps.db
    .prepare('INSERT INTO signups (email, site, created_at) VALUES (?, ?, ?) ON CONFLICT (email, site) DO NOTHING')
    .bind(email, site.id, Math.floor(Date.now() / 1000))
    .run()
    .then(() => true, (e) => (console.error('notify', String(e)), false));
  return back(saved ? 'ok' : 'retry');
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
  if (p === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
    return renderSite(site, deps, '/', `${site.chain} explorer`, <SoonPage site={site} {...notifyNote(url)} />, {
      noindex: url.searchParams.has('notify'),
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
  return renderSite(site, deps, p, 'Not found', <NotFoundCard site={site.id} search={site.id !== 'litvm'} body={`There is no ${site.name} page at this address.`} placeholder={`Search ${site.chain}: address, tx or block`} />, { noindex: true }, 404);
}
