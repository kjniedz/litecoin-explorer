// Hub directory pages: /pools (who really merge-mines each chain, from coinbase tags), /auxpow-chain-ids
// (the chain ID registry, checked against each chain's newest block) and /calendar (launches and reward
// changes across the family).
import type { Child } from 'hono/jsx';
import { AUX_BY_ID, auxDash, type AuxId } from '../lib/aux';
import { poolShares, chainIdsSeen, DIRECT, UNKNOWN_POOL, type ChainPools, type ChainIdSeen } from '../alts';
import { poolTotals } from '../lib/daily';
import { space } from '../lib/space';
import type { Ctx } from '../lib/chain';
import { Card } from './ui';
import type { PageMeta } from './layout';

export const DIRECTORY_PATHS = ['/pools', '/auxpow-chain-ids', '/calendar'];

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
    description: 'Which pools really merge-mine Litecoin, Dogecoin, Pepecoin, Dingocoin, Luckycoin, CraftCoin, TrumPOW and Soqucoin, read from the pool tag in every sampled block. Updated hourly.',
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
  { seen: 'soq', name: 'Soqucoin', ticker: 'SOQ', id: 0x5351, since: 'From launch, Oct 2026', note: 'The two bytes spell SQ in ASCII.' },
];

/** AuxPoW chains outside the Litecoin merge-mining family, for reference when picking an ID. */
const OTHER_IDS: [string, number, string, string][] = [
  ['Namecoin', 0x0001, 'SHA-256, merge-mined with Bitcoin since block 19,200', 'The first merge-mined chain.'],
  ['Syscoin', 0x0010, 'SHA-256, merge-mined with Bitcoin from block 1', 'Same number as Bellscoin, but on a different parent chain, so they never collide.'],
  ['Viacoin', 0x0056, 'Scrypt, AuxPoW from block 498,725', 'Still releasing software in 2026; block production looked irregular in December 2026.'],
  ['Myriad', 0x005a, 'Five algorithms including Scrypt, AuxPoW from block 1,402,000', 'Development quiet since 2021.'],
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
          IDs and start heights from each chain's consensus code (chainparams.cpp); every mainnet here enforces its ID strictly. On chain = the top 16 bits of the newest block's version, read from public explorer APIs.
        </p>
      </Card>
      <Card title="Other AuxPoW chains (taken IDs)">
        <div class="table-wrap">
          <table class="tbl cid-tbl">
            <thead>
              <tr>
                <th>Chain</th>
                <th class="r">Chain ID</th>
                <th>Merge mining</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {OTHER_IDS.map(([name, id, mm, note]) => (
                <tr>
                  <td>{name}</td>
                  <td class="num r nowrap">
                    <span class="mono">{hex(id)}</span> <span class="muted small">({id})</span>
                  </td>
                  <td class="small">{mm}</td>
                  <td class="small muted">{note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
    description: 'The AuxPoW chain ID of every Scrypt coin merge-mined with Litecoin (DOGE 0x0062, PEP, BELLS, DINGO, LKY, JKC, SOQ and more), checked hourly against each chain.',
    crumbs: [['Home', '/'], ['Merge mining', '/merge-mining'], ['AuxPoW chain IDs', '/auxpow-chain-ids']],
    jsonld: [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: CHAIN_ID_FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }],
  });
}

// ---------- /calendar ----------

interface Upcoming {
  id: AuxId;
  height: number;
  what: string;
}

/** Reward changes still ahead, from each chain's subsidy code. */
const UPCOMING: Upcoming[] = [
  { id: 'ltc', height: 3_360_000, what: 'Fourth halving: 6.25 to 3.125 LTC per block' },
  { id: 'soq', height: 250_000, what: 'First halving: 100,000 to 50,000 SOQ' },
  { id: 'soq', height: 500_000, what: 'Second halving: 50,000 to 25,000 SOQ' },
  { id: 'soq', height: 750_000, what: 'Third halving: 25,000 to 12,500 SOQ' },
  { id: 'soq', height: 1_000_000, what: 'Tail emission begins: 2,500 SOQ per block forever' },
  { id: 'jkc', height: 1_971_000, what: 'Base reward 3.125 to 1.5625 JKC (miners keep 80% while the dev fund runs)' },
  { id: 'jkc', height: 2_759_400, what: 'Base reward 1.5625 to 0.78125 JKC' },
  { id: 'jkc', height: 3_547_800, what: 'Final reward of 0.390625 JKC forever; the 20% dev fund ends' },
];

/** Chains whose schedule has reached its final reward. */
const SETTLED: [AuxId, string, string][] = [
  ['doge', '10,000 DOGE per block', 'Since block 600,000, 25 Feb 2015'],
  ['dingo', '10,000 DINGO per block', 'Since block 600,000, 15 Jun 2022'],
  ['bells', '2 BELLS per block', 'Since block 518,400, 5 May 2025'],
  ['pep', '10,000 PEP per block', 'Since block 600,000, 29 Jun 2025'],
  ['lky', '1.375 LKY base reward', 'Floor reached at block 600,000, 16 Sep 2025; random x2, x5 and x58 lucky blocks continue'],
  ['crc', '2 CRC per block', 'Since block 32,000 of the revived chain, 4 Dec 2024'],
  ['shic', '10,000 SHIC per block', 'Since block 600,000, 2 Mar 2026'],
  ['trmp', '10,000 TRMP per block', 'Since block 700,000, 12 Dec 2026'],
];

/** Launches, merge-mining starts and reward changes, newest first. */
const PAST: [string, AuxId, string][] = [
  ['2026-12-12', 'trmp', 'TrumPOW reaches its final 10,000 TRMP reward at block 700,000'],
  ['2026-12-10', 'soq', 'F2Pool adds Soqucoin to Litecoin merged mining'],
  ['2026-10-20', 'jkc', 'Junkcoin base reward drops to 3.125 JKC at block 1,182,600'],
  ['2026-10-13', 'soq', 'Soqucoin mines block 1, merge-mineable from launch'],
  ['2026-07-03', 'jkc', 'F2Pool closes its Junkcoin, CraftCoin, Shibacoin and TrumPOW pools'],
  ['2026-03-02', 'shic', 'Shibacoin reaches its final 10,000 SHIC reward at block 600,000'],
  ['2025-11-05', 'trmp', 'F2Pool adds TrumPOW'],
  ['2025-10-18', 'jkc', 'Junkcoin base reward drops to 6.25 JKC at block 657,000'],
  ['2025-09-16', 'lky', 'Luckycoin reaches its 1.375 LKY floor at block 600,000'],
  ['2025-09-06', 'trmp', 'TrumPOW starts accepting merge-mined blocks at block 60,000'],
  ['2025-07-16', 'trmp', 'TrumPOW launches'],
  ['2025-06-29', 'pep', 'Pepecoin reaches its final 10,000 PEP reward at block 600,000'],
  ['2025-05-05', 'bells', 'Bellscoin random rewards end; 2 BELLS per block from block 518,400'],
  ['2025-03-29', 'jkc', 'Junkcoin 20% development fund starts at block 365,000'],
  ['2025-03-24', 'crc', 'F2Pool adds CraftCoin'],
  ['2025-03-11', 'shic', 'F2Pool adds Shibacoin'],
  ['2025-03-07', 'dingo', 'F2Pool adds Dingocoin'],
  ['2025-01-17', 'jkc', 'Junkcoin reward halves to 25 JKC at block 262,800'],
  ['2025-01-08', 'shic', 'Shibacoin starts accepting merge-mined blocks at block 24,000'],
  ['2024-12-21', 'shic', 'Shibacoin mines block 1'],
  ['2024-12-14', 'crc', 'CraftCoin starts accepting merge-mined blocks at block 150,000'],
  ['2024-12-09', 'jkc', 'F2Pool adds Junkcoin'],
  ['2024-12-05', 'lky', 'F2Pool adds Luckycoin and Pepecoin'],
  ['2024-12-03', 'crc', 'CraftCoin relaunched from its 2013 genesis block'],
  ['2024-11-24', 'jkc', 'Junkcoin starts accepting merge-mined blocks at block 173,000'],
  ['2024-11-11', 'lky', 'Luckycoin starts accepting merge-mined blocks at block 176,000'],
  ['2024-11-01', 'jkc', 'Junkcoin relaunched from its 2013 genesis block'],
  ['2024-08-25', 'lky', 'Luckycoin revived, continuing its 2013 chain at block 81,744'],
  ['2024-08-23', 'bells', 'F2Pool starts merge-mining Bellscoin'],
  ['2024-08-17', 'bells', 'Bellscoin starts accepting merge-mined blocks at block 144,000'],
  ['2024-05-17', 'pep', 'Pepecoin starts accepting merge-mined blocks at block 42,000'],
  ['2024-01-30', 'pep', 'Pepecoin launches'],
  ['2023-12-06', 'bells', 'Bellscoin relaunched from its 2013 genesis block'],
  ['2023-08-02', 'ltc', 'Litecoin third halving: 12.5 to 6.25 LTC'],
  ['2022-06-15', 'dingo', 'Dingocoin reaches its final 10,000 DINGO reward'],
  ['2022-05-20', 'ltc', 'Litecoin activates MWEB'],
  ['2021-10-17', 'dingo', 'Dingocoin moves to its own merge-mining chain ID at block 265,000'],
  ['2021-04-02', 'dingo', 'Dingocoin mines block 1'],
  ['2019-08-05', 'ltc', 'Litecoin second halving: 25 to 12.5 LTC'],
  ['2015-08-25', 'ltc', 'Litecoin first halving: 50 to 25 LTC'],
  ['2015-02-25', 'doge', 'Dogecoin fixes its reward at 10,000 DOGE forever'],
  ['2014-09-11', 'doge', 'Dogecoin starts accepting merge-mined blocks; Litecoin pools begin merge mining'],
  ['2013-12-08', 'doge', 'Dogecoin mines block 1'],
  ['2011-10-13', 'ltc', 'Litecoin opens mining to everyone'],
];

const fmtDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

interface CalRow extends Upcoming {
  left: number | null;
  eta: number | null;
}

export function CalendarPage(props: { rows: CalRow[] }) {
  return (
    <>
      <section class="hero">
        <div class="kicker">Calendar</div>
        <h1>Scrypt coin calendar: halvings and reward changes</h1>
        <p class="lead">
          Every upcoming reward change across Litecoin and the coins merge-mined with it, with live block countdowns, plus the chains whose schedules are finished and a timeline of every launch and merge-mining start.
        </p>
      </section>
      <Card title="Coming up" right={<span class="muted small">dates estimated at each chain's target block time</span>}>
        <div class="table-wrap">
          <table class="tbl cal-tbl">
            <thead>
              <tr>
                <th>Coin</th>
                <th>Change</th>
                <th class="r">At block</th>
                <th class="r">Blocks left</th>
                <th class="r">Estimated</th>
              </tr>
            </thead>
            <tbody>
              {props.rows.map((r) => {
                const c = AUX_BY_ID[r.id];
                return (
                  <tr>
                    <td class="nowrap">
                      {c.site ? <a href={`/${c.site}`}>{c.name}</a> : c.name} <span class="muted small">{c.ticker}</span>
                    </td>
                    <td>{r.what}</td>
                    <td class="num r">{r.height.toLocaleString('en-US')}</td>
                    <td class="num r">{r.left != null ? r.left.toLocaleString('en-US') : 'unknown'}</td>
                    <td class="num r nowrap">{r.eta ? fmtDate(r.eta) : 'unknown'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p class="muted small">
          Heights from each chain's explorer API, refreshed every few minutes. Real blocks arrive faster or slower than the target, so treat dates beyond a few months as rough. Litecoin has its own <a href="/ltc/halving">halving countdown</a>.
        </p>
      </Card>
      <Card title="Schedules that are finished">
        <div class="table-wrap">
          <table class="tbl">
            <tbody>
              {SETTLED.map(([id, reward, since]) => {
                const c = AUX_BY_ID[id];
                return (
                  <tr>
                    <td class="nowrap">
                      {c.site ? <a href={`/${c.site}`}>{c.name}</a> : c.name}
                    </td>
                    <td class="nowrap">
                      <strong>{reward}</strong>
                    </td>
                    <td class="small muted">{since}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Timeline">
        <ul class="cal-past">
          {PAST.map(([date, id, text]) => (
            <li>
              <span class="mono small muted">{date}</span> <span class="chip">{AUX_BY_ID[id].ticker}</span> {text}
            </li>
          ))}
        </ul>
        <p class="muted small">
          Dates from chain data, project code and pool announcements. The full story is in the <a href="/learn/scrypt-history">history of the Scrypt coins</a>.
        </p>
      </Card>
    </>
  );
}

async function calendarRoute(d: DirectoryDeps): Promise<Response> {
  const dash = await auxDash(d.ltc, d.ctx);
  const now = Date.now();
  const rows: CalRow[] = UPCOMING.map((u) => {
    const h = dash.coins.find((s) => s.id === u.id)?.height ?? null;
    const bs = AUX_BY_ID[u.id].blockSeconds;
    const left = h != null ? Math.max(0, u.height - h) : null;
    return { ...u, left, eta: left != null && bs ? now + left * bs * 1000 : null };
  }).sort((a, b) => (a.eta ?? Infinity) - (b.eta ?? Infinity));
  return d.render('/calendar', 'Scrypt Coin Calendar: Halvings and Reward Changes', <CalendarPage rows={rows} />, {
    description: 'Upcoming halvings and reward changes for Litecoin, Junkcoin, Soqucoin and every merge-mined Scrypt coin, with live block countdowns and a timeline of launches.',
    crumbs: [['Home', '/'], ['Merge mining', '/merge-mining'], ['Calendar', '/calendar']],
  });
}

export async function directoryRoute(p: string, d: DirectoryDeps): Promise<Response | null> {
  if (p === '/pools') return poolsRoute(d);
  if (p === '/auxpow-chain-ids') return chainIdsRoute(d);
  if (p === '/calendar') return calendarRoute(d);
  return null;
}
