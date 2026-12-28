// Sitemaps and robots.txt for every family site, answered in worker.tsx before the site handlers.
// The fixed pages and data-driven groups are registered here; other modules add theirs with
// registerPaths (src/lib/seo.ts). Address sitemaps are built here directly because they page.
import { HIDE_SCORE } from './lib/labels';
import { edgeSwr, indexablePaths, registerPaths, robotsTxt, SITEMAP_GROUPS, ADDRESS_SITEMAP_RANK, type SeoDeps, type SeoUrl, type SitemapGroup } from './lib/seo';
import { origin, SITES, type SiteId } from './lib/sites';
import { guidesFor } from './views/learn';
import { GRAPHS } from './views/network';
import { MINING_PATHS } from './views/mining-hub';
import { DIRECTORY_PATHS } from './views/directory';
import { SOLO_PATHS } from './views/solo';
import { reserveSlugs } from './views/reserves';
import { space } from './lib/space';
import { collections } from './alts/data';

/** Addresses per address sitemap file (the protocol allows 50,000). */
export const ADDR_CHUNK = 5000;

const ALT: Partial<Record<SiteId, 'bells' | 'pep' | 'dingo'>> = { bells: 'bells', pep: 'pep', dingo: 'dingo' };
const today = () => new Date().toISOString().slice(0, 10);

// ---------- registered pages ----------

registerPaths('hub', 'pages', () => [
  { path: '/', lastmod: today(), changefreq: 'hourly', priority: 1 },
  ...MINING_PATHS.map((p) => ({ path: p, lastmod: today(), changefreq: 'daily' as const })),
  ...DIRECTORY_PATHS.map((p) => ({ path: p, lastmod: today(), changefreq: 'daily' as const })),
  ...SOLO_PATHS.map((p) => ({ path: p, lastmod: today(), changefreq: 'daily' as const })),
  { path: '/reserves', lastmod: today(), changefreq: 'daily' },
  { path: '/developers', changefreq: 'monthly' },
  { path: '/pricing', changefreq: 'monthly' },
  { path: '/mcp', changefreq: 'monthly' },
  { path: '/about', changefreq: 'monthly' },
  // Revenue and trust pages (hub only; chain domains redirect these here).
  { path: '/advertise', changefreq: 'monthly' },
  { path: '/widgets', changefreq: 'monthly' },
  { path: '/status', changefreq: 'always' },
  { path: '/terms', changefreq: 'yearly' },
  { path: '/privacy', changefreq: 'yearly' },
  { path: '/contact', changefreq: 'yearly' },
  { path: '/brand', changefreq: 'yearly' },
]);

registerPaths('hub', 'entities', async ({ ltc, doge }) => (doge ? (await reserveSlugs(ltc, doge)).map((s) => ({ path: `/reserves/${s}`, lastmod: today(), changefreq: 'daily' as const })) : []));

registerPaths(['ltc', 'doge'], 'pages', ({ site }) => [
  { path: '/', lastmod: today(), changefreq: 'hourly', priority: 1 },
  { path: '/rich-list', lastmod: today(), changefreq: 'hourly', priority: 0.9 },
  // Pages 2 to 10 are indexable (each has its own canonical); deeper pages are noindex.
  ...Array.from({ length: 9 }, (_, i) => ({ path: `/rich-list?page=${i + 2}`, lastmod: today(), changefreq: 'daily' as const })),
  { path: '/whales', lastmod: today(), changefreq: 'hourly' },
  { path: '/flows', lastmod: today(), changefreq: 'daily' },
  { path: '/labels', lastmod: today(), changefreq: 'daily' },
  { path: '/blocks', lastmod: today(), changefreq: 'always' },
  { path: '/mempool', lastmod: today(), changefreq: 'always' },
  { path: '/api', changefreq: 'monthly' },
  { path: '/about', changefreq: 'monthly' },
  ...(site === 'ltc'
    ? [
        { path: '/mining', lastmod: today(), changefreq: 'hourly' as const },
        { path: '/mining/pools', lastmod: today(), changefreq: 'daily' as const },
        { path: '/mweb', lastmod: today(), changefreq: 'hourly' as const },
        { path: '/mweb/blocks', lastmod: today(), changefreq: 'always' as const },
        { path: '/graphs', changefreq: 'weekly' as const },
        ...GRAPHS.map((g) => ({ path: `/graphs/${g.id}`, lastmod: today(), changefreq: 'daily' as const })),
      ]
    : []),
]);

