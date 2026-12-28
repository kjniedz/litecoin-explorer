// Root pages that span every chain. Rendered outside any coin context, so nothing here reads
// the active coin (C); every value carries its coin explicitly.
import type { Coin } from '../lib/coin';
import type { NetStats, RichRow } from '../lib/types';
import { compactLtc, num, pct, usd } from '../lib/format';
import { Card, SearchHero } from './ui';
import { Logo } from './layout';
import { SITES, type SiteId } from '../lib/sites';
import type { AltSummary } from '../lib/hubtiles';
import { STRIP_SECONDS, type Strip } from '../lib/strip';

export interface HubCoin {
  coin: Coin;
  base: string; // /ltc
  stats: NetStats | null;
  top: RichRow[];
  topNames: Map<string, string>;
  dist: { top10: number; top100: number; n: number } | null;
  mweb?: number | null;
}

function compactNum(n: number) {
  return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : String(n);
}

function short(a: string) {
  return a.length > 22 ? `${a.slice(0, 10)}…${a.slice(-8)}` : a;
}

export interface HubAlt {
  id: SiteId;
  s: AltSummary | null;
  stale: boolean;
}

/** The site's viewfinder mark (the family logo system, never a project's own logo). */
function ChainMark(props: { id: SiteId }) {
  return (
    <span class="ct-logo">
      <Logo id={props.id} size={38} />
    </span>
  );
}

function price(v: number): string {
  if (v >= 1) return usd(v);
  if (v >= 0.01) return '$' + v.toFixed(4);
  return '$' + v.toPrecision(3);
}

function ChainTile(props: { id: SiteId; price: number | null; height: number | null; extra?: string; status: 'live' | 'stale' | 'down' | 'soon' }) {
  const site = SITES[props.id];
  const statusText = { live: 'Live', stale: 'Cached', down: 'Unavailable', soon: 'Soon' }[props.status];
  return (
    <a class="chain-tile" href={`/${props.id}`} style={`--c:${site.accent}`}>
      <div class="ct-h">
        <ChainMark id={props.id} />
        <div class="ct-name">
          {site.chain}
          <span>{site.name}</span>
        </div>
      </div>
      <div class="ct-row">
        {props.status === 'soon' ? <span class="ct-price">Testnet</span> : props.price ? <span class="ct-price">{price(props.price)}</span> : <span class="ct-price none">No price feed</span>}
        <span class={`ct-status is-${props.status}`}>{statusText}</span>
      </div>
      <div class="ct-meta">
        <span>{props.height ? `Block ${num(props.height)}` : props.status === 'soon' ? 'Mainnet pending' : 'Height unknown'}</span>
        {props.extra ? <span>{props.extra}</span> : null}
      </div>
      <span class="ct-go">Open {site.name} →</span>
    </a>
  );
}

