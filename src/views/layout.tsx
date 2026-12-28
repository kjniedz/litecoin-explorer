import type { Child } from 'hono/jsx';
import { C } from '../lib/coin';
import { raw } from 'hono/html';
import { inlineScript } from '../lib/security';
import { absUrl, CHAIN_SITE_IDS, SITES, type SiteId } from '../lib/sites';
import { MARK, MARK_COLOR } from '../lib/marks';
import { NOINDEX } from '../lib/seo';
import { topGuides } from './learn';

/** Applies the saved theme before first paint. Allowed by its CSP hash. */
const THEME_SCRIPT = inlineScript("try{var t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t}catch(e){}");

export interface PageMeta {
  title: string;
  description?: string;
  path: string;
  site: string; // per-coin name ("Litecoin Explorer") or the brand on hub pages
  siteUrl: string; // per-coin base (https://scryptscan.com/ltc) or the root on hub pages
  brand?: string; // ScryptScan
  rootUrl?: string; // https://scryptscan.com
  q?: string;
  noindex?: boolean;
  /** Canonical path with query when the page is a distinct indexable view (rich list page 2). Defaults to path. */
  canonical?: string;
  sister?: { name: string; url: string } | null;
  coins?: { id: string; name: string; url: string; on: boolean }[] | null;
  hub?: boolean; // the all-chains pages at the site root (no active coin)
  donate?: { ltc?: string; doge?: string };
  image?: string; // share card path under the root
  jsonld?: object[];
  crumbs?: [string, string][]; // [name, absolute path] for BreadcrumbList
  siteId?: SiteId; // which family site renders the page (defaults to the active coin, or the hub)
  nav?: [string, string][]; // main nav override for non-coin sites
  sources?: string; // data source credit in the footer on non-coin sites
  hideSearch?: boolean; // the page has its own hero search (family site home pages)
}

const ASSET_V = '31';
const BRAND = 'ScryptScan';

/**
 * The site's viewfinder mark (src/lib/marks.ts): ink brackets, a block in the site color, the chain glyph.
 * Ink follows the theme through CSS variables; the hub block is ink with a paper glyph.
 */
export function Logo(props: { id?: SiteId; size?: number }) {
  const s = props.size ?? 32;
  const id = props.id ?? 'hub';
  const hub = id === 'hub';
  const b = MARK.block;
  return (
    <svg width={s} height={s} viewBox="0 0 64 64" aria-hidden="true" class="logo">
      <path fill="none" style="stroke:var(--ink)" stroke-width={MARK.bracketWidth} stroke-linecap="round" d={MARK.brackets} />
      <rect x={b.x} y={b.y} width={b.size} height={b.size} rx={b.r} fill={hub ? undefined : MARK_COLOR[id]} style={hub ? 'fill:var(--ink)' : undefined} />
      <path fill="none" stroke={hub ? undefined : '#fff'} style={hub ? 'stroke:var(--panel)' : undefined} stroke-width={MARK.glyphWidth} stroke-linecap="round" stroke-linejoin="round" d={MARK.glyphs[id]} />
    </svg>
  );
}

function Wordmark(props: { id?: SiteId }) {
  return (
    <span class="wordmark">
      {SITES[props.id ?? 'hub'].word}
      <b>Scan</b>
    </span>
  );
}

