// Root pages that span every chain. Rendered outside any coin context, so nothing here reads
// the active coin (C); every value carries its coin explicitly.
import type { Coin } from '../lib/coin';
import type { NetStats, RichRow } from '../lib/types';
import { compactLtc, num, pct, usd } from '../lib/format';
import { Card, SearchHero } from './ui';
import { SITES, type SiteId } from '../lib/sites';
import type { AltSummary } from '../lib/hubtiles';
import { MiningPromo } from './mining-hub';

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

/** Ticker initials in the chain accent: a neutral mark, deliberately not any project's logo. */
function ChainMark(props: { id: SiteId }) {
  const t = SITES[props.id].ticker || SITES[props.id].word;
  return <span class="ct-mark">{t.length > 5 ? t.slice(0, 4) : t}</span>;
}

/** USD price with enough digits for sub-cent coins. */
function price(v: number): string {
  if (v >= 1) return usd(v);
  if (v >= 0.01) return '$' + v.toFixed(4);
  return '$' + v.toPrecision(3);
}

function ChainTile(props: { id: SiteId; price: number | null; height: number | null; extra?: string; status: 'live' | 'stale' | 'down' | 'soon' }) {
  const site = SITES[props.id];
  const statusText = { live: 'Live', stale: 'Cached', down: 'Unavailable', soon: 'Coming soon' }[props.status];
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

export function HubPage(props: { coins: HubCoin[]; site: string; alts?: HubAlt[] }) {
  const ltc = props.coins.find((h) => h.coin.id === 'ltc');
  const examples: [string, string][] = [];
  if (ltc?.stats?.height) examples.push([`Litecoin block ${num(ltc.stats.height)}`, `/search?q=${ltc.stats.height}`]);
  if (ltc?.top[0]) examples.push([`${ltc.top[0].address.slice(0, 8)}…`, `/search?q=${ltc.top[0].address}`]);
  examples.push(['Binance', '/search?q=Binance']);
  return (
    <>
      <SearchHero
        title="Explorers for the Scrypt chains"
        lead={<>{props.site} ranks the biggest addresses on Litecoin and the merge-mined Scrypt chains, labels who owns them and tracks every block. Paste an address, transaction id or block and it finds the right chain.</>}
        placeholder="Search any chain: address, transaction, block or label"
        hint="Litecoin, Dogecoin, Bellscoin, Pepecoin and Dingocoin"
        examples={examples}
      />
      <div class="chain-tiles">
        {props.coins.map((h) => (
          <ChainTile
            id={h.coin.id as SiteId}
            price={h.stats?.price_usd || null}
            height={h.stats?.height || null}
            extra={h.stats?.tx_24h ? `${compactNum(h.stats.tx_24h)} txs/day` : undefined}
            status={h.stats ? 'live' : 'down'}
          />
        ))}
        {(props.alts ?? []).map((a) => (
          <ChainTile id={a.id} price={a.s?.priceUsd ?? null} height={a.s?.height ?? null} extra={a.s?.mempool ? `${num(a.s.mempool)} in mempool` : undefined} status={a.s ? (a.stale ? 'stale' : 'live') : 'down'} />
        ))}
        <ChainTile id="litvm" price={null} height={null} status="soon" />
      </div>
      <div class="hub-grid">
        {props.coins.map((h) => (
          <HubCard h={h} />
        ))}
      </div>
      <MiningPromo />
      <section class="features">
        <div>
          <h2>Rich lists with owners</h2>
          <p class="muted">The top 10,000 addresses on each chain, labelled with exchanges, funds and whales, with daily, weekly and monthly balance changes.</p>
          <a href="/ltc/rich-list">Litecoin rich list</a> · <a href="/doge/rich-list">Dogecoin rich list</a>
        </div>
        <div>
          <h2>An open label registry</h2>
          <p class="muted">Labels from proof of reserves, public lists and the community, each with its source. Vote, correct or add your own. Free to reuse under CC0.</p>
          <a href="/ltc/labels">Browse labels</a>
        </div>
        <div>
          <h2>Live blocks and fees</h2>
          <p class="muted">Blocks as they are mined, mempool, fee estimates, and for Litecoin the MWEB supply, mining pools and network charts.</p>
          <a href="/ltc/blocks">Litecoin blocks</a> · <a href="/doge/blocks">Dogecoin blocks</a>
        </div>
        <div>
          <h2>API and MCP server</h2>
          <p class="muted">Every number as JSON, free. Plug AI assistants straight into the chains with the MCP server. API Pro for heavy use, paid in LTC or DOGE.</p>
          <a href="/developers">Developers</a> · <a href="/mcp">MCP server</a>
        </div>
      </section>
    </>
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
