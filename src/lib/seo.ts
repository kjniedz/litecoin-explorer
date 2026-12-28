// Technical SEO for every family site: the index policy (which pages search engines may index), the
// sitemap registry, robots.txt, JSON-LD builders and the edge cache with stale-while-revalidate.
//
// Sitemaps. Every site serves /sitemap.xml as an index of child sitemaps:
//   sitemap-pages.xml        fixed pages (home, lists, charts, tools)
//   sitemap-guides.xml       /learn and every guide
//   sitemap-entities.xml     labelled entities, inscription collections, mining pools
//   sitemap-daily.xml        dated archive pages (whale days and the like)
//   sitemap-addresses-N.xml  indexable addresses, ADDR_CHUNK per file
// Pages register themselves with registerPaths(); src/sitemap.ts builds the XML. A module that adds a
// page calls registerPaths at import time, for example:
//   registerPaths('ltc', 'pages', () => [{ path: '/halving', changefreq: 'daily' }]);
// Only indexable URLs belong in a sitemap: anything rendered with noindex must stay out.
import type { SiteId } from './sites';
import { robotsGroups } from './crawlers';

export type SitemapGroup = 'pages' | 'guides' | 'entities' | 'daily';
export const SITEMAP_GROUPS: SitemapGroup[] = ['pages', 'guides', 'entities', 'daily'];

export interface SeoUrl {
  path: string;
  /** Unix seconds, a Date or an ISO date (YYYY-MM-DD). */
  lastmod?: number | string | Date | null;
  changefreq?: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly';
  priority?: number;
}

/** What a provider can read: the site's own D1 (DB_LTC or DB_DOGE on those sites), the shared ones, ctx. */
export interface SeoDeps {
  site: SiteId;
  db?: D1Database; // the per-coin database on litecoinscan / dogecoinscan
  ltc: D1Database; // DB_LTC (shared tables: signups, kv, aux)
  alts: D1Database; // DB_ALTS
  doge?: D1Database; // DB_DOGE, for hub pages that read both chains
  ctx: ExecutionContext;
  /** Runs fn inside the site's coin context (litecoinscan / dogecoinscan), for upstream helpers like space.*. */
  inCoin?: <T>(fn: () => Promise<T>) => Promise<T>;
}

export type SeoProvider = (deps: SeoDeps) => SeoUrl[] | Promise<SeoUrl[]>;

const REGISTRY = new Map<string, SeoProvider[]>();
const key = (site: SiteId, group: SitemapGroup) => `${site}:${group}`;

/** Add URLs to a site's sitemap group. `site` can be one id, a list, or '*' for every site. */
export function registerPaths(site: SiteId | SiteId[] | '*', group: SitemapGroup, provider: SeoProvider): void {
  const ids: SiteId[] = site === '*' ? ['hub', 'ltc', 'doge', 'bells', 'pep', 'dingo', 'litvm'] : Array.isArray(site) ? site : [site];
  for (const id of ids) {
    const k = key(id, group);
    REGISTRY.set(k, [...(REGISTRY.get(k) ?? []), provider]);
  }
}

/** Every registered indexable path of one group on one site, de-duplicated (first entry wins). */
export async function indexablePaths(site: SiteId, group: SitemapGroup, deps: SeoDeps): Promise<SeoUrl[]> {
  const providers = REGISTRY.get(key(site, group)) ?? [];
  const lists = await Promise.all(providers.map((p) => Promise.resolve().then(() => p(deps)).catch((e) => (console.error('sitemap provider', site, group, String(e)), [] as SeoUrl[]))));
  const seen = new Set<string>();
  const out: SeoUrl[] = [];
  for (const u of lists.flat()) {
    if (!u.path.startsWith('/') || seen.has(u.path)) continue;
    seen.add(u.path);
    out.push(u);
  }
  return out;
}

// ---------- index policy ----------