registerPaths(['bells', 'pep', 'dingo'], 'pages', async ({ site, alts }) => {
  const chain = ALT[site]!;
  // The rich list and collections pages are noindex while empty, so they are listed only with rows.
  const [rich, cols] = await Promise.all([
    alts.prepare('SELECT COUNT(*) AS n FROM rich_list WHERE chain = ?').bind(chain).first<{ n: number }>().catch(() => null),
    site === 'dingo' ? Promise.resolve(0) : collections(alts, chain).then((r) => r.length, () => 0),
  ]);
  return [
    { path: '/', lastmod: today(), changefreq: 'hourly', priority: 1 },
    ...(rich?.n ? [{ path: '/rich-list', lastmod: today(), changefreq: 'hourly' as const, priority: 0.9 }] : []),
    { path: '/blocks', lastmod: today(), changefreq: 'always' },
    { path: '/top-txs', lastmod: today(), changefreq: 'hourly' },
    { path: '/miners', lastmod: today(), changefreq: 'daily' },
    { path: '/stats', lastmod: today(), changefreq: 'daily' },
    { path: '/mempool', lastmod: today(), changefreq: 'always' },
    ...(cols ? [{ path: '/collections', lastmod: today(), changefreq: 'daily' as const }] : []),
    { path: '/api', changefreq: 'monthly' },
    { path: '/about', changefreq: 'monthly' },
  ] as SeoUrl[];
});

registerPaths('litvm', 'pages', () => [
  { path: '/', lastmod: today(), changefreq: 'daily', priority: 1 },
  { path: '/about', changefreq: 'monthly' },
]);

// ---------- entities ----------

registerPaths(['ltc', 'doge'], 'entities', async ({ db }) => {
  if (!db) return [];
  const { results } = await db
    .prepare(`SELECT entity, MAX(updated_at) AS at FROM labels WHERE entity IS NOT NULL AND entity != '' AND status != 'hidden' AND score > ? AND category != 'cluster' GROUP BY entity ORDER BY entity LIMIT 20000`)
    .bind(HIDE_SCORE)
    .all<{ entity: string; at: number | null }>();
  return results.map((r) => ({ path: `/entity/${encodeURIComponent(r.entity)}`, lastmod: r.at, changefreq: 'daily' as const }));
});

// Litecoin mining pools seen in the last week (each has a pool page).
registerPaths('ltc', 'entities', async ({ inCoin, ctx }) => {
  if (!inCoin) return [];
  const pools = await inCoin(() => space.pools('1w', ctx)).catch(() => null);
  return (pools?.pools ?? []).map((p) => ({ path: `/mining/pool/${p.slug}`, lastmod: today(), changefreq: 'daily' as const }));
});

registerPaths(['bells', 'pep'], 'entities', async ({ site, alts }) => {
  const rows = await collections(alts, ALT[site]!);
  return rows.map((r) => ({ path: `/collection/${encodeURIComponent(r.slug)}`, lastmod: r.updatedAt, changefreq: 'daily' as const }));
});

// ---------- addresses ----------

/** Sitemap addresses: ranked with a positive balance (top 1K), or labelled (pages to rank 10K stay indexable). Ordered for stable paging. */
function addressQuery(site: SiteId, deps: SeoDeps): { db: D1Database; sql: string; binds: unknown[] } | null {
  const alt = ALT[site];
  if (alt) return { db: deps.alts, sql: `SELECT address, updated_at AS at FROM rich_list WHERE chain = ? AND balance > 0 AND rank <= ${ADDRESS_SITEMAP_RANK}`, binds: [alt] };
  if ((site === 'ltc' || site === 'doge') && deps.db) {
    return {
      db: deps.db,
      sql: `SELECT address, MAX(at) AS at FROM (
              SELECT address, updated_at AS at FROM rich_list WHERE balance > 0 AND rank <= ${ADDRESS_SITEMAP_RANK}
              UNION ALL
              SELECT address, updated_at AS at FROM labels WHERE status != 'hidden' AND score > ? AND category != 'cluster'
            ) GROUP BY address`,
      binds: [HIDE_SCORE],
    };
  }
  return null;
}

async function addressCount(site: SiteId, deps: SeoDeps): Promise<number> {
  const q = addressQuery(site, deps);
  if (!q) return 0;
  const r = await q.db.prepare(`SELECT COUNT(*) AS n FROM (${q.sql})`).bind(...q.binds).first<{ n: number }>().catch(() => null);
  return r?.n ?? 0;
}

async function addressPage(site: SiteId, deps: SeoDeps, n: number): Promise<SeoUrl[]> {
  const q = addressQuery(site, deps);
  if (!q) return [];
  const { results } = await q.db
    .prepare(`${q.sql} ORDER BY address LIMIT ? OFFSET ?`)
    .bind(...q.binds, ADDR_CHUNK, (n - 1) * ADDR_CHUNK)
    .all<{ address: string; at: number | null }>();
  return results.map((r) => ({ path: `/address/${r.address}`, lastmod: r.at, changefreq: 'daily' as const }));
}

