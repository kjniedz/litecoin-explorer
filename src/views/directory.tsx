// Hub directory pages: /pools (who really merge-mines each chain, from coinbase tags), /auxpow-chain-ids
// (the chain ID registry, checked against each chain's newest block) and /calendar (launches and reward
// changes across the family).
import type { Child } from 'hono/jsx';
import { AUX_BY_ID, type AuxId } from '../lib/aux';
import { poolShares, chainIdsSeen, DIRECT, UNKNOWN_POOL, type ChainPools, type ChainIdSeen } from '../alts';
import { poolTotals } from '../lib/daily';
import { space } from '../lib/space';
import type { Ctx } from '../lib/chain';
import { Card } from './ui';
import type { PageMeta } from './layout';

export const DIRECTORY_PATHS = ['/pools', '/auxpow-chain-ids'];

export interface DirectoryDeps {
  ltc: D1Database;
  doge: D1Database;
  alts: D1Database;
  ctx: Ctx;
  render: (path: string, title: string, body: Child, opts?: Partial<PageMeta>, status?: number) => Response;
}

const pct = (x: number) => (x >= 0.995 ? '100%' : x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);
const ago = (t: number | null) => {
  if (!t) return 'never';
  const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
  return m < 90 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

// ---------- /pools ----------

/** One spelling per pool across litecoinspace, SoChain and our own tag reader. */
const CANON: Record<string, string> = {
  f2pool: 'F2Pool',
  antpool: 'AntPool',
  viabtc: 'ViaBTC',
  litecoinpoolorg: 'LitecoinPool.org',
  litecoinpool: 'LitecoinPool.org',
  kupool: 'Kupool',
  nicehash: 'NiceHash',
  luxorlabs: 'Luxor',
  luxor: 'Luxor',
  emcdpool: 'EMCD',
  emcd: 'EMCD',
  miningdutch: 'Mining Dutch',
  binancepool: 'Binance Pool',
  luxxpool: 'LuxxPool',
};
const canon = (name: string) => CANON[name.toLowerCase().replace(/[^a-z0-9]/g, '')] ?? name;

interface Column {
  id: string;
  label: string;
  total: number;
  shares: Map<string, number>;
  source: string;
  latest?: number | null;
}

function toColumn(id: string, label: string, rows: { pool: string; blocks: number }[], source: string, latest?: number | null): Column {
  const shares = new Map<string, number>();
  const total = rows.reduce((a, r) => a + r.blocks, 0);
  for (const r of rows) {
    const k = canon(r.pool);
    shares.set(k, (shares.get(k) ?? 0) + (total ? r.blocks / total : 0));
  }
  return { id, label, total, shares, source, latest };
}

/** Plain-language findings where what the chain shows disagrees with what pools announce. */
function findings(watch: ChainPools[]): string[] {
  const out: string[] = [];
  for (const c of watch) {
    if (c.total < 20) continue;
    const coin = AUX_BY_ID[c.chain as AuxId];
    const f2 = c.rows.find((r) => r.pool === 'F2Pool')?.share ?? 0;
    if (!coin.bigPool && f2 > 0)
      out.push(
        `${coin.name}: F2Pool's tag is on ${pct(f2)} of sampled blocks this week, although F2Pool closed its public ${coin.ticker} pool on 3 July 2026. It still merge-mines the chain, but miners on F2Pool are no longer paid ${coin.ticker}.`,
      );
    if (coin.bigPool && f2 === 0) out.push(`${coin.name}: no F2Pool-tagged block in this week's sample, although F2Pool lists ${coin.ticker} as a paid aux coin. Its support may have changed.`);
    const lp = c.rows.find((r) => r.pool === 'LitecoinPool.org')?.share ?? 0;
    if (lp > 0) out.push(`${coin.name}: LitecoinPool.org mines ${pct(lp)} of sampled blocks. It keeps the small aux coins and pays its miners a higher LTC plus DOGE rate instead.`);
  }
  return out;
}

export function PoolsPage(props: { cols: Column[]; watch: ChainPools[] }) {
  const { cols, watch } = props;
  const live = cols.filter((c) => c.total > 0);
  // Pools by their best share on any aux chain, then on Litecoin.
  const score = new Map<string, number>();
  for (const c of live) for (const [p, s] of c.shares) score.set(p, Math.max(score.get(p) ?? 0, s));
  const pools = [...score.entries()]
    .filter(([p, s]) => s >= 0.01 || p === UNKNOWN_POOL)
    .sort((a, b) => (a[0] === UNKNOWN_POOL || a[0] === DIRECT || a[0] === 'Unknown' ? 1 : 0) - (b[0] === UNKNOWN_POOL || b[0] === DIRECT || b[0] === 'Unknown' ? 1 : 0) || b[1] - a[1])
    .map(([p]) => p);
  const notes = findings(watch);
  return (
    <>
      <section class="hero">
        <div class="kicker">Pool watch</div>
        <h1>Who really merge-mines each Scrypt chain</h1>
        <p class="lead">
          Pools announce which coins they support, and those notes go stale. This page reads the pool tag inside every sampled block instead, so it shows who actually found the blocks on each chain in the last 7 days.
        </p>
      </section>
      <Card title="Share of blocks by pool, last 7 days" right={<span class="muted small">sampled hourly</span>}>
        <div class="table-wrap">
          <table class="tbl pool-matrix">
            <thead>
              <tr>
                <th>Pool</th>
                {live.map((c) => (
                  <th class="r">{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pools.map((p) => (
                <tr>
                  <td>{p === UNKNOWN_POOL ? <span class="muted">Unrecognized tag</span> : p === DIRECT ? <span class="muted">Mined directly</span> : <strong>{p}</strong>}</td>
                  {live.map((c) => {
                    const s = c.shares.get(p);
                    return <td class={`num r${s ? '' : ' muted'}`}>{s ? pct(s) : '-'}</td>;
                  })}
                </tr>
              ))}
              <tr class="pool-n">
                <td class="muted small">Blocks in sample</td>
                {live.map((c) => (
                  <td class="num r muted small">{c.total.toLocaleString('en-US')}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <p class="muted small">
          {live.map((c, i) => (
            <>
              {i ? ' ' : ''}
              {c.label}: {c.source}
              {c.latest ? `, newest sample ${ago(c.latest)}` : ''}.
            </>
          ))}{' '}
          Bellscoin, Junkcoin and Shibacoin explorers do not publish the AuxPoW proof, so their pools cannot be read yet.
        </p>
      </Card>
      {notes.length ? (
        <Card title="What the chains show versus what pools announce">
          <ul class="pool-notes">
            {notes.map((n) => (
              <li>{n}</li>
            ))}
          </ul>
          <p class="muted small">Generated from this week's sample. A pool can mine a coin without paying it out: it may keep the rewards or convert them.</p>
        </Card>
      ) : null}
      <div class="grid-2">
        <Card title="How the tags are read">
          <p>
            A merge-mined block does not contain its own proof of work. It carries the parent Litecoin block's coinbase transaction instead, plus a Merkle branch that ties the aux block to it. Pools write their name into that coinbase: <span class="mono">/F2Pool/</span>,{' '}
            <span class="mono">Mined by AntPool</span>, <span class="mono">/ViaBTC/</span>, <span class="mono">/LP/</span> for LitecoinPool.org. Reading it tells us which pool found each aux block, whatever its website says.
          </p>
        </Card>
        <Card title="Related">
          <ul>
            <li>
              <a href="/merge-mining">Merge-mining dashboard</a>: what each chain pays per GH/s today.
            </li>
            <li>
              <a href="/auxpow-chain-ids">AuxPoW chain ID registry</a>: the ID each chain uses, checked on chain.
            </li>
            <li>
              <a href="/learn/scrypt-history">History of the Scrypt coins</a>: when each pool started merge-mining them.
            </li>
          </ul>
        </Card>
      </div>
    </>
  );
}

async function poolsRoute(d: DirectoryDeps): Promise<Response> {
  const [watch, doge, ltc] = await Promise.all([poolShares(d.alts, 7), poolTotals(d.doge, 7), space.pools('1w', d.ctx).catch(() => null)]);
  const cols: Column[] = [];
  if (ltc?.pools?.length) cols.push(toColumn('ltc', 'LTC', ltc.pools.map((p) => ({ pool: p.name, blocks: p.blockCount })), 'Litecoin from litecoinspace.org'));
  if (doge.total) cols.push(toColumn('doge', 'DOGE', doge.rows, 'Dogecoin from SoChain'));
  for (const w of watch) cols.push(toColumn(w.chain, AUX_BY_ID[w.chain as AuxId].ticker, w.rows, `${AUX_BY_ID[w.chain as AuxId].name} from our own tag reader`, w.latest));
  return d.render('/pools', 'Pool watch: who merge-mines each Scrypt chain', <PoolsPage cols={cols} watch={watch} />, {
    description: 'Which pools really merge-mine Litecoin, Dogecoin, Pepecoin, Dingocoin, Luckycoin, CraftCoin and TrumPOW, read from the pool tag in every sampled block. Updated hourly.',
    crumbs: [['Home', '/'], ['Merge mining', '/merge-mining'], ['Pool watch', '/pools']],
  });
}

// ---------- /auxpow-chain-ids ----------

interface ChainIdRow {
  /** Key in aux_chain_ids, when we read the chain. */
  seen?: string;
  name: string;
  ticker: string;
  href?: string;
  id: number;
  since: string;
  note: string;
}

/** Chain IDs from each chain's consensus code (chainparams.cpp), with the AuxPoW start. */
const CHAIN_IDS: ChainIdRow[] = [
  { seen: 'doge', name: 'Dogecoin', ticker: 'DOGE', href: '/doge', id: 0x62, since: 'Block 371,337, 11 Sep 2014', note: 'The ID every Dogecoin fork inherits. Forks that keep it cannot be merge-mined alongside Dogecoin by the same pool.' },
  { seen: 'dingo', name: 'Dingocoin', ticker: 'DINGO', href: '/dingo', id: 0x32, since: 'Block 7,500, Apr 2021 (own ID from block 265,000, 17 Oct 2021)', note: "Used Dogecoin's 0x62 at first, then moved to its own ID so pools could mine both." },
  { seen: 'pep', name: 'Pepecoin', ticker: 'PEP', href: '/pep', id: 0x3f, since: 'Block 42,000, 17 May 2024', note: '' },
  { seen: 'bells', name: 'Bellscoin', ticker: 'BELLS', href: '/bells', id: 0x10, since: 'Block 144,000, 17 Aug 2024', note: 'Runs on a modern Bitcoin Core base, so its block version also carries the BIP9 version-bits flag (0x2000 in the top half).' },
  { seen: 'lky', name: 'Luckycoin', ticker: 'LKY', id: 0x2013, since: 'Block 176,000, 11 Nov 2024', note: 'Named after the 2013 launch year.' },
  { seen: 'jkc', name: 'Junkcoin', ticker: 'JKC', id: 0x2020, since: 'Block 173,000, 24 Nov 2024', note: '' },
  { seen: 'crc', name: 'CraftCoin', ticker: 'CRC', id: 0x2024, since: 'Block 150,000, 14 Dec 2024', note: 'Named after the 2024 revival.' },
  { seen: 'shic', name: 'Shibacoin', ticker: 'SHIC', id: 0x4a, since: 'Block 24,000, 8 Jan 2025', note: '' },
  { seen: 'trmp', name: 'TrumPOW', ticker: 'TRMP', id: 0xa8, since: 'Block 60,000, 6 Sep 2025', note: '' },
  { name: 'Soqucoin', ticker: 'SOQ', id: 0x5351, since: 'Block 1, Oct 2026', note: 'Taken from the launch announcement; not yet read from the chain.' },
];

const hex = (n: number) => `0x${n.toString(16).padStart(4, '0')}`;
/** The block version's top 16 bits, minus the BIP9 version-bits flag when it is set. */
const BIP9 = 0x2000;

function verdict(row: ChainIdRow, seen: ChainIdSeen | undefined): Child {
  if (!seen) return <span class="muted small">{row.seen ? 'not read yet' : 'no public API'}</span>;
  const raw = seen.chainId;
  const ok = raw === row.id || raw === (row.id | BIP9);
  return (
    <span class="small" title={`Block ${seen.height.toLocaleString('en-US')}, version 0x${seen.version.toString(16)}`}>
      {ok ? <span class="ok">matches</span> : <span class="warn">differs ({hex(raw)})</span>} <span class="muted">at block {seen.height.toLocaleString('en-US')}</span>
    </span>
  );
}

export const CHAIN_ID_FAQ: [string, string][] = [
  ['What is an AuxPoW chain ID?', 'A number every merge-mined chain writes into the top 16 bits of its block version. It stops one piece of parent work from being counted twice on the same chain, and it decides where the chain sits in the pool\'s Merkle tree of aux blocks.'],
  ['Can two coins share a chain ID?', 'They can both exist, but one pool cannot merge-mine both in the same Litecoin block, because they would claim the same slot. Dingocoin started with Dogecoin\'s ID 0x62 and moved to its own ID 0x32 in October 2021 so pools could mine both.'],
  ['How do I pick a chain ID for a new coin?', 'Pick one that no other Scrypt AuxPoW chain uses, set it in chainparams.cpp before launch and enforce it (fStrictChainId), then tell the pools you want to mine it. Changing it later takes a hard fork.'],
];

export function ChainIdsPage(props: { seen: ChainIdSeen[] }) {
  const byChain = new Map(props.seen.map((s) => [s.chain, s]));
  return (
    <>
      <section class="hero">
        <div class="kicker">Registry</div>
        <h1>AuxPoW chain IDs of the Scrypt coins</h1>
        <p class="lead">
          Every chain merge-mined with Litecoin needs its own AuxPoW chain ID. Here is the ID each one uses, when merge mining started and whether its newest block still carries it. Building a new merge-mined coin? Pick an ID that is not on this list.
        </p>
      </section>
      <Card title="Chain ID registry" right={<span class="muted small">checked hourly against the newest block</span>}>
        <div class="table-wrap">
          <table class="tbl cid-tbl">
            <thead>
              <tr>
                <th>Coin</th>
                <th class="r">Chain ID</th>
                <th>Merge-mined since</th>
                <th>On chain</th>
              </tr>
            </thead>
            <tbody>
              {CHAIN_IDS.map((r) => (
                <tr>
                  <td>
                    {r.href ? <a href={r.href}>{r.name}</a> : r.name} <span class="muted small">{r.ticker}</span>
                    {r.note ? <div class="muted small">{r.note}</div> : null}
                  </td>
                  <td class="num r nowrap">
                    <span class="mono">{hex(r.id)}</span> <span class="muted small">({r.id})</span>
                  </td>
                  <td class="small">{r.since}</td>
                  <td>{verdict(r, r.seen ? byChain.get(r.seen) : undefined)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="muted small">
          IDs and start heights from each chain's consensus code (chainparams.cpp). On chain = the top 16 bits of the newest block's version, read from public explorer APIs. For reference outside Scrypt, Namecoin, the first merge-mined chain, uses ID 0x0001 with Bitcoin.
        </p>
      </Card>
      <Card title="Questions">
        {CHAIN_ID_FAQ.map(([q, a]) => (
          <>
            <h3>{q}</h3>
            <p>{a}</p>
          </>
        ))}
      </Card>
      <p class="muted small">
        See also the <a href="/pools">pool watch</a> and <a href="/learn/what-is-merge-mining">how merge mining works</a>. ScryptScan is independent and not affiliated with any of these projects.
      </p>
    </>
  );
}

async function chainIdsRoute(d: DirectoryDeps): Promise<Response> {
  const seen = await chainIdsSeen(d.alts);
  return d.render('/auxpow-chain-ids', 'AuxPoW Chain IDs: Dogecoin, Pepecoin and Every Scrypt Coin', <ChainIdsPage seen={seen} />, {
    description: 'The AuxPoW chain ID of every Scrypt coin merge-mined with Litecoin (DOGE 0x0062, PEP, BELLS, DINGO, LKY, JKC and more), checked hourly against each chain.',
    crumbs: [['Home', '/'], ['Merge mining', '/merge-mining'], ['AuxPoW chain IDs', '/auxpow-chain-ids']],
    jsonld: [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: CHAIN_ID_FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }],
  });
}

export async function directoryRoute(p: string, d: DirectoryDeps): Promise<Response | null> {
  if (p === '/pools') return poolsRoute(d);
  if (p === '/auxpow-chain-ids') return chainIdsRoute(d);
  return null;
}