/** The robots meta for pages kept out of the index: links are still followed. */
export const NOINDEX = 'noindex,follow';
/** Blocks older than this are noindex (and out of sitemaps). */
export const BLOCK_INDEX_DAYS = 30;
/** Ranked addresses up to this rank are indexable. */
export const ADDRESS_INDEX_RANK = 10_000;
/** Ranked addresses up to this rank go in the address sitemaps (labelled ones always do). */
export const ADDRESS_SITEMAP_RANK = 1_000;

/** A block page is indexable while the block is recent. `time` in unix seconds. */
export function blockIndexable(time: number | null | undefined, now = Date.now() / 1000): boolean {
  return !!time && now - time <= BLOCK_INDEX_DAYS * 86400;
}

/**
 * Transaction pages are never indexed (noindex,follow): there are hundreds of millions, each is thin, and
 * crawling them burned upstream budget. Whale moves are indexed through the daily whale pages instead.
 */
export function txIndexable(_t: { whale?: boolean; labelled?: boolean; mweb?: boolean }): boolean {
  return false;
}

/** An address page is indexable when it is labelled, or ranked in the top 10K with a positive balance. */
export function addressIndexable(a: { labelled?: boolean; rank?: number | null; balance?: number | null }): boolean {
  if (a.labelled) return true;
  return !!a.rank && a.rank <= ADDRESS_INDEX_RANK && (a.balance ?? 0) > 0;
}

/** Whole coins for a description: "1,234,567" or "12.5". */
export function coinText(coins: number): string {
  const abs = Math.abs(coins);
  return coins.toLocaleString('en-US', { maximumFractionDigits: abs >= 1000 ? 0 : abs >= 1 ? 2 : 8 });
}

/** A unique description for an address page, with the numbers that set it apart. */
export function addressDescription(o: { chain: string; ticker: string; address: string; label?: string | null; rank?: number | null; balanceCoins?: number | null; txCount?: number | null }): string {
  const short = `${o.address.slice(0, 10)}…${o.address.slice(-6)}`;
  const parts: string[] = [];
  const who = o.label ? `${o.label} (${o.chain} address ${short})` : `${o.chain} address ${o.address}`;
  if (o.balanceCoins !== null && o.balanceCoins !== undefined) parts.push(`holds ${coinText(o.balanceCoins)} ${o.ticker}`);
  if (o.rank) parts.push(`ranked #${o.rank.toLocaleString('en-US')} on the ${o.chain} rich list`);
  if (o.txCount) parts.push(`${o.txCount.toLocaleString('en-US')} transactions`);
  const facts = parts.length ? `${who} ${parts.join(', ')}.` : `${who}.`;
  return `${facts} Balance history, labels and every transaction.`;
}

// ---------- robots.txt ----------

/**
 * robots.txt for a site: everything allowed except private or infinite paths, AI training crawlers kept
 * off per-object pages, scrapers kept out (src/lib/crawlers.ts), plus the sitemap index.
 */