export function HubPage(props: { coins: HubCoin[]; site: string; alts?: HubAlt[]; strip?: Strip | null }) {
  const ltc = props.coins.find((h) => h.coin.id === 'ltc');
  const doge = props.coins.find((h) => h.coin.id === 'doge');
  const examples: [string, string][] = [];
  if (ltc?.stats?.height) examples.push([`Litecoin block ${num(ltc.stats.height)}`, `/search?q=${ltc.stats.height}`]);
  if (ltc?.top[0]) examples.push([`${ltc.top[0].address.slice(0, 8)}...`, `/search?q=${ltc.top[0].address}`]);
  examples.push(['Binance', '/search?q=Binance']);
  const alt = (id: SiteId) => (props.alts ?? []).find((a) => a.id === id);
  const rows: LedgerRow[] = [
    ...props.coins.map((h) => ({ id: h.coin.id as SiteId, price: h.stats?.price_usd || null, height: h.stats?.height || null, note: h.stats?.tx_24h ? `${compactNum(h.stats.tx_24h)} transactions a day` : '', role: h.coin.id === 'ltc' ? 'Parent chain' : 'Merge-mined' })),
    ...(['bells', 'pep', 'dingo'] as SiteId[]).map((id) => {
      const a = alt(id);
      return { id, price: a?.s?.priceUsd ?? null, height: a?.s?.height ?? null, note: a?.s?.mempool ? `${num(a.s.mempool)} waiting in the mempool` : '', role: 'Merge-mined' };
    }),
    { id: 'litvm' as SiteId, price: null, height: null, note: 'Testnet; mainnet date not announced', role: 'Layer 2 on Litecoin' },
  ];
  return (
    <div class="h2">
      <section class="h2-hero">
        <h1 class="h2-title">Litecoin and the chains it secures</h1>
        <p class="h2-lead">Explorers, rich lists with owners and mining data for Litecoin, Dogecoin and the Scrypt chains merge-mined with them. Paste an address, transaction or block and it finds the right chain.</p>
        <form class="h2-search" action="/search" method="get" role="search">
          <input name="q" type="search" placeholder="Address, transaction, block or label" aria-label="Search every chain" autocomplete="off" spellcheck={false} />
          <button type="submit">Search</button>
        </form>
        <p class="h2-try">
          Try{' '}
          {examples.map(([t, href], i) => (
            <>
              {i ? ', ' : ''}
              <a href={href}>{t}</a>
            </>
          ))}
        </p>
      </section>
      {props.strip ? <BlockStrip strip={props.strip} /> : null}
      <section class="h2-sec">
        <h2 class="h2-h">The chains</h2>
        <Ledger rows={rows} />
      </section>
      <section class="h2-sec h2-holders">
        {[ltc, doge].map((h) => (h ? <Holders h={h} /> : null))}
      </section>
      <section class="h2-sec h2-dirs">
        <div>
          <h2 class="h2-h">For miners</h2>
          <ul>
            <li><a href="/merge-mining">Merge mining</a> what every chain pays per GH/s today</li>
            <li><a href="/solo">Solo blocks</a> every block found by a solo miner</li>
            <li><a href="/solo/odds">Solo odds</a> how long your miner takes to find one</li>
            <li><a href="/pools">Pool watch</a> who really mines each chain</li>
            <li><a href="/calculator">Calculator</a> and <a href="/tracker">payout tracker</a></li>
          </ul>
        </div>
        <div>
          <h2 class="h2-h">For holders</h2>
          <ul>
            <li><a href="/ltc/rich-list">Litecoin</a> and <a href="/doge/rich-list">Dogecoin</a> rich lists, 10,000 deep</li>
            <li><a href="/reserves">Exchange reserves</a> what each exchange holds on chain</li>
            <li><a href="/ltc/whales">Whale alerts</a> and <a href="/ltc/flows">exchange flows</a></li>
            <li><a href="/ltc/labels">Label registry</a> open, sourced, free to reuse</li>
          </ul>
        </div>
        <div>
          <h2 class="h2-h">For builders</h2>
          <ul>
            <li><a href="/developers">API</a> every number as JSON, free</li>
            <li><a href="/mcp">MCP server</a> for AI assistants</li>
            <li><a href="/widgets">Widgets</a> for your own site</li>
            <li><a href="/learn">Guides</a> how the chains work</li>
          </ul>
        </div>
      </section>
    </div>
  );
}

const LANE_COLOR: Record<string, string> = { ltc: 'var(--c-ltc)', doge: 'var(--c-doge)', bells: 'var(--c-bells)', pep: 'var(--c-pep)' };

/** Every block on four chains in the last 30 minutes, on one time axis. */
function BlockStrip(props: { strip: Strip }) {
  const { to, lanes } = props.strip;
  const from = to - STRIP_SECONDS;
  const W = 1000;
  const x = (t: number) => Math.max(0, Math.min(W, ((t - from) / STRIP_SECONDS) * W));
  const site = (id: string) => (id === 'ltc' ? '/ltc' : `/${id}`);
  return (
    <section class="strip" aria-labelledby="strip-h">
      <div class="strip-head">
        <h2 id="strip-h" class="h2-h">The last 30 minutes</h2>
        <p>Each mark is a block. Litecoin miners find one about every two and a half minutes, and through merge mining the same work finds the blocks below it.</p>
      </div>
      <div class="strip-lanes">
        {lanes.map((l) => {
          const inWin = l.blocks.filter((b) => b.t >= from);
          const parent = l.id === 'ltc';
          return (
            <div class={`lane${parent ? ' lane-p' : ''}`} style={`--lc:${LANE_COLOR[l.id]}`}>
              <div class="lane-l">
                <a href={site(l.id)}>{l.name}</a>
                <span>{l.height ? `#${num(l.height)}` : 'no data'}</span>
              </div>
              <svg class="lane-s" viewBox={`0 0 ${W} 40`} preserveAspectRatio="none" role="img" aria-label={`${l.name}: ${inWin.length} blocks in the last 30 minutes`}>
                <line x1="0" y1="39.5" x2={W} y2="39.5" class="lane-base" />
                {inWin.map((b) => (
                  <a href={`${site(l.id)}/block/${b.h}`}>
                    <title>{`${l.name} block ${num(b.h)}${b.pool ? `, ${b.pool}` : ''}, ${Math.max(0, Math.round((to - b.t) / 60))} min ago`}</title>
                    <rect x={x(b.t) - (parent ? 5 : 1.5)} y={parent ? 2 : 14} width={parent ? 10 : 3} height={parent ? 38 : 26} rx={parent ? 1.5 : 0.5} />
                  </a>
                ))}
              </svg>
              <div class="lane-n">{inWin.length}</div>
            </div>
          );
        })}
        <div class="lane lane-axis" aria-hidden="true">
          <div class="lane-l" />
          <div class="axis">
            <span>-30 min</span>
            <span>20</span>
            <span>10</span>
            <span>now</span>
          </div>
          <div class="lane-n">blocks</div>
        </div>
      </div>
      <p class="strip-foot">
        Litecoin marks name their pool on hover. <a href="/merge-mining">How merge mining works</a>
      </p>
    </section>
  );
}

