// Embeddable widgets (/embed/price, /embed/whales, /embed/richlist on every chain site) and the address
// rank share card (/card/{address}.png and .svg). The pages here are standalone: no site layout, no
// script, inline CSS, light and dark (system or ?theme=), and every one carries a "Powered by" backlink.
// Data comes from the caller (src/revenue-routes.tsx for Litecoin and Dogecoin, src/esplora for the rest).
import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { SITES, origin, type SiteId } from './lib/sites';
import { cardPng, cardSvg, type CardInput } from './lib/card';
import { fmtPct } from './views/revenue';

export type EmbedKind = 'price' | 'whales' | 'richlist';
export const EMBED_KINDS: EmbedKind[] = ['price', 'whales', 'richlist'];

export interface PriceData {
  price: number | null;
  change24h: number | null;
  height: number | null;
  marketCap: number | null;
}
export interface ListRow {
  lead: string; // rank (#1) or time ago
  name: string; // label or shortened address
  href: string; // absolute link on the explorer
  amount: string; // "12,345 LTC"
  sub?: string; // "$1.2M" or a move type
}

const short = (a: string, n = 6) => (a.length > n * 2 + 3 ? `${a.slice(0, n)}…${a.slice(-n)}` : a);
export { short as shortAddr };

export function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `$${(n / 1e3).toFixed(1)}K`;
  if (a >= 1) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (a >= 0.01) return `$${n.toFixed(4)}`;
  return a ? `$${n.toPrecision(3)}` : '$0';
}

export function fmtCoins(v: number, ticker: string): string {
  const a = Math.abs(v);
  const s = a >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : a >= 1e4 ? `${Math.round(v).toLocaleString('en-US')}` : v.toLocaleString('en-US', { maximumFractionDigits: a >= 1 ? 2 : 6 });
  return `${s} ${ticker}`;
}

export function ago(ts: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// Site accents as in public/style.css (light, dark).
const ACC: Record<SiteId, [string, string]> = {
  hub: ['#345d9d', '#5b8ee0'],
  ltc: ['#345d9d', '#5b8ee0'],
  doge: ['#8a6d14', '#d9b84a'],
  bells: ['#b0452c', '#ec7d5e'],
  pep: ['#24783a', '#5cc479'],
  dingo: ['#0b7480', '#3cc4d2'],
  litvm: ['#5a4fcf', '#8c83f0'],
};

const CSS = (site: SiteId) => {
  const [l, d] = ACC[site];
  const light = `--bg:#fff;--ink:#0f1a2e;--muted:#5d6b82;--line:#e3e8f0;--acc:${l};--pos:#0f8a5f;--neg:#c2413b;color-scheme:light`;
  const dark = `--bg:#111a2c;--ink:#e6ecf5;--muted:#8b98ad;--line:#1f2b42;--acc:${d};--pos:#34c38f;--neg:#f06a62;color-scheme:dark`;
  return `:root{${light}}@media (prefers-color-scheme:dark){:root:not(.light){${dark}}}:root.dark{${dark}}:root.light{${light}}
*{box-sizing:border-box}html,body{margin:0;height:100%}body{font:14px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,sans-serif;background:var(--bg);color:var(--ink);display:flex;flex-direction:column;border:1px solid var(--line);border-radius:12px;overflow:hidden}
a{color:inherit;text-decoration:none}a:hover{text-decoration:underline}
.h{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--line);font-weight:600}.h b{color:var(--acc)}.h span{color:var(--muted);font-weight:500;font-size:12px}
.m{flex:1;padding:12px 14px;overflow:hidden}.f{padding:7px 14px;border-top:1px solid var(--line);font-size:12px;color:var(--muted);display:flex;justify-content:space-between;gap:8px}.f a{color:var(--acc);font-weight:600}
.px{font-size:30px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.pill{display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;font-size:13px;font-weight:600;vertical-align:middle}.up{color:var(--pos);background:color-mix(in srgb,var(--pos) 14%,transparent)}.dn{color:var(--neg);background:color-mix(in srgb,var(--neg) 14%,transparent)}
.kv{display:flex;flex-wrap:wrap;gap:2px 14px;margin-top:6px;color:var(--muted);font-size:13px}.kv strong{color:var(--ink);font-weight:600}
ol{list-style:none;margin:0;padding:0}li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 10px;align-items:baseline;padding:7px 0;border-bottom:1px solid var(--line)}li:last-child{border-bottom:0}
.l{color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums;min-width:2.2em}.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}.a{text-align:right;font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}.s{grid-column:2/4;color:var(--muted);font-size:12px;margin-top:-4px}
.e{color:var(--muted);padding:20px 0;text-align:center}`;
};

const TITLES: Record<EmbedKind, string> = { price: 'Price', whales: 'Whale alerts', richlist: 'Rich list' };

/** Standalone widget page. */
export function embedHtml(site: SiteId, kind: EmbedKind, body: Child, theme: string | null, note?: string): string {
  const s = SITES[site];
  const o = origin(site);
  const path = kind === 'price' ? '/' : kind === 'whales' ? (site === 'ltc' || site === 'doge' ? '/whales' : '/top-txs') : '/rich-list';
  const cls = theme === 'dark' || theme === 'light' ? theme : '';
  const doc = (
    <html lang="en" class={cls || undefined}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>{`${s.chain} ${TITLES[kind].toLowerCase()} by ${s.name}`}</title>
        <base target="_blank" />
        <style>{raw(CSS(site))}</style>
      </head>
      <body>
        <div class="h">
          <a href={o + path} rel="noopener">
            {s.chain} <b>{TITLES[kind].toLowerCase()}</b>
          </a>
          {note ? <span>{note}</span> : null}
        </div>
        <div class="m">{body}</div>
        <div class="f">
          <span>Live data</span>
          <span>
            Powered by{' '}
            <a href={o + '/'} rel="noopener">
              {s.name}
            </a>
          </span>
        </div>
      </body>
    </html>
  );
  return '<!doctype html>' + String(doc);
}

export function PriceBody(props: { site: SiteId; d: PriceData }) {
  const s = SITES[props.site];
  const { d } = props;
  if (d.price === null) return <p class="e">Price unavailable right now.</p>;
  const ch = d.change24h;
  return (
    <>
      <div>
        <span class="px">{fmtUsd(d.price)}</span>
        {ch !== null && Number.isFinite(ch) ? (
          <span class={`pill ${ch >= 0 ? 'up' : 'dn'}`} title="24 hour change">
            {ch >= 0 ? '+' : ''}
            {ch.toFixed(2)}%
          </span>
        ) : null}
      </div>
      <div class="kv">
        <span>
          1 {s.ticker} in USD
        </span>
        {d.height ? (
          <span>
            Block <strong>{d.height.toLocaleString('en-US')}</strong>
          </span>
        ) : null}
        {d.marketCap ? (
          <span>
            Cap <strong>{fmtUsd(d.marketCap)}</strong>
          </span>
        ) : null}
      </div>
    </>
  );
}

export function ListBody(props: { rows: ListRow[]; empty: string }) {
  if (!props.rows.length) return <p class="e">{props.empty}</p>;
  return (
    <ol>
      {props.rows.map((r) => (
        <li>
          <span class="l">{r.lead}</span>
          <a class="n" href={r.href} rel="noopener" title={r.name}>
            {r.name}
          </a>
          <span class="a">{r.amount}</span>
          {r.sub ? <span class="s">{r.sub}</span> : null}
        </li>
      ))}
    </ol>
  );
}

export const embedLimit = (q: string | null | undefined) => Math.max(3, Math.min(10, Number(q) || 5));

/** Response headers for a widget: frameable anywhere, nothing else loads, cached at the edge for a minute. */
export function embedResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "frame-ancestors *; default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      'cache-control': 'public, max-age=60, s-maxage=60',
      'x-robots-tag': 'noindex',
      'referrer-policy': 'strict-origin-when-cross-origin',
    },
  });
}

