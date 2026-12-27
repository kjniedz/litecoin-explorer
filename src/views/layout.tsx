import type { Child } from 'hono/jsx';
import { C } from '../lib/coin';
import { raw } from 'hono/html';
import { absUrl, CHAIN_SITE_IDS, SITES, type SiteId } from '../lib/sites';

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

const ASSET_V = '20';
const BRAND = 'ScryptScan';

export function Logo(props: { size?: number }) {
  const s = props.size ?? 30;
  return (
    <svg width={s} height={s} viewBox="0 0 64 64" aria-hidden="true" class="logo">
      <rect width="64" height="64" rx="15" fill="#0d1b34" />
      <path d="M41.5 41.5 51 51" stroke="#e2b93b" stroke-width="7.5" stroke-linecap="round" />
      <circle cx="28" cy="28" r="15.5" fill="#13274a" stroke="#8fb0ea" stroke-width="5.5" />
      <path d="M25.5 25.5 30.5 30.5" stroke="#7f9cc9" stroke-width="2.2" stroke-linecap="round" />
      <rect x="18.5" y="18.5" width="9" height="9" rx="2" fill="#c7d6f2" />
      <rect x="28.5" y="28.5" width="9" height="9" rx="2" fill="#e2b93b" />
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
  const url = meta.siteUrl + meta.path;
  const chainSite = props.coin !== 'hub' && props.coin in SITES;
  const image = root + (meta.image ?? (chainSite ? `/og-${props.coin}.png` : '/og.png'));
  const favicon = chainSite && props.coin !== 'ltc' ? `/favicon-${props.coin}.svg` : '/favicon.svg';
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
      {meta.noindex ? <meta name="robots" content="noindex" /> : null}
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
      <link rel="icon" href={favicon} type="image/svg+xml" />
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      <link rel="manifest" href="/site.webmanifest" />
      <link rel="search" type="application/opensearchdescription+xml" title={brand} href="/opensearch.xml" />
      <link rel="stylesheet" href={`/style.css?v=${ASSET_V}`} />
      {raw(`<script>try{var t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>`)}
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

/** Every link in the footer is absolute from the site root (data-root keeps the per-coin prefixer away). */
function Footer(props: { meta: PageMeta }) {
  const { meta } = props;
  const site = SITES[meta.siteId ?? (meta.hub ? 'hub' : (C.id as SiteId))];
  const year = new Date().getUTCFullYear();
  const cols: [string, [string, string][]][] = [
    [
      'Litecoin',
      [
        ['/ltc/rich-list', 'Rich list'],
        ['/ltc/whales', 'Whale alert'],
        ['/ltc/flows', 'Exchange flows'],
        ['/ltc/blocks', 'Blocks'],
        ['/ltc/mempool', 'Mempool and fees'],
        ['/ltc/mining', 'Mining'],
        ['/ltc/graphs', 'Charts'],
        ['/ltc/mweb', 'MWEB'],
        ['/ltc/labels', 'Address labels'],
      ],
    ],
    [
      'Dogecoin',
      [
        ['/doge/rich-list', 'Rich list'],
        ['/doge/whales', 'Whale alert'],
        ['/doge/blocks', 'Blocks'],
        ['/doge/mempool', 'Mempool'],
        ['/doge/labels', 'Address labels'],
      ],
    ],
    [
      'Developers',
      [
        ['/developers', 'API docs'],
        ['/pricing', 'API Pro'],
        ['/mcp', 'MCP server'],
        ['/ltc/tx/push', 'Broadcast a Litecoin tx'],
        ['https://github.com/kjniedz/litecoin-explorer', 'Source code'],
      ],
    ],
    ['Network', [...CHAIN_SITE_IDS.map((id) => [`/${id}`, SITES[id].name] as [string, string]), ['/', BRAND], ['/wallet/', `${BRAND} Wallet`]]],
    [
      site.name,
      [
        ['/about', 'About'],
        ['/about#faq', 'FAQ'],
        ['/ltc/labels/new', 'Submit a label'],
        ['/about#donate', 'Donate'],
        ['https://github.com/kjniedz/litecoin-explorer/issues', 'Report a problem'],
      ],
    ],
  ];
  const d = meta.donate ?? {};
  return (
    <footer class="foot">
      <div class="wrap">
        <div class="foot-grid">
          <div class="foot-brand">
            <a class="brand" href="/">
              <Logo size={28} />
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
              {links.map(([href, label]) => (
                <a href={href} data-root>
                  {label}
                </a>
              ))}
            </nav>
          ))}
        </div>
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
    ...(C.id === 'ltc'
      ? ([
          ['/mining', 'Mining'],
          ['/graphs', 'Charts'],
          ['/mweb', 'MWEB'],
          ['/tx/push', 'Broadcast tx'],
        ] as [string, string][])
      : []),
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
              <Logo />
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
            <a class="brand" href="/" aria-label={`${meta.brand ?? BRAND} home`}>
              <Logo />
              <Wordmark />
            </a>
            <form class="search" action="/search" method="get" role="search">
              <input name="q" type="search" value={meta.q ?? ''} placeholder="Search any chain: address, tx, block or label" aria-label="Search all chains" autocomplete="off" spellcheck={false} />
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
                </div>
              </details>
              <details class="more">
                <summary class={meta.path === '/merge-mining' || meta.path === '/calculator' || meta.path === '/tracker' ? 'on' : ''}>Mining</summary>
                <div class="more-menu">
                  <a href="/merge-mining">Merge mining</a>
                  <a href="/calculator">Calculator</a>
                  <a href="/tracker">Payout tracker</a>
                </div>
              </details>
              <a href="/wallet/" data-root>
                Wallet
              </a>
              <a href="/developers" class={meta.path.startsWith('/developers') || meta.path.startsWith('/pricing') || meta.path.startsWith('/mcp') ? 'on' : ''}>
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
              <Logo />
              <Wordmark id={id} />
            </a>
            {meta.hideSearch ? null : (
              <form class="search" action="/search" method="get" role="search">
                <input name="q" type="search" value={meta.q ?? ''} placeholder={`Search ${site.chain}: address, tx or block`} aria-label="Search" autocomplete="off" spellcheck={false} />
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