interface LedgerRow {
  id: SiteId;
  price: number | null;
  height: number | null;
  note: string;
  role: string;
}

function Ledger(props: { rows: LedgerRow[] }) {
  return (
    <div class="ledger">
      {props.rows.map((r) => {
        const s = SITES[r.id];
        return (
          <a class="led-row" href={`/${r.id}`} style={`--lc:${s.accent}`}>
            <span class="led-name">
              <Logo id={r.id} size={26} />
              <span>
                <strong>{s.chain}</strong>
                <span class="led-role">{r.role}</span>
              </span>
            </span>
            <span class="led-price">{r.price ? price(r.price) : r.id === 'litvm' ? '' : 'no price'}</span>
            <span class="led-h">{r.height ? `Block ${num(r.height)}` : ''}</span>
            <span class="led-note">{r.note}</span>
            <span class="led-go">{s.name}</span>
          </a>
        );
      })}
    </div>
  );
}

function Holders(props: { h: HubCoin }) {
  const { h } = props;
  const supply = h.stats?.supply || 0;
  return (
    <div>
      <h2 class="h2-h">
        Largest {h.coin.name} holders{' '}
        {h.dist && supply ? <span class="muted">top 100 hold {pct((h.dist.top100 / supply) * 100, 1)}</span> : null}
      </h2>
      <ol class="holders">
        {h.top.map((r) => (
          <li>
            <a class={h.topNames.has(r.address) ? '' : 'mono'} href={`${h.base}/address/${r.address}`}>
              {h.topNames.get(r.address) ?? short(r.address)}
            </a>
            <span class="num">{`${compactLtc(r.balance)} ${h.coin.ticker}`}</span>
          </li>
        ))}
      </ol>
      <a href={`${h.base}/rich-list`}>Full {h.coin.name} rich list</a>
    </div>
  );
}