/** Edge cache for GET responses (widgets, cards). */
/** `keep` lists the query params that change the output; others are dropped from the cache key so random query strings cannot force a fresh render. Omit it to keep every param. */
export async function edgeCached(req: Request, ctx: { waitUntil(p: Promise<unknown>): void }, ttl: number, make: () => Promise<Response>, keep?: string[]): Promise<Response> {
  if (req.method !== 'GET') return make();
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  const u = new URL(req.url);
  if (keep) {
    const kept = new URLSearchParams();
    for (const k of keep.sort()) for (const v of u.searchParams.getAll(k)) kept.append(k, v);
    u.search = kept.toString();
  }
  const key = new Request(u.toString(), { method: 'GET' });
  const hit = cache ? await cache.match(key).catch(() => undefined) : undefined;
  if (hit) return hit;
  const res = await make();
  if (cache && res.status === 200) {
    const copy = new Response(res.clone().body, res);
    copy.headers.set('cache-control', `public, max-age=${ttl}, s-maxage=${ttl}`);
    ctx.waitUntil(cache.put(key, copy).catch(() => undefined));
  }
  return res;
}

// ---------- rank card ----------

export interface RankData {
  site: SiteId;
  address: string;
  rank: number;
  balanceCoins: number;
  usd: number | null;
  holders: number | null; // addresses with a balance, for "top x%"
  label: string | null;
}

export function topPct(rank: number, holders: number | null): number | null {
  return holders && holders > rank ? (rank / holders) * 100 : null;
}

export function cardInput(d: RankData): CardInput {
  const s = SITES[d.site];
  const pct = topPct(d.rank, d.holders);
  const chips = [fmtCoins(d.balanceCoins, s.ticker)];
  if (d.usd) chips.push(fmtUsd(d.usd));
  return {
    site: d.site,
    word: s.word,
    domain: s.host,
    kicker: d.label ? d.label : `${s.chain} rich list`,
    title: `Rank #${d.rank.toLocaleString('en-US')}`,
    sub: pct ? `Top ${fmtPct(pct)} of ${s.chain} addresses` : `Among the largest ${s.ticker} addresses`,
    chips,
    foot: short(d.address, 10),
  };
}

/** /card/{address}.png or .svg. null data = the address has no rank: send the site's default card. */
export async function cardResponse(site: SiteId, fmt: 'png' | 'svg', d: RankData | null): Promise<Response> {
  if (!d) return new Response(null, { status: 302, headers: { location: `/og-${site}.png`, 'cache-control': 'public, max-age=600' } });
  const input = cardInput(d);
  const headers = { 'cache-control': 'public, max-age=3600, s-maxage=3600', 'x-robots-tag': 'noindex', 'access-control-allow-origin': '*' };
  if (fmt === 'svg') return new Response(cardSvg(input), { headers: { ...headers, 'content-type': 'image/svg+xml; charset=utf-8' } });
  return new Response(await cardPng(input), { headers: { ...headers, 'content-type': 'image/png' } });
}

/** Parse /card/{address}.{png|svg}. */
export function parseCardPath(p: string): { address: string; fmt: 'png' | 'svg' } | null {
  const m = p.match(/^\/card\/([0-9A-Za-z]{14,90})\.(png|svg)$/);
  return m ? { address: m[1], fmt: m[2] as 'png' | 'svg' } : null;
}