// ---------- XML ----------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function isoDate(v: SeoUrl['lastmod']): string | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : typeof v === 'number' ? new Date(v * 1000) : new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

function urlset(base: string, urls: SeoUrl[]): string {
  const body = urls
    .map((u) => {
      const lm = isoDate(u.lastmod);
      return `<url><loc>${esc(base + u.path)}</loc>${lm ? `<lastmod>${lm}</lastmod>` : ''}${u.changefreq ? `<changefreq>${u.changefreq}</changefreq>` : ''}${u.priority !== undefined ? `<priority>${u.priority.toFixed(1)}</priority>` : ''}</url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

const xml = (s: string) => new Response(s, { headers: { 'content-type': 'application/xml; charset=utf-8' } });

/** Newest lastmod in a list, for the index entry. */
const newest = (urls: SeoUrl[]) => urls.map((u) => isoDate(u.lastmod)).filter((x): x is string => !!x).sort().pop() ?? null;

async function sitemapIndex(site: SiteId, deps: SeoDeps, base: string): Promise<string> {
  const [groups, nAddr] = await Promise.all([Promise.all(SITEMAP_GROUPS.map(async (g) => [g, await indexablePaths(site, g, deps)] as const)), addressCount(site, deps)]);
  const items: [string, string | null][] = [];
  for (const [g, urls] of groups) if (urls.length) items.push([`/sitemap-${g}.xml`, newest(urls)]);
  for (let i = 1; i <= Math.ceil(nAddr / ADDR_CHUNK); i++) items.push([`/sitemap-addresses-${i}.xml`, today()]);
  const body = items.map(([p, lm]) => `<sitemap><loc>${esc(base + p)}</loc>${lm ? `<lastmod>${lm}</lastmod>` : ''}</sitemap>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>\n`;
}

const DISALLOW: Record<SiteId, string[]> = {
  hub: ['/search', '/pay/', '/pricing/checkout', '/admin/', '/api/'],
  ltc: ['/search', '/admin', '/api/v1/', '/tx/push', '/labels/new', '/embed/'],
  doge: ['/search', '/admin', '/api/v1/', '/tx/push', '/labels/new', '/embed/'],
  bells: ['/search', '/api/v1/', '/embed/'],
  pep: ['/search', '/api/v1/', '/embed/'],
  dingo: ['/search', '/api/v1/', '/embed/'],
  litvm: ['/notify'],
};

/**
 * robots.txt and every sitemap file for `site`, or null when the path is neither. Sitemaps are cached
 * at the edge for an hour (served stale for a day while they rebuild), since they read whole tables.
 * `base` is the origin URLs are written with (the canonical domain in production).
 */
export async function seoFiles(site: SiteId, req: Request, deps: SeoDeps, base = origin(site)): Promise<Response | null> {
  const p = new URL(req.url).pathname;
  if (p === '/robots.txt') return robotsTxt(base, DISALLOW[site], site === 'hub');
  if (p === '/llms.txt') return edgeSwr(req, deps.ctx, { ttl: 3600, swr: 86400 }, async () => new Response(await llmsTxt(site, deps, base), { headers: { 'content-type': 'text/plain; charset=utf-8' } }));
  if (!p.startsWith('/sitemap') || !p.endsWith('.xml')) return null;
  const build = async (): Promise<Response | null> => {
    if (p === '/sitemap.xml') return xml(await sitemapIndex(site, deps, base));
    const g = p.match(/^\/sitemap-(pages|guides|entities|daily)\.xml$/);
    if (g) {
      const urls = await indexablePaths(site, g[1] as SitemapGroup, deps);
      return urls.length ? xml(urlset(base, urls)) : null;
    }
    const a = p.match(/^\/sitemap-addresses-(\d{1,3})\.xml$/);
    if (a && Number(a[1]) >= 1) {
      const urls = await addressPage(site, deps, Number(a[1]));
      return urls.length ? xml(urlset(base, urls)) : null;
    }
    // The old single-file sitemap of the hub.
    if (p === '/sitemap-site.xml') return new Response(null, { status: 301, headers: { location: '/sitemap.xml' } });
    return null;
  };
  const res = await edgeSwr(req, deps.ctx, { ttl: 3600, swr: 86400 }, async () => (await build()) ?? new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } }));
  return res;
}

// ---------- llms.txt ----------

/** Names for the fixed pages, so llms.txt reads as a site map for a person or a model. */
const PAGE_NAMES: Record<string, string> = {
  '/': 'Home: latest blocks, network stats and search',
  '/rich-list': 'Rich list: the largest addresses by balance, with labels',
  '/whales': 'Whale alerts: the largest recent transactions',
  '/flows': 'Exchange flows: coins moving in and out of labelled exchanges',
  '/labels': 'Address label registry (open, community reviewed)',
  '/blocks': 'Latest blocks',
  '/mempool': 'Mempool: unconfirmed transactions and fees',
  '/api': 'Free JSON API reference for this chain',
  '/about': 'About, sources and FAQ',
  '/mining': 'Mining: hashrate, difficulty and pools',
  '/mining/pools': 'Mining pool share',
  '/mweb': 'MWEB (MimbleWimble Extension Blocks) activity',
  '/mweb/blocks': 'MWEB per block',
  '/graphs': 'Charts',
  '/top-txs': 'Largest recent transactions',
  '/miners': 'Miners and merge-mining parents',
  '/stats': 'Chain statistics',
  '/collections': 'Inscription collections',
  '/merge-mining': 'Merge mining: which Scrypt chains are mined alongside Litecoin',
  '/calculator': 'Scrypt mining calculator',
  '/tracker': 'Merge-mining tracker',
  '/pools': 'Scrypt mining pool directory',
  '/auxpow-chain-ids': 'AuxPoW chain id registry',
  '/calendar': 'Halvings and network upgrade calendar',
  '/solo': 'Solo mining hall of fame: Litecoin blocks found by solo miners',
  '/solo/odds': 'Solo mining odds calculator',
  '/digibyte-scrypt': 'DigiByte scrypt: solo blocks and chain stats',
  '/reserves': 'Exchange reserves for LTC and DOGE',
  '/developers': 'Developers: free JSON API, API keys and the MCP server',
  '/pricing': 'API Pro plans',
  '/mcp': 'MCP server for AI assistants',
  '/halving': 'Halving countdown',
  '/supply': 'Circulating supply and issuance',
  '/fees': 'Fee estimates',
  '/convert': 'Coin to USD converter',
  '/tools': 'Tools',
  '/tools/decode-tx': 'Decode a raw transaction',
  '/tools/verify-message': 'Verify a signed message',
  '/rich-list/distribution': 'Wealth distribution by balance band',
  '/whales/archive': 'Whale alert archive by day',
  '/advertise': 'Advertise and sponsor slots',
  '/widgets': 'Embeddable widgets',
  '/status': 'Live status of every data source',
  '/terms': 'Terms of use',
  '/privacy': 'Privacy policy',
  '/contact': 'Contact',
  '/brand': 'Brand kit',
};

async function llmsTxt(site: SiteId, deps: SeoDeps, base: string): Promise<string> {
  const s = SITES[site];
  const hub = 'https://scryptscan.com';
  // Named pages first; templated pages (/convert/1-ltc-to-usd, /graphs/x) are left out.
  const pages = (await indexablePaths(site, 'pages', deps).catch(() => [] as SeoUrl[]))
    .filter((u) => !u.path.includes('?') && !/^\/(graphs|convert)\/./.test(u.path))
    .sort((a, b) => Number(!PAGE_NAMES[a.path]) - Number(!PAGE_NAMES[b.path]));
  const guides = guidesFor(site);
  const lines: string[] = [`# ${s.name}`, '', `> ${s.tagline}`, ''];
  lines.push(
    site === 'hub'
      ? `${s.name} is the hub of a family of independent explorers for Litecoin and the merge-mined Scrypt chains: litecoinscan.com, dogecoinscan.com, bellscoinscan.com, pepecoinscan.com, dingocoinscan.com and litvmscan.com.`
      : `${s.name} is an independent ${s.chain} explorer in the ScryptScan family (${hub}).`,
    `It is not affiliated with ${s.owners}. Data comes from public nodes and explorers and is shown with its source.`,
    '',
    '## Key pages',
    ...pages.map((u) => `- [${PAGE_NAMES[u.path] ?? u.path}](${base}${u.path})`),
  );
  if (site === 'ltc' || site === 'doge') lines.push(`- [Rich list CSV download](${base}/rich-list.csv): free, no key`);
  if (guides.length) {
    lines.push('', '## Guides', `- [All guides](${base}/learn)`);
    for (const g of guides) lines.push(`- [${g.title}](${base}/learn/${g.slug}): ${g.blurb}`);
  }
  lines.push(
    '',
    '## Data access for programs and AI assistants',
    `- [Free JSON API and keys](${hub}/developers): 60 requests a minute without a key`,
    ...(site === 'litvm' || site === 'hub' ? [] : [`- [API reference for ${s.chain}](${base}/api)`]),
    `- [MCP server](${hub}/mcp): remote MCP endpoint at ${hub}/mcp, read-only tools for addresses, transactions, blocks, rich lists and labels`,
    `- [API Pro](${hub}/pricing): higher limits and larger pages`,
    '',
    '## Crawling',
    'Please use the API or MCP server rather than crawling transaction, block and address pages; AI training crawlers are kept off those paths (see /robots.txt).',
    '',
  );
  return lines.join('\n');
}