function Head(props: { meta: PageMeta; fullTitle: string; desc: string; coin: string }) {
  const { meta, fullTitle, desc } = props;
  const root = (meta.rootUrl ?? meta.siteUrl).replace(/\/$/, '');
  const url = meta.siteUrl + (meta.canonical ?? meta.path);
  const chainSite = props.coin !== 'hub' && props.coin in SITES;
  const image = root + (meta.image ?? (chainSite ? `/og-${props.coin}.png` : '/og.png'));
  // Per-site icon set from brand/render.mjs: favicon-{id}.svg, apple-touch-icon-{id}.png, site-{id}.webmanifest.
  const sfx = chainSite ? `-${props.coin}` : '';
  const brand = meta.brand ?? BRAND;
  const ld: object[] = [...(meta.jsonld ?? [])];
  if (meta.crumbs?.length) {
    ld.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: meta.crumbs
        .map(([name, path]) => [name, absUrl(path, root)])
        .filter(([, u], i, all) => i === 0 || u !== all[i - 1][1])
        .map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
    });
  }
  return (
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{fullTitle}</title>
      <meta name="description" content={desc} />
      {meta.noindex ? <meta name="robots" content={NOINDEX} /> : null}
      <link rel="canonical" href={url} />
      <meta property="og:site_name" content={brand} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={desc} />
      <meta property="og:type" content="website" />
      <meta property="og:url" content={url} />
      <meta property="og:image" content={image} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={desc} />
      <meta name="twitter:image" content={image} />
      <meta name="theme-color" content="#0b1220" />
      <link rel="icon" href={`/favicon${sfx}.svg?v=${ASSET_V}`} type="image/svg+xml" />
      <link rel="apple-touch-icon" href={`/apple-touch-icon${sfx}.png?v=${ASSET_V}`} />
      <link rel="manifest" href={`/site${sfx}.webmanifest`} />
      {props.coin === 'litvm' ? null : <link rel="search" type="application/opensearchdescription+xml" title={brand} href={`/opensearch${sfx}.xml`} />}
      <link rel="stylesheet" href={`/style.css?v=${ASSET_V}`} />
      {raw(THEME_SCRIPT)}
      <script src={`/app.js?v=${ASSET_V}`} defer></script>
      {ld.length ? raw(`<script type="application/ld+json">${JSON.stringify(ld.length === 1 ? ld[0] : ld).replace(/</g, '\\u003c')}</script>`) : null}
    </head>
  );
}

/** Chain picker: the current chain's ticker, opening a menu of every family site. */
function ChainSwitch(props: { coins: { id: string; name: string; url: string; on: boolean }[] }) {
  const on = props.coins.find((k) => k.on);
  return (
    <details class="more chain-switch">
      <summary title="Switch chain">{on ? SITES[on.id as SiteId]?.ticker || on.id.toUpperCase() : 'Chains'}</summary>
      <div class="more-menu">
        {props.coins.map((k) => (
          <a href={k.url} class={k.on ? 'on' : ''} data-coin-link={k.id}>
            {SITES[k.id as SiteId]?.name ?? k.name}
          </a>
        ))}
        <a href="/" data-root>
          {BRAND}: all chains
        </a>
      </div>
    </details>
  );
}

function ThemeButton() {
  return (
    <button class="theme" type="button" data-theme-toggle aria-label="Toggle dark mode" title="Toggle dark mode">
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" fill="currentColor" />
      </svg>
    </button>
  );
}

/** Trust pages on the hub, linked from every site's footer (src/views/trust.tsx). */
const TRUST_LINKS: [string, string][] = [
  ['/status', 'Status'],
  ['/terms', 'Terms'],
  ['/privacy', 'Privacy'],
  ['/contact', 'Contact'],
  ['/brand', 'Brand kit'],
];

/** Footer links that only exist on the hub About page, so they always go to the hub (data-hub). */
const HUB_ONLY = new Set(['/about#faq', '/about#donate']);

