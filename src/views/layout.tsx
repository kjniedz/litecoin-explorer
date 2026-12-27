import type { Child } from 'hono/jsx';
import { C } from '../lib/coin';
import { raw } from 'hono/html';

export interface PageMeta {
  title: string;
  description?: string;
  path: string;
  site: string;
  siteUrl: string;
  q?: string;
  noindex?: boolean;
  sister?: { name: string; url: string } | null;
  coins?: { id: string; name: string; url: string; on: boolean }[] | null;
  hub?: boolean; // the all-chains pages at the site root (no active coin)
}

const ASSET_V = '16';

export function Layout(props: { meta: PageMeta; children: Child }) {
  const { meta } = props;
  const fullTitle = meta.title === meta.site ? meta.site : `${meta.title} | ${meta.site}`;
  if (meta.hub) return <HubLayout meta={meta}>{props.children}</HubLayout>;
  const nav = [
    ['/rich-list', 'Rich List'],
    ['/labels', 'Registry'],
    ['/blocks', 'Blocks'],
    ...(C.id === 'ltc' ? [['/mining', 'Mining'], ['/graphs', 'Graphs'], ['/mweb', 'MWEB']] : []),
    ['/mempool', 'Mempool'],
    ['/api', 'API'],
  ];
  return (
    <html lang="en" data-coin={C.id}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{fullTitle}</title>
        <meta name="description" content={meta.description ?? `${C.name} rich list, address labels registry and block explorer.`} />
        {meta.noindex ? <meta name="robots" content="noindex" /> : null}
        <link rel="canonical" href={meta.siteUrl + meta.path} />
        <meta property="og:title" content={fullTitle} />
        <meta property="og:description" content={meta.description ?? `${C.name} rich list, labels and explorer.`} />
        <meta property="og:type" content="website" />
        <meta name="theme-color" content="#0b1220" />
        <link rel="icon" href={C.id === 'doge' ? '/favicon-doge.svg' : '/favicon.svg'} type="image/svg+xml" />
        <link rel="stylesheet" href={`/style.css?v=${ASSET_V}`} />
        {raw(`<script>try{var t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>`)}
        <script src={`/app.js?v=${ASSET_V}`} defer></script>
      </head>
      <body>
        <header class="top">
          <div class="wrap top-in">
            <a class="brand" href="/">
              <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
                <circle cx="16" cy="16" r="15" fill="var(--accent)" />
                {C.id === 'doge' ? (
                  <path d="M10 8h6.2c5 0 8 3 8 8s-3 8-8 8H10v-6.6H8v-2.8h2zm3.6 3.1v4.3h4v2.8h-4v2.7h2.5c3 0 4.6-1.8 4.6-4.9s-1.6-4.9-4.6-4.9z" fill="#fff" />
                ) : (
                  <path d="M13.2 7h3.4l-1.9 7.3 2.6-1-.7 2.6-2.6 1-1.3 5h9l-.8 3.1H8.8l1.7-6.6-2.2.9.6-2.5 2.2-.9z" fill="#fff" />
                )}
              </svg>
              <span>{meta.site}</span>
            </a>
            <form class="search" action="/search" method="get" role="search">
              <input name="q" type="search" value={meta.q ?? ''} placeholder="Search address, tx, block or label" aria-label="Search" autocomplete="off" spellcheck={false} />
            </form>
            <nav class="nav">
              {nav.map(([href, label]) => (
                <a href={href} class={meta.path.startsWith(href) ? 'on' : ''}>
                  {label}
                </a>
              ))}
              {meta.coins ? (
                <span class="coin-switch" aria-label="Switch chain">
                  <a href="/" data-root title="All chains">
                    All
                  </a>
                  {meta.coins.map((k) => (
                    <a href={k.url} class={k.on ? 'on' : ''} data-coin-link={k.id} title={`${k.name} explorer`}>
                      {k.id.toUpperCase()}
                    </a>
                  ))}
                </span>
              ) : meta.sister ? (
                <a href={meta.sister.url} class="sister" title={`${meta.sister.name} rich list and explorer`}>
                  {meta.sister.name} ↗
                </a>
              ) : null}
              <button class="theme" type="button" data-theme-toggle aria-label="Toggle theme">
                ◐
              </button>
            </nav>
          </div>
        </header>
        <main class="wrap">{props.children}</main>
        <footer class="foot">
          <div class="wrap foot-in">
            <div>
              <strong>{meta.site}</strong>: the {C.name} rich list and open address registry. Labels are community submitted; verify before relying on them.
            </div>
            <div class="foot-links">
              <a href="/labels/new">Add a label</a>
              <a href="/api">API</a>
              {C.id === 'ltc' ? <a href="/tx/push">Broadcast tx</a> : null}
              <a href="/mcp" data-root>
                MCP server
              </a>
              <a href="https://github.com/kjniedz/litecoin-explorer">Source</a>
              <span class="muted">Data: {C.sources}</span>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}

/** Root pages that span every chain: chain links instead of per-coin nav. */
function HubLayout(props: { meta: PageMeta; children: Child }) {
  const { meta } = props;
  const fullTitle = meta.title === meta.site ? meta.site : `${meta.title} | ${meta.site}`;
  const desc = meta.description ?? 'Rich lists, open address labels and block explorers for the Scrypt chains.';
  return (
    <html lang="en" data-coin="hub">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{fullTitle}</title>
        <meta name="description" content={desc} />
        {meta.noindex ? <meta name="robots" content="noindex" /> : null}
        <link rel="canonical" href={meta.siteUrl + meta.path} />
        <meta property="og:title" content={fullTitle} />
        <meta property="og:description" content={desc} />
        <meta property="og:type" content="website" />
        <meta name="theme-color" content="#0b1220" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href={`/style.css?v=${ASSET_V}`} />
        {raw(`<script>try{var t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>`)}
        <script src={`/app.js?v=${ASSET_V}`} defer></script>
      </head>
      <body>
        <header class="top">
          <div class="wrap top-in">
            <a class="brand" href="/">
              <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
                <circle cx="16" cy="16" r="15" fill="var(--accent)" />
                <path d="M21 10.5c-1.2-1-2.9-1.5-4.8-1.5-3.2 0-5.4 1.6-5.4 4 0 2.3 1.8 3.2 4.6 3.8 2 .4 2.7.8 2.7 1.6 0 .9-.9 1.5-2.4 1.5-1.7 0-3.1-.6-4.2-1.6L10 21c1.4 1.3 3.5 2 5.8 2 3.4 0 5.7-1.6 5.7-4.2 0-2.3-1.6-3.3-4.7-3.9-1.9-.4-2.6-.8-2.6-1.5s.8-1.3 2.1-1.3c1.3 0 2.6.5 3.5 1.3z" fill="#fff" />
              </svg>
              <span>{meta.site}</span>
            </a>
            <form class="search" action="/search" method="get" role="search">
              <input name="q" type="search" value={meta.q ?? ''} placeholder="Search any chain: address, tx, block or label" aria-label="Search all chains" autocomplete="off" spellcheck={false} />
            </form>
            <nav class="nav">
              {(meta.coins ?? []).map((k) => (
                <a href={k.url}>{k.name}</a>
              ))}
              <button class="theme" type="button" data-theme-toggle aria-label="Toggle theme">
                ◐
              </button>
            </nav>
          </div>
        </header>
        <main class="wrap">{props.children}</main>
        <footer class="foot">
          <div class="wrap foot-in">
            <div>
              <strong>{meta.site}</strong>: rich lists, open address registries and explorers for the Scrypt chains. Labels are community submitted; verify before relying on them.
            </div>
            <div class="foot-links">
              {(meta.coins ?? []).map((k) => (
                <a href={k.url + '/api'}>{k.name} API</a>
              ))}
              <a href="/mcp">MCP server</a>
              <a href="https://github.com/kjniedz/litecoin-explorer">Source</a>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
