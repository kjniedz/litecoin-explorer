// litvmscan.com home until LitVM mainnet: what LitVM is, live testnet numbers from the public
// testnet Blockscout, and the launch email list (POST /notify is handled in soon.tsx).
import { FamilyGrid, notifyNote, NotifyResult, registerChain, renderSite } from './soon';
import { origin, type Site } from '../lib/sites';
import { Card, HeroBand, SignupForm, StatTile } from './ui';
import { tfetch } from '../lib/health';
import { organizationLd, websiteLd } from '../lib/seo';
import { litvmNet, type LitvmNet } from '../lib/litvm';
import { litvmExplorer } from './litvm-explorer';

interface TestnetStats {
  total_blocks?: string;
  total_transactions?: string;
  total_addresses?: string;
  transactions_today?: string;
  average_block_time?: number;
  gas_prices?: { average?: number };
}
interface TestnetBlock {
  height: number;
  hash: string;
  timestamp: string;
  transactions_count?: number;
  transaction_count?: number;
}

async function cachedJson<T>(url: string, ttl: number, ctx: ExecutionContext): Promise<T | null> {
  const cache = caches.default;
  const key = new Request(url);
  const hit = await cache.match(key);
  if (hit) return hit.json<T>().catch(() => null);
  try {
    const r = await tfetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    const body = await r.text();
    ctx.waitUntil(cache.put(key, new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` } })));
    return JSON.parse(body) as T;
  } catch {
    return null;
  }
}

const n = (v: string | number | undefined) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '-' : Number(v).toLocaleString('en-US'));

const COVER: [string, string][] = [
  ['Blocks and transactions', 'Every block, transaction, address, token transfer and NFT from the first mainnet block.'],
  ['zkLTC bridge flows', 'Deposits and withdrawals between Litecoin and LitVM, matched to the Litecoin side on LitecoinScan.'],
  ['Contracts and tokens', 'Verified source, token holders and the same community address labels as the rest of the family.'],
  ['Free API and MCP', 'The same free JSON API and MCP server for AI agents that the other explorers already run.'],
];

function LitvmHome(props: { site: Site; net: LitvmNet; stats: TestnetStats | null; blocks: TestnetBlock[]; done?: string; error?: string }) {
  const { site, stats, blocks, net } = props;
  const TESTNET = net.explorer;
  const bt = stats?.average_block_time ? stats.average_block_time / 1000 : null;
  return (
    <>
      <HeroBand
        kicker={<span class="chip soon-chip">Mainnet coming soon</span>}
        title="LitVM explorer"
        lead="LitVM is the smart contract layer 2 for Litecoin: EVM contracts with zkLTC, bridged LTC, as gas. Its mainnet is not live yet. LitVMScan already reads the testnet block by block and will index mainnet from day one."
      >
        <SignupForm button="Notify me" note={<>One email when LitVM mainnet and {site.name} go live. No spam, no sharing.</>} />
        <NotifyResult done={props.done} error={props.error} />
      </HeroBand>

      <div class="sec-row">
        <h2 class="sec-h">Testnet right now</h2>
        <a class="small" href="/blocks">
          All testnet blocks →
        </a>
      </div>
      {stats ? (
        <div class="tiles">
          <StatTile label="Testnet height" value={n(blocks[0]?.height || stats.total_blocks)} sub={bt ? `about ${bt < 10 ? bt.toFixed(1) : Math.round(bt)} s per block` : undefined} />
          <StatTile label="Transactions" value={n(stats.total_transactions)} sub={stats.transactions_today ? `${n(stats.transactions_today)} today` : undefined} />
          <StatTile label="Addresses" value={n(stats.total_addresses)} sub="seen on testnet" />
          {stats.gas_prices?.average != null ? <StatTile label="Gas price" value={`${stats.gas_prices.average} gwei`} sub="average, testnet" /> : null}
        </div>
      ) : (
        <Card>
          <p class="muted">The testnet explorer is not answering right now, so live numbers are hidden. They come back on their own.</p>
        </Card>
      )}
      {blocks.length ? (
        <Card title="Latest testnet blocks" right={<span class="muted small">testnet coins have no value</span>}>
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Block</th>
                  <th class="r">Transactions</th>
                  <th class="r">Time (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {blocks.slice(0, 6).map((b) => (
                  <tr>
                    <td>
                      <a href={`/block/${b.height}`}>{n(b.height)}</a>
                    </td>
                    <td class="r">{n(b.transactions_count ?? b.transaction_count)}</td>
                    <td class="r small nowrap" title={String(b.timestamp ?? '')}>
                      {String(b.timestamp ?? '').slice(11, 19)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      <h2 class="sec-h">What LitVMScan will cover</h2>
      <div class="features feat-tight">
        {COVER.map(([t, d]) => (
          <div>
            <h3>{t}</h3>
            <p class="muted">{d}</p>
          </div>
        ))}
      </div>

      <h2 class="sec-h">Explore the family now</h2>
      <FamilyGrid except={site.id} />
    </>
  );
}

registerChain('litvm', async (site, req, ctx, deps) => {
  const url = new URL(req.url);
  const net = litvmNet(deps.litvm);
  if (url.pathname !== '/') return litvmExplorer(site, req, ctx, deps, net);
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  const TESTNET = net.explorer;
  const [stats, blocks] = await Promise.all([
    cachedJson<TestnetStats>(`${TESTNET}/api/v2/stats`, 120, ctx),
    cachedJson<TestnetBlock[]>(`${TESTNET}/api/v2/main-page/blocks`, 30, ctx),
  ]);
  return renderSite(site, deps, '/', 'LitVM explorer for the Litecoin smart contract layer 2', <LitvmHome site={site} net={net} stats={stats} blocks={Array.isArray(blocks) ? blocks : []} {...notifyNote(url)} />, {
    noindex: url.searchParams.has('notify'),
    description: 'LitVMScan is the explorer for LitVM, the smart contract layer 2 for Litecoin. Mainnet is coming soon: live testnet blocks and transactions now, and a launch alert by email.',
    // No SearchAction: LitVMScan has no search until mainnet.
    jsonld: [websiteLd(site.name, origin(site.id), site.tagline, false), organizationLd(site.name, origin(site.id), `${origin(site.id)}/icon-litvm-512.png`)],
  });
});