/** Every link in the footer is absolute from the site root (data-root keeps the per-coin prefixer away). */
function Footer(props: { meta: PageMeta }) {
  const { meta } = props;
  const site = SITES[meta.siteId ?? (meta.hub ? 'hub' : (C.id as SiteId))];
  const year = new Date().getUTCFullYear();
  // Each site links its own key pages first; other family sites get one compact Network row below.
  // Links are written from the root: /{siteId}/x stays on (or goes to) that domain, plain paths go to the hub.
  const own = (href: string) => (site.id === 'hub' ? href : `/${site.id}${href}`);
  const ownPages: [string, string][] =
    site.id === 'ltc'
      ? [['/rich-list', 'Rich list'], ['/whales', 'Whale alerts'], ['/flows', 'Exchange flows'], ['/blocks', 'Blocks'], ['/mempool', 'Mempool'], ['/fees', 'Fees'], ['/halving', 'Halving countdown'], ['/supply', 'Supply'], ['/mining', 'Mining'], ['/graphs', 'Charts'], ['/mweb', 'MWEB'], ['/convert', 'LTC to USD'], ['/labels', 'Address labels']]
      : site.id === 'doge'
        ? [['/rich-list', 'Rich list'], ['/whales', 'Whale alerts'], ['/flows', 'Exchange flows'], ['/blocks', 'Blocks'], ['/mempool', 'Mempool'], ['/fees', 'Fees'], ['/halving', 'Does Dogecoin halve?'], ['/supply', 'Supply'], ['/mining', 'Mining'], ['/graphs', 'Charts'], ['/convert', 'DOGE to USD'], ['/labels', 'Address labels']]
        : site.id === 'hub'
          ? [['/merge-mining', 'Merge mining'], ['/calculator', 'Mining calculator'], ['/tracker', 'Payout tracker'], ['/solo', 'Solo blocks'], ['/solo/odds', 'Solo odds'], ['/reserves', 'Exchange reserves'], ['/pools', 'Pool watch'], ['/calendar', 'Coin calendar'], ['/auxpow-chain-ids', 'AuxPoW chain IDs'], ['/learn/scrypt-coins', 'Scrypt coins'], ['/wallet/', `${BRAND} Wallet`]]
          : site.id === 'litvm'
            ? [['/', 'Dashboard'], ['/blocks', 'Latest blocks']]
            : (meta.nav ?? []).filter(([href]) => href !== '/about' && href !== '/');
  const cols: [string, [string, string][]][] = [
    [site.id === 'hub' ? 'Explore' : site.chain, ownPages.map(([href, label]) => [href.startsWith('/wallet/') ? href : own(href), label] as [string, string])],
    ['Learn', [...topGuides(site.id, 4).map((g) => [own(`/learn/${g.slug}`), g.title] as [string, string]), [own('/learn'), 'All guides']]],
    [
      'Developers',
      [
        ...(site.id !== 'hub' && site.id !== 'litvm' ? ([[own('/api'), `${site.ticker} API`]] as [string, string][]) : []),
        ['/developers', 'API docs'],
        ['/pricing', 'API pricing'],
        ['/mcp', 'MCP server'],
        ['/widgets', 'Widgets'],
        ...(site.id === 'ltc' || site.id === 'doge' ? ([[own('/tools'), 'Transaction tools'], [own('/tx/push'), 'Broadcast a transaction']] as [string, string][]) : []),
        ['https://github.com/kjniedz/litecoin-explorer', 'Source code'],
      ],
    ],
    [
      site.name,
      [
        [own('/about'), 'About'],
        ['/about#faq', 'FAQ'],
        ...(site.id === 'ltc' || site.id === 'doge' ? ([[own('/labels/new'), 'Submit a label']] as [string, string][]) : []),
        ['/about#donate', 'Donate'],
        ['/advertise', 'Advertise'],
        ['https://github.com/kjniedz/litecoin-explorer/issues', 'Report a problem'],
      ],
    ],
  ];
  const network: [string, string][] = [...CHAIN_SITE_IDS.filter((id) => id !== site.id).map((id) => [`/${id}`, SITES[id].name] as [string, string]), ...(site.id === 'hub' ? [] : ([['/', BRAND]] as [string, string][]))];
  const d = meta.donate ?? {};
  return (
    <footer class="foot">
      <div class="wrap">
        <div class="foot-grid">
          <div class="foot-brand">
            <a class="brand" href="/">
              <Logo id={site.id} size={28} />
              <Wordmark id={site.id} />
            </a>
            <p class="muted small">{site.id === 'hub' ? 'Free rich lists, open address labels and block explorers for the Scrypt chains, with a public API and an MCP server for AI agents.' : `${site.tagline} Part of the ${BRAND} family of free explorers.`}</p>
            {d.ltc || d.doge ? (
              <div class="donate">
                <div class="foot-h">Support the site</div>
                {d.ltc ? <DonateRow coin="LTC" addr={d.ltc} /> : null}
                {d.doge ? <DonateRow coin="DOGE" addr={d.doge} /> : null}
              </div>
            ) : null}
          </div>
          {cols.map(([h, links]) => (
            <nav class="foot-col" aria-label={h}>
              <div class="foot-h">{h}</div>
              {links.map(([href, label]) =>
                // FAQ and Donate only exist on the hub About page, so they always go to the hub.
                HUB_ONLY.has(href) ? (
                  <a href={href} data-hub>
                    {label}
                  </a>
                ) : (
                  <a href={href} data-root>
                    {label}
                  </a>
                ),
              )}
            </nav>
          ))}
        </div>
        <nav class="foot-net small" aria-label="ScryptScan network">
          <span class="foot-h">Network</span>
          {network.map(([href, label]) => (
            <a href={href} data-root>
              {label}
            </a>
          ))}
        </nav>
        <nav class="foot-legal small" aria-label="Legal and status">
          {TRUST_LINKS.map(([href, label]) => (
            <a href={href} data-hub>
              {label}
            </a>
          ))}
        </nav>
        <div class="foot-bottom small muted">
          <span>
            © {year} {site.name}. An independent explorer, not affiliated with, endorsed by or connected to {site.owners}. Labels are community submitted; verify before relying on them.
          </span>
          {meta.hub ? null : <span>Data: {C.sources}</span>}
          {meta.hub && meta.sources ? <span>Data: {meta.sources}</span> : null}
        </div>
      </div>
    </footer>
  );
}