function HubCard(props: { h: HubCoin }) {
  const { h } = props;
  const s = h.stats;
  const supply = s?.supply || 0;
  const links: [string, string][] = [
    ['/rich-list', 'Rich list'],
    ['/labels', 'Labels'],
    ['/blocks', 'Blocks'],
    ['/mempool', 'Mempool'],
    ...(h.coin.id === 'ltc' ? ([['/mining', 'Mining'], ['/graphs', 'Charts'], ['/mweb', 'MWEB']] as [string, string][]) : []),
    ['/api', 'API'],
  ];
  return (
    <Card
      cls="hub-card"
      title={
        <a href={h.base} class="hub-title">
          {h.coin.name} <span class="muted">{h.coin.ticker}</span>
        </a>
      }
      right={<a href={h.base}>Open →</a>}
    >
      <div class="mini-stats">
        <div>
          <span class="muted small">Price</span>
          <strong>{s?.price_usd ? usd(s.price_usd) : 'unknown'}</strong>
        </div>
        <div>
          <span class="muted small">Height</span>
          <strong>{s?.height ? <a href={`${h.base}/block/${s.height}`}>{num(s.height)}</a> : 'unknown'}</strong>
        </div>
        <div>
          <span class="muted small">Circulating</span>
          <strong>{supply ? `${compactLtc(supply)} ${h.coin.ticker}` : 'unknown'}</strong>
        </div>
        <div>
          <span class="muted small">Txs 24h</span>
          <strong>{s?.tx_24h ? (s.tx_estimated ? '~' : '') + num(s.tx_24h) : 'unknown'}</strong>
        </div>
        {h.dist && supply ? (
          <div>
            <span class="muted small">Top 100 hold</span>
            <strong>{pct((h.dist.top100 / supply) * 100, 1)}</strong>
          </div>
        ) : null}
        {h.mweb ? (
          <div>
            <span class="muted small">In MWEB</span>
            <strong>{`${compactLtc(h.mweb)} ${h.coin.ticker}`}</strong>
          </div>
        ) : null}
      </div>
      {h.top.length ? (
        <table class="tbl compact">
          <tbody>
            {h.top.map((r) => (
              <tr>
                <td class="num muted">{r.rank}</td>
                <td>
                  <a class={h.topNames.has(r.address) ? '' : 'mono'} href={`${h.base}/address/${r.address}`}>
                    {h.topNames.get(r.address) ?? short(r.address)}
                  </a>
                </td>
                <td class="num">{`${compactLtc(r.balance)} ${h.coin.ticker}`}</td>
                <td class="num muted small">{supply ? pct((r.balance / supply) * 100, 2) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <div class="hub-links">
        {links.map(([p, t]) => (
          <a href={h.base + p}>{t}</a>
        ))}
      </div>
    </Card>
  );
}

export interface HubHit {
  coin: Pick<Coin, 'name' | 'ticker'> & { id: string };
  base: string;
  kind: 'tx' | 'block' | 'labels';
  href: string;
  text: string;
}

/** Shown when a query matches more than one chain (or none). */
export function HubSearchPage(props: { q: string; hits: HubHit[]; coins: { coin: Coin; base: string }[] }) {
  const { q, hits } = props;
  return (
    <>
      <h1>Search: {q}</h1>
      {hits.length ? (
        <Card title={hits.length > 1 ? 'Found on more than one chain' : 'Result'}>
          <ul class="hub-hits">
            {hits.map((h) => (
              <li>
                <span class="chip">{h.coin.ticker}</span> <a href={h.href}>{h.text}</a>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Card title="Nothing found">
          <p>No chain recognised that as an address, transaction or block, and no label matched. Try a chain directly:</p>
          <ul class="hub-hits">
            {props.coins.map((c) => (
              <li>
                <a href={`${c.base}/search?q=${encodeURIComponent(q)}`}>Search {c.coin.name}</a>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}


/** Browser view of /mcp: how to connect, and the live tool list. */
export function McpPage(props: { url: string; tools: { name: string; title?: string; description?: string; inputSchema: { properties?: Record<string, Record<string, unknown>>; required?: string[] } }[] }) {
  const cfg = JSON.stringify({ mcpServers: { 'scryptscan': { type: 'http', url: props.url } } }, null, 2);
  return (
    <>
      <section class="hero">
        <h1>MCP server</h1>
        <p class="lead">
          Give an AI assistant read access to every chain on this site: rich lists, owner labels, addresses, transactions, blocks, mining, fees and MWEB. Free, no key, read-only. Remote MCP over Streamable HTTP.
        </p>
      </section>
      <Card title="Connect">
        <p>
          Server URL: <code>{props.url}</code>
        </p>
        <p class="muted small">Claude: Settings, Connectors, Add custom connector, paste the URL. Claude Code:</p>
        <pre class="code">{`claude mcp add --transport http scryptscan ${props.url}`}</pre>
        <p class="muted small">Other clients (JSON config):</p>
        <pre class="code">{cfg}</pre>
      </Card>
      <Card title={`Tools (${props.tools.length})`}>
        <table class="tbl">
          <tbody>
            {props.tools.map((t) => (
              <tr>
                <td>
                  <code>{t.name}</code>
                </td>
                <td>
                  <strong>{t.title ?? t.name}</strong>
                  <div class="small">{t.description}</div>
                  {t.inputSchema.properties && Object.keys(t.inputSchema.properties).length ? (
                    <div class="small muted">
                      Arguments:{' '}
                      {Object.keys(t.inputSchema.properties)
                        .map((k) => (t.inputSchema.required?.includes(k) ? k : `${k} (optional)`))
                        .join(', ')}
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