export function robotsTxt(originUrl: string, disallow: string[], hub = false): Response {
  const lines = [...robotsGroups(disallow, hub), `Sitemap: ${originUrl}/sitemap.xml`, ''];
  return new Response(lines.join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}

// ---------- JSON-LD ----------

const CTX = 'https://schema.org';

export function websiteLd(name: string, originUrl: string, description?: string, search = true): object {
  return {
    '@context': CTX,
    '@type': 'WebSite',
    name,
    url: originUrl + '/',
    ...(description ? { description } : {}),
    publisher: { '@type': 'Organization', name: 'ScryptScan', url: 'https://scryptscan.com/' },
    ...(search ? { potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${originUrl}/search?q={search_term_string}` }, 'query-input': 'required name=search_term_string' } } : {}),
  };
}

export function organizationLd(name: string, originUrl: string, logo: string): object {
  return { '@context': CTX, '@type': 'Organization', name, url: originUrl + '/', logo, sameAs: ['https://github.com/kjniedz/litecoin-explorer'] };
}

/** Dataset for rich lists and charts. `url` absolute; `download` optional CSV/JSON distributions. */
export function datasetLd(o: { name: string; description: string; url: string; keywords?: string[]; modified?: number | null; download?: { url: string; format: string }[]; temporal?: string }): object {
  return {
    '@context': CTX,
    '@type': 'Dataset',
    name: o.name,
    description: o.description.length >= 50 ? o.description : `${o.description} Data published by ScryptScan, free to reuse with attribution.`,
    url: o.url,
    isAccessibleForFree: true,
    license: 'https://opensource.org/licenses/MIT',
    creator: { '@type': 'Organization', name: 'ScryptScan', url: 'https://scryptscan.com/' },
    ...(o.keywords?.length ? { keywords: o.keywords } : {}),
    ...(o.modified ? { dateModified: new Date(o.modified * 1000).toISOString() } : {}),
    ...(o.temporal ? { temporalCoverage: o.temporal } : {}),
    ...(o.download?.length ? { distribution: o.download.map((d) => ({ '@type': 'DataDownload', encodingFormat: d.format, contentUrl: d.url })) } : {}),
  };
}

export function faqLd(qa: [string, string][]): object {
  return { '@context': CTX, '@type': 'FAQPage', mainEntity: qa.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) };
}

export function articleLd(o: { headline: string; description: string; url: string; modified: string; site: string }): object {
  return {
    '@context': CTX,
    '@type': 'TechArticle',
    headline: o.headline,
    description: o.description,
    url: o.url,
    dateModified: o.modified,
    author: { '@type': 'Organization', name: o.site },
    publisher: { '@type': 'Organization', name: 'ScryptScan', url: 'https://scryptscan.com/' },
  };
}

// ---------- edge cache ----------

const AT = 'x-edge-at';

/**
 * Edge cache with stale-while-revalidate for built HTML pages. Fresh for `ttl` seconds; for `swr` more
 * seconds the stale copy is served at once while a fresh one is built in the background. The key is
 * origin + path plus only the normalized params the route reads, so junk query strings share a copy.
 * Only 200 responses without cookies or no-store are kept.
 */
export async function edgeSwr(req: Request, ctx: ExecutionContext, opts: { ttl: number; swr?: number; params?: Record<string, string | number | null> }, build: () => Promise<Response>): Promise<Response> {
  // GET only: a HEAD response has no body, so caching it under the GET key would blank the page.
  if (req.method !== 'GET') return build();
  const swr = opts.swr ?? opts.ttl * 10;
  const u = new URL(req.url);
  const k = new URL(u.origin + u.pathname);
  for (const [name, v] of Object.entries(opts.params ?? {}).sort(([a], [b]) => a.localeCompare(b))) if (v !== null && v !== '') k.searchParams.set(name, String(v));
  const cacheKey = new Request(k.toString(), { method: 'GET' });
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  if (!cache) return build();
  const store = async (res: Response, background = false): Promise<Response> => {
    if (res.status !== 200 || res.headers.has('set-cookie') || /no-store|private/.test(res.headers.get('cache-control') ?? '')) return res;
    const out = new Response(res.body, res);
    out.headers.set(AT, String(Date.now()));
    // The stored copy lives through the stale window; browsers get the fresh window only.
    out.headers.set('cache-control', `public, max-age=${opts.ttl + swr}`);
    if (background) {
      await cache.put(cacheKey, out).catch(() => {});
      return res;
    }
    ctx.waitUntil(cache.put(cacheKey, out.clone()).catch(() => {}));
    out.headers.set('cache-control', `public, max-age=${Math.min(opts.ttl, 60)}`);
    out.headers.set('x-edge-cache', 'MISS');
    return out;
  };
  const hit = await cache.match(cacheKey).catch(() => undefined);
  if (hit) {
    const age = (Date.now() - Number(hit.headers.get(AT) ?? 0)) / 1000;
    const out = new Response(hit.body, hit);
    out.headers.set('cache-control', `public, max-age=${Math.min(opts.ttl, 60)}`);
    if (age <= opts.ttl) {
      out.headers.set('x-edge-cache', 'HIT');
      return out;
    }
    if (age <= opts.ttl + swr) {
      out.headers.set('x-edge-cache', 'STALE');
      ctx.waitUntil(build().then((r) => store(r, true)).catch(() => {}));
      return out;
    }
  }
  return store(await build());
}

/** Response header a page sets when its content no longer changes (a deeply confirmed tx or block). */
export const IMMUTABLE_HINT = 'x-cache-hint';
/** Confirmations after which a tx or block page is treated as final. */
export const FINAL_CONFIRMATIONS = 6;
/** How long a last-good copy of an object page is kept for upstream outages. */
const STALE_IF_ERROR = 7 * 86400;
/** Fresh window for final pages. */
const FINAL_TTL = 7 * 86400;

/**
 * Edge cache for per-object pages (tx, block, address). Fresh for `ttl` seconds, or a week when the page
 * marked itself final with IMMUTABLE_HINT. When the upstream is busy (a 5xx), the last good copy up to a
 * week old answers instead of the "Data source busy" page, so floods and upstream outages do not turn
 * into hundreds of thousands of 503s.
 */
export async function edgeObject(req: Request, ctx: ExecutionContext, opts: { ttl: number; params?: Record<string, string | number | null> }, build: () => Promise<Response>): Promise<Response> {
  if (req.method !== 'GET') return build();
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  if (!cache) return strip(await build());
  const u = new URL(req.url);
  const k = new URL(u.origin + '/__obj' + u.pathname);
  for (const [name, v] of Object.entries(opts.params ?? {}).sort(([a], [b]) => a.localeCompare(b))) if (v !== null && v !== '') k.searchParams.set(name, String(v));
  const cacheKey = new Request(k.toString(), { method: 'GET' });
  const hit = await cache.match(cacheKey).catch(() => undefined);
  const age = hit ? (Date.now() - Number(hit.headers.get(AT) ?? 0)) / 1000 : Infinity;
  const fresh = hit ? (hit.headers.get(IMMUTABLE_HINT) === 'immutable' ? FINAL_TTL : opts.ttl) : 0;
  const serve = (r: Response, state: string) => {
    const out = new Response(r.body, r);
    out.headers.delete(IMMUTABLE_HINT);
    out.headers.delete(AT);
    out.headers.set('cache-control', `public, max-age=${Math.min(fresh || opts.ttl, 300)}`);
    out.headers.set('x-edge-cache', state);
    return out;
  };
  if (hit && age <= fresh) return serve(hit, 'HIT');
  let res: Response;
  try {
    res = await build();
  } catch (e) {
    if (hit && age <= STALE_IF_ERROR) return serve(hit, 'STALE-IF-ERROR');
    throw e;
  }
  if (res.status >= 500 && hit && age <= STALE_IF_ERROR) return serve(hit, 'STALE-IF-ERROR');
  if (res.status !== 200 || res.headers.has('set-cookie') || /no-store|private/.test(res.headers.get('cache-control') ?? '')) return strip(res);
  const final = res.headers.get(IMMUTABLE_HINT) === 'immutable';
  const stored = new Response(res.body, res);
  stored.headers.set(AT, String(Date.now()));
  stored.headers.set('cache-control', `public, max-age=${STALE_IF_ERROR}`);
  ctx.waitUntil(cache.put(cacheKey, stored.clone()).catch(() => {}));
  const out = new Response(stored.body, stored);
  out.headers.delete(IMMUTABLE_HINT);
  out.headers.delete(AT);
  out.headers.set('cache-control', `public, max-age=${final ? 300 : Math.min(opts.ttl, 60)}`);
  out.headers.set('x-edge-cache', 'MISS');
  return out;
}

function strip(res: Response): Response {
  if (!res.headers.has(IMMUTABLE_HINT)) return res;
  const out = new Response(res.body, res);
  out.headers.delete(IMMUTABLE_HINT);
  return out;
}