function DonateRow(props: { coin: string; addr: string }) {
  return (
    <div class="donate-row">
      <span class="chip">{props.coin}</span>
      <a class="mono small" href={`/${props.coin === 'LTC' ? 'ltc' : 'doge'}/address/${props.addr}`} data-root title={props.addr}>
        {props.addr.slice(0, 10)}…{props.addr.slice(-6)}
      </a>
      <button class="copy" type="button" data-copy={props.addr} aria-label={`Copy ${props.coin} donation address`}>
        ⧉
      </button>
    </div>
  );
}

function titleOf(meta: PageMeta) {
  const brand = meta.brand ?? BRAND;
  return meta.title === brand ? brand : `${meta.title} | ${brand}`;
}

export function Layout(props: { meta: PageMeta; children: Child }) {
  const { meta } = props;
  if (meta.hub) return <HubLayout meta={meta}>{props.children}</HubLayout>;
  const nav: [string, string][] = [
    ['/rich-list', 'Rich List'],
    ['/whales', 'Whales'],
    ['/blocks', 'Blocks'],
    ['/mempool', 'Mempool'],
    ['/labels', 'Labels'],
  ];
  const more: [string, string, boolean?][] = [
    ['/flows', 'Exchange flows'],
    ['/fees', 'Fees'],
    ['/halving', 'Halving'],
    ['/supply', 'Supply'],
    ['/convert', `${C.ticker} to USD`],
    ['/mining', 'Mining'],
    ['/graphs', 'Charts'],
    ...(C.id === 'ltc' ? ([['/mweb', 'MWEB']] as [string, string][]) : []),
    ['/tools', 'Tools'],
    ['/learn', 'Guides'],
    ['/api', `${C.ticker} API`],
    ['/pricing', 'API Pro', true],
    ['/about', 'About', true],
  ];
  const moreOn = more.some(([h, , r]) => !r && meta.path.startsWith(h));
  const desc = meta.description ?? `${C.name} rich list, address labels registry and block explorer.`;
  return (
    <html lang="en" data-coin={C.id}>
      <Head meta={meta} fullTitle={titleOf(meta)} desc={desc} coin={C.id} />
      <body>
        <header class="top">
          <div class="wrap top-in">
            <a class="brand" href="/" aria-label={`${meta.brand ?? BRAND} home`}>
              <Logo id={C.id as SiteId} />
              <Wordmark id={C.id as SiteId} />
            </a>
            <form class="search" action="/search" method="get" role="search">
              <input name="q" type="search" value={meta.q ?? ''} placeholder={`Search ${C.name}: address, tx, block or label`} aria-label="Search" autocomplete="off" spellcheck={false} />
            </form>
            <nav class="nav" aria-label="Main">
              {nav.map(([href, label]) => (
                <a href={href} class={meta.path.startsWith(href) ? 'on' : ''}>
                  {label}
                </a>
              ))}
              <details class="more">
                <summary class={moreOn ? 'on' : ''}>More</summary>
                <div class="more-menu">
                  {more.map(([href, label, rootLink]) =>
                    rootLink ? (
                      <a href={href} data-root>
                        {label}
                      </a>
                    ) : (
                      <a href={href} class={meta.path.startsWith(href) ? 'on' : ''}>
                        {label}
                      </a>
                    ),
                  )}
                </div>
              </details>
            </nav>
            <div class="top-tools">
              {meta.coins ? <ChainSwitch coins={meta.coins} /> : null}
              <ThemeButton />
            </div>
          </div>
        </header>
        <main class="wrap">{props.children}</main>
        <Footer meta={meta} />
      </body>
    </html>
  );
}

