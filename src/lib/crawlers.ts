// Crawler policy for every family site, in robots.txt and enforced at the Worker.
//   Search engines and AI search / user agents (Googlebot, Bingbot, OAI-SearchBot, ChatGPT-User,
//   Claude-SearchBot, Claude-User, PerplexityBot): everything public.
//   AI training crawlers (GPTBot, ClaudeBot): hubs, rich lists, labels, entities, guides and daily pages,
//   but not the endless transaction, block, address and MWEB pages. Those cost an upstream call each and
//   a stale copy in a training set is worth nothing; the free API and MCP server are the way in.
//   Scrapers that send no visitors (Bytespider, CCBot, Exa, Meta's training agent and the like): nothing.
// Week of 2026-12-21: GPTBot made 65 to 91% of requests on most chain domains, mostly on those pages.

/** User agents with no access at all. Matched case-insensitively against the User-Agent header. */
export const BLOCKED_UA = ['Bytespider', 'CCBot', 'ExaSearchBot', 'Exabot', 'meta-externalagent', 'Diffbot', 'img2dataset', 'omgili', 'ImagesiftBot'];

/** AI training crawlers: allowed on hubs, kept off the per-object pages below. */
export const TRAINING_UA = ['GPTBot', 'ClaudeBot', 'anthropic-ai', 'cohere-training-data-crawler'];

/** Per-object path prefixes training crawlers may not fetch (robots.txt form). */
export const OBJECT_PREFIXES = ['/tx/', '/block/', '/address/', '/mweb/', '/inscription/'];

const SITE_PREFIX = '(?:(?:ltc|doge|bells|pep|dingo|litvm)/)?';
const OBJECT_RE = new RegExp(`^/${SITE_PREFIX}(?:tx|block|address|mweb|inscription)/`);
const BLOCKED_RE = new RegExp(BLOCKED_UA.map((s) => s.replace(/[-]/g, '\\-')).join('|'), 'i');
const TRAINING_RE = new RegExp(`\\b(?:${TRAINING_UA.map((s) => s.replace(/[-]/g, '\\-')).join('|')})\\b`, 'i');

/** Hub paths that redirect to a chain domain carry the chain prefix (/ltc/tx/...). */
const HUB_OBJECT_PREFIXES = ['ltc', 'doge', 'bells', 'pep', 'dingo', 'litvm'].flatMap((id) => OBJECT_PREFIXES.map((p) => `/${id}${p}`));

export type CrawlerKind = 'blocked' | 'training' | null;

export function crawlerKind(ua: string | null): CrawlerKind {
  if (!ua) return null;
  if (BLOCKED_RE.test(ua)) return 'blocked';
  if (TRAINING_RE.test(ua)) return 'training';
  return null;
}

/** True when `path` is a per-object page (any family site, with or without the /{chain} prefix). */
export const isObjectPath = (path: string) => OBJECT_RE.test(path);

/**
 * The Worker side of robots.txt: a 403 for blocked agents anywhere and for training crawlers on
 * per-object pages. robots.txt, llms.txt and the well-known files stay readable to everyone.
 */
export function crawlerGate(req: Request, path: string): Response | null {
  if (path === '/robots.txt' || path === '/llms.txt' || path.startsWith('/.well-known/')) return null;
  const kind = crawlerKind(req.headers.get('user-agent'));
  if (!kind) return null;
  if (kind === 'training' && !isObjectPath(path)) return null;
  const body =
    kind === 'blocked'
      ? 'This crawler is not permitted on this site. See /robots.txt.\n'
      : 'Transaction, block and address pages are not open to AI training crawlers. See /robots.txt and /llms.txt; the free JSON API is at https://scryptscan.com/developers.\n';
  return new Response(body, { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600', 'x-robots-tag': 'noindex' } });
}

/** robots.txt groups for a site, given the paths every crawler stays out of. */
export function robotsGroups(disallow: string[], hub: boolean): string[] {
  const objects = hub ? [...OBJECT_PREFIXES, ...HUB_OBJECT_PREFIXES] : OBJECT_PREFIXES;
  const dis = (list: string[]) => list.map((d) => `Disallow: ${d}`);
  return [
    '# Search engines and AI search or user agents: every public page.',
    'User-agent: *',
    'Allow: /',
    ...dis(disallow),
    '',
    '# AI training crawlers: hubs, rich lists, labels, entities and guides, not per-object pages.',
    '# For bulk data use the free JSON API (https://scryptscan.com/developers) or the MCP server.',
    ...TRAINING_UA.map((u) => `User-agent: ${u}`),
    'Allow: /',
    ...dis([...disallow, ...objects]),
    'Crawl-delay: 2',
    '',
    '# No access.',
    ...BLOCKED_UA.map((u) => `User-agent: ${u}`),
    'Disallow: /',
    '',
  ];
}
