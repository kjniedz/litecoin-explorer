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
}

const ASSET_V = '13';

export function Layout(props: { meta: PageMeta; children: Child }) {
  const { meta } = props;
  const fullTitle = meta.title === meta.site ? meta.site : `${meta.title} | ${meta.site}`;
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
              {meta.sister ? (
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
              <a href="https://github.com/kjniedz/litecoin-explorer">Source</a>
              <span class="muted">Data: {C.sources}</span>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