/** Root pages that span every chain: chain links instead of per-coin nav. */
function HubLayout(props: { meta: PageMeta; children: Child }) {
  const { meta } = props;
  const id = meta.siteId ?? 'hub';
  const site = SITES[id];
  const desc = meta.description ?? (id === 'hub' ? 'Explorers, rich lists, address labels and whale alerts for Litecoin, Dogecoin, Bellscoin, Pepecoin and Dingocoin, with a free API and an MCP server.' : site.tagline);
  if (id !== 'hub') return <SiteLayout meta={meta} desc={desc}>{props.children}</SiteLayout>;
  return (
    <html lang="en" data-coin="hub">
      <Head meta={meta} fullTitle={titleOf(meta)} desc={desc} coin="hub" />
      <body>
        <header class="top">
          <div class="wrap top-in">
            <a class="brand" href="/" data-root aria-label={`${meta.brand ?? BRAND} home`}>
              <Logo />
              <Wordmark />
            </a>
            <form class="search" action="/search" method="get" role="search">
              <input name="q" type="search" value={meta.q ?? ''} placeholder="Search all chains: address, tx, block" aria-label="Search all chains" autocomplete="off" spellcheck={false} />
            </form>
            <nav class="nav" aria-label="Main">
              {(meta.coins ?? []).filter((k) => k.id === 'ltc' || k.id === 'doge').map((k) => (
                <a href={k.url}>{k.name}</a>
              ))}
              <details class="more">
                <summary>Chains</summary>
                <div class="more-menu">
                  {(meta.coins ?? []).map((k) => (
                    <a href={k.url}>{SITES[k.id as SiteId]?.name ?? k.name}</a>
                  ))}
                  <a href="/reserves" data-root>
                    Exchange reserves
                  </a>
                </div>
              </details>
              <details class="more">
                <summary class={['/merge-mining', '/calculator', '/tracker', '/pools', '/auxpow-chain-ids', '/calendar', '/solo', '/solo/odds', '/digibyte-scrypt'].includes(meta.path) ? 'on' : ''}>Mining</summary>
                <div class="more-menu">
                  <a href="/merge-mining" data-root>Merge mining</a>
                  <a href="/calculator" data-root>Calculator</a>
                  <a href="/tracker" data-root>Payout tracker</a>
                  <a href="/solo" data-root>Solo blocks</a>
                  <a href="/solo/odds" data-root>Solo odds</a>
                  <a href="/digibyte-scrypt" data-root>DigiByte scrypt</a>
                  <a href="/pools" data-root>Pool watch</a>
                  <a href="/calendar" data-root>Coin calendar</a>
                  <a href="/auxpow-chain-ids" data-root>Chain IDs</a>
                </div>
              </details>
              <a href="/learn" class={meta.path.startsWith('/learn') ? 'on' : ''}>
                Learn
              </a>
              <a href="/wallet/" data-root>
                Wallet
              </a>
              <a href="/developers" data-root class={meta.path.startsWith('/developers') || meta.path.startsWith('/pricing') || meta.path.startsWith('/mcp') || meta.path.startsWith('/widgets') ? 'on' : ''}>
                Developers
              </a>
              <a href="/about" class={meta.path.startsWith('/about') ? 'on' : ''}>
                About
              </a>
            </nav>
            <div class="top-tools">
              <ThemeButton />
            </div>
          </div>
        </header>
        <main class="wrap">{props.children}</main>
        <Footer meta={meta} />
      </body>
    </html>
  );
}

/** A family site that is not one of the per-coin apps (Bellscoin, Pepecoin, Dingocoin, LitVM). */
function SiteLayout(props: { meta: PageMeta; desc: string; children: Child }) {
  const { meta } = props;
  const id = meta.siteId ?? 'hub';
  const site = SITES[id];
  const nav = meta.nav ?? [['/', 'Home'], ['/about', 'About']];
  return (
    <html lang="en" data-coin={id}>
      <Head meta={meta} fullTitle={titleOf(meta)} desc={props.desc} coin={id} />
      <body>
        <header class="top">
          <div class="wrap top-in">
            <a class="brand" href="/" aria-label={`${site.name} home`}>
              <Logo id={id} />
              <Wordmark id={id} />
            </a>
            {meta.hideSearch ? null : (
              <form class="search" action="/search" method="get" role="search">
                <input name="q" type="search" value={meta.q ?? ''} placeholder="Search address, tx or block" aria-label={`Search ${site.chain}`} autocomplete="off" spellcheck={false} />
              </form>
            )}
            <nav class="nav" aria-label="Main">
              {nav.map(([href, label]) => (
                <a href={href} class={(href === '/' ? meta.path === '/' : meta.path.startsWith(href)) ? 'on' : ''}>
                  {label}
                </a>
              ))}
            </nav>
            <div class="top-tools">
              {meta.coins ? <ChainSwitch coins={meta.coins} /> : null}
              <ThemeButton />
            </div>
          </div>
        </header>
        <main class="wrap">{props.children}</main>
        <Footer meta={meta} />
      </body>
    </html>
  );
}
