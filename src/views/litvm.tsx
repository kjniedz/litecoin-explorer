// litvmscan.com home until LitVM mainnet: what LitVM is, live testnet numbers from the public
// testnet Blockscout, and the launch email list (POST /notify is handled in soon.tsx).
import { registerChain, renderSite } from './soon';
import { CHAIN_SITE_IDS, origin, SITES, type Site } from '../lib/sites';

const TESTNET = 'https://explorer.testnet.liteforge.zeeve.net';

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
    const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    const body = await r.text();
    ctx.waitUntil(cache.put(key, new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` } })));
    return JSON.parse(body) as T;
  } catch {
    return null;
  }
}

const n = (v: string | number | undefined) => (v == null ? '-' : Number(v).toLocaleString('en-US'));

function LitvmHome(props: { site: Site; stats: TestnetStats | null; blocks: TestnetBlock[] }) {
  const { site, stats, blocks } = props;
  return (
    <div class="soon">
      <p class="chip">Mainnet coming soon</p>
      <h1>LitVMScan</h1>
      <p class="lead">LitVM is the zero-knowledge layer 2 for Litecoin: EVM smart contracts with zkLTC as gas, settled back to Litecoin. Its mainnet is not live yet. LitVMScan will index it from day one.</p>
      <form class="signup" method="post" action="/notify">
        <input type="email" name="email" required placeholder="you@example.com" aria-label="Email for launch news" autocomplete="email" />
        <input type="text" name="website" tabindex={-1} autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true" />
        <button class="btn" type="submit">
          Tell me when mainnet launches
        </button>
      </form>
      <p class="small muted">One email when LitVM mainnet and LitVMScan go live. No spam, no sharing.</p>

      <h2>Testnet right now</h2>
      {stats ? (
        <div class="family">
          <a href={TESTNET} rel="nofollow noopener">
            <b>{n(stats.total_blocks)}</b>
            <span class="small muted">testnet blocks</span>
          </a>
          <a href={TESTNET} rel="nofollow noopener">
            <b>{n(stats.total_transactions)}</b>
            <span class="small muted">testnet transactions</span>
          </a>
          <a href={TESTNET} rel="nofollow noopener">
            <b>{n(stats.total_addresses)}</b>
            <span class="small muted">testnet addresses</span>
          </a>
          <a href={TESTNET} rel="nofollow noopener">
            <b>{n(stats.transactions_today)}</b>
            <span class="small muted">transactions today</span>
          </a>
        </div>
      ) : (
        <p class="muted">Testnet numbers are unavailable right now.</p>
      )}
      {blocks.length ? (
        <table class="tbl" style="text-align:left">
          <thead>
            <tr>
              <th>Testnet block</th>
              <th>Transactions</th>
              <th>Time (UTC)</th>
            </tr>
          </thead>
          <tbody>
            {blocks.slice(0, 6).map((b) => (
              <tr>
                <td>
                  <a href={`${TESTNET}/block/${b.height}`} rel="nofollow noopener">
                    {n(b.height)}
                  </a>
                </td>
                <td>{n(b.transactions_count ?? b.transaction_count)}</td>
                <td class="small">{b.timestamp.replace('T', ' ').slice(0, 19)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <p class="small muted">
        Testnet data from the public LitVM testnet explorer. Testnet coins have no value.
      </p>

      <h2>What LitVMScan will cover</h2>
      <ul style="text-align:left;display:inline-block">
        <li>Blocks, transactions, addresses, tokens and NFTs</li>
        <li>zkLTC bridge flows between Litecoin and LitVM, matched to LitecoinScan</li>
        <li>Verified contracts, token holders and labels shared with the rest of the family</li>
        <li>The same free API and MCP server as the rest of the family</li>
      </ul>

      <h2>Explore the family now</h2>
      <div class="family">
        {CHAIN_SITE_IDS.filter((id) => id !== site.id).map((id) => (
          <a href={`/${id}`}>
            <b>{SITES[id].name}</b>
            <span class="small muted">{SITES[id].tagline}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

registerChain('litvm', async (site, req, ctx, deps) => {
  const url = new URL(req.url);
  if (url.pathname !== '/' || req.method !== 'GET') return null;
  const [stats, blocks] = await Promise.all([
    cachedJson<TestnetStats>(`${TESTNET}/api/v2/stats`, 120, ctx),
    cachedJson<TestnetBlock[]>(`${TESTNET}/api/v2/main-page/blocks`, 30, ctx),
  ]);
  return renderSite(site, deps, '/', 'LitVM explorer for the Litecoin ZK layer 2', <LitvmHome site={site} stats={stats} blocks={Array.isArray(blocks) ? blocks : []} />, {
    description: 'LitVMScan is the explorer for LitVM, the zero-knowledge layer 2 for Litecoin. Mainnet is coming soon: live testnet numbers now, and a launch alert by email.',
    jsonld: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: site.name, url: origin(site.id) + '/' }],
  });
});
