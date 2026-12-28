// Mining, mempool, graphs and the extra block/tx detail sourced from litecoinspace.org (Litecoin only).
import type { Child } from 'hono/jsx';
import { C } from '../lib/coin';
import type { Block } from '../lib/chain';
import { bytes, compactLtc, date, hashrate, LITOSHI, num, pct, shortHash } from '../lib/format';
import {
  bandName, FEE_BANDS, HASH_RANGES, MINING_RANGES, RANGE_NAMES, STAT_RANGES,
  type Adjustment, type AuditSummary, type BlockTxSummary, type Cpfp, type DiffAdj, type MempoolBlock, type PoolDetail, type PoolsStats, type Replacement, type RewardStats, type Series,
} from '../lib/space';
import type { Label } from '../lib/types';
import { Histogram, RangeTabs, ShareBars, TimeChart, type Line } from './charts';
import { Addr, Amount, Card, Stat, Time, TxLink } from './ui';

const SUFFIX = ['', 'K', 'M', 'G', 'T', 'P', 'E'];
export function compact(n: number, d = 2): string {
  let i = 0;
  let v = Math.abs(n);
  while (v >= 1000 && i < SUFFIX.length - 1) (v /= 1000), i++;
  return (n < 0 ? '-' : '') + v.toFixed(i ? d : v < 10 ? Math.min(d, 2) : 0) + (SUFFIX[i] ? ' ' + SUFFIX[i] : '');
}
const rate = (r: number) => (r >= 100 ? r.toFixed(0) : r >= 10 ? r.toFixed(1) : r.toFixed(2));
const unit = () => `${C.small}/vB`;
const dur = (ms: number) => {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${(h / 24).toFixed(1)} days`;
};
const signed = (v: number, d = 2) => (v > 0 ? '+' : '') + v.toFixed(d) + '%';
const poolName = (b: Block) => b.extras?.pool && b.extras.pool.name !== 'Unknown' ? b.extras.pool : null;

export function PoolLink(props: { b: Block }) {
  const p = poolName(props.b);
  if (p) return <a href={`/mining/pool/${p.slug}`}>{p.name}</a>;
  const a = props.b.extras?.coinbaseAddress;
  return a ? (
    <a class="mono small" href={`/address/${a}`} title="Unidentified pool: payout address">
      {shortHash(a, 6)}
    </a>
  ) : (
    <span class="muted">unknown</span>
  );
}

const Unavailable = (p: { what: string }) => <p class="muted small">{p.what} is unavailable right now (the data source timed out). Try again in a minute.</p>;

// ---------- shared cards ----------

export function DifficultyCard(props: { d: DiffAdj; compact?: boolean }) {
  const d = props.d;
  const blockMin = d.timeAvg / 60000;
  return (
    <Card title="Difficulty adjustment" right={<a href="/graphs/hashrate">Hashrate &amp; difficulty →</a>}>
      <div class="progress" title={`${pct(d.progressPercent, 1)} of the epoch`}>
        <i style={`width:${Math.min(100, d.progressPercent).toFixed(1)}%`} />
      </div>
      <div class="mini-stats">
        <div>
          <div class={`big ${d.difficultyChange >= 0 ? 'pos' : 'neg'}`}>{signed(d.difficultyChange)}</div>
          <div class="muted small">estimate (previous {signed(d.previousRetarget)})</div>
        </div>
        <div>
          <div class="big">{num(d.remainingBlocks)}</div>
          <div class="muted small">blocks to go, at #{num(d.nextRetargetHeight)}</div>
        </div>
        <div>
          <div class="big">{dur(d.remainingTime)}</div>
          <div class="muted small">around {date(Math.round(d.estimatedRetargetDate / 1000))}</div>
        </div>
        {props.compact ? null : (
          <div>
            <div class="big">{blockMin.toFixed(2)} min</div>
            <div class="muted small">average block time (target {C.blockSeconds / 60})</div>
          </div>
        )}
      </div>
    </Card>
  );
}

type FeeSet = { fastestFee: number; halfHourFee: number; hourFee: number; economyFee: number; minimumFee?: number };

/**
 * Recommended rates lifted to what the projected blocks actually pay. The recommender quotes the
 * relay floor whenever the pending set fits in one block, while the next block's median is often a
 * few lit/vB higher: quoting the floor as the "next block" rate makes people underpay. The floor
 * stays available as minimumFee.
 */
export function projectedFees<T extends FeeSet>(fees: T, blocks: { medianFee: number; feeRange: number[] }[]): T {
  const up = (r: number | undefined) => (r && Number.isFinite(r) ? Math.ceil(r * 10) / 10 : 0);
  // litecoinspace sometimes sends medianFee 0; feeRange is [min, p10, p25, p50, p75, p90, max].
  const median = (b?: { medianFee: number; feeRange: number[] }) => (b ? b.medianFee || b.feeRange?.[3] || 0 : 0);
  const [b0, b1, b2] = blocks;
  const min = fees.minimumFee ?? fees.economyFee;
  const high = Math.max(fees.fastestFee, up(median(b0)));
  // One projected block: medium is what its cheaper quarter pays.
  const medium = Math.min(high, Math.max(fees.halfHourFee, up(b1 ? median(b1) : b0?.feeRange?.[2])));
  const low = Math.min(medium, Math.max(fees.hourFee, up(median(b2))));
  return { ...fees, fastestFee: high, halfHourFee: medium, hourFee: low, minimumFee: min };
}

export function FeeTiers(props: { fees: { fastestFee: number; halfHourFee: number; hourFee: number; economyFee: number; minimumFee?: number }; price: number }) {
  const f = props.fees;
  const vb = 140; // a typical 1-in 2-out SegWit spend
  const tiers: [string, number][] = [
    ['No priority', f.minimumFee ?? f.economyFee],
    ['Low priority', f.hourFee],
    ['Medium priority', f.halfHourFee],
    ['High priority', f.fastestFee],
  ];
  const cost = (r: number) => `~${num(r * vb)} ${C.small}` + (props.price ? ` · $${((r * vb * props.price) / LITOSHI).toFixed(4)}` : '');
  // A quiet mempool quotes the same rate for every priority: one number, not four identical tiles.
  if (tiers.every(([, r]) => r === tiers[0][1])) {
    const r = tiers[0][1];
    return (
      <div class="fee-one">
        <div>
          <div class="muted small">Any priority</div>
          <div class="fee-one-v">
            {r} <span class="small muted">{unit()}</span>
          </div>
          <div class="muted small">{cost(r)} for a typical payment</div>
        </div>
        <p class="small muted">Every pending transaction fits in the next block at this rate, so every priority pays the same.</p>
      </div>
    );
  }
  return (
    <div class="fee-tiers">
      {tiers.map(([n, r]) => (
        <div class="fee-tier">
          <div class="muted small">{n}</div>
          <div class="big">
            {r} <span class="small muted">{unit()}</span>
          </div>
          <div class="muted small">{cost(r)}</div>
        </div>
      ))}
    </div>
  );
}

/** Next blocks as the mempool would fill them right now. */
export function ProjectedBlocks(props: { blocks: MempoolBlock[]; tip?: number }) {
  if (!props.blocks.length) return <p class="muted">The mempool is empty: the next block will only hold the coinbase.</p>;
  return (
    <div class="pblocks">
      {props.blocks.slice(0, 8).map((b, i) => {
        const fr = b.feeRange;
        const full = Math.min(100, (b.blockVSize / 1_000_000) * 100);
        return (
          <div class="pblock">
            <div class="pb-fill" style={`height:${full.toFixed(0)}%`} />
            <div class="pb-in">
              <div class="small muted">{i === 0 ? 'Next block' : `+${i + 1} blocks`}</div>
              <div class="big">~{rate(b.medianFee || fr[3] || 0)}</div>
              <div class="small muted">{unit()} median</div>
              <div class="small">
                {rate(fr[0] ?? 0)} - {rate(fr[fr.length - 1] ?? 0)}
              </div>
              <div class="small muted">
                {num(b.nTx)} txs · {bytes(b.blockVSize)}v
              </div>
              <div class="small muted">
                fees <Amount lit={b.totalFees} unit={false} />
              </div>
              <div class="small muted">in ~{((i + 1) * C.blockSeconds) / 60} min</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------- mempool ----------

const BAND_COLORS = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9'];
const bandLines = (): Line[] => FEE_BANDS.map((_, i) => ({ key: bandName(i), name: `${bandName(i)} ${unit()}`, color: BAND_COLORS[i] }));

export function NetMempoolPage(props: {
  mp: { count: number; vsize: number; total_fee: number; fee_histogram?: [number, number][] };
  fees: { fastestFee: number; halfHourFee: number; hourFee: number; economyFee: number; minimumFee?: number } | null;
  blocks: MempoolBlock[];
  diff: DiffAdj | null;
  stats: { vsize: Series; rate: Series; count: Series } | null;
  range: string;
  recent: { txid: string; fee: number; vsize: number; value: number }[];
  replacements: Replacement[];
  price: number;
}) {
  const hist = props.mp.fee_histogram ?? [];
  // fee histogram: [rate, vsize] descending by rate, folded into our bands
  const bandV = FEE_BANDS.map(() => 0);
  for (const [r, v] of hist) {
    let b = 0;
    for (let k = FEE_BANDS.length - 1; k >= 0; k--) if (r >= FEE_BANDS[k]) { b = k; break; }
    bandV[b] += v;
  }
  const totV = bandV.reduce((a, b) => a + b, 0) || 1;
  return (
    <>
      <div class="page-h">
        <h1>Mempool</h1>
        <p class="muted">Transactions waiting for a block, how the next blocks would look if mined now, and what fee gets you in.</p>
      </div>
      <div class="stats">
        <Stat label="Pending txs" value={num(props.mp.count)} />
        <Stat label="Size" value={bytes(props.mp.vsize) + 'v'} sub={`${(props.mp.vsize / 1_000_000).toFixed(2)} blocks of space`} />
        <Stat label="Total fees" value={<Amount lit={props.mp.total_fee} />} />
        {props.fees ? <Stat label="Next block fee" value={`${props.fees.fastestFee} ${unit()}`} sub={`minimum ${props.fees.minimumFee ?? props.fees.economyFee} ${unit()}`} /> : null}
      </div>
      {props.fees ? (
        <Card title="Transaction fees" right={<span class="muted small">cost for a typical 140 vB transaction</span>}>
          <FeeTiers fees={props.fees} price={props.price} />
        </Card>
      ) : null}
      <Card title="Projected blocks" right={<span class="muted small">the mempool sorted by fee rate, cut into 1 MvB blocks</span>}>
        <ProjectedBlocks blocks={props.blocks} />
      </Card>
      {props.diff ? <DifficultyCard d={props.diff} compact /> : null}
      <Card title="Mempool by fee rate" right={<RangeTabs ranges={STAT_RANGES} on={props.range} href={(r) => `/mempool?range=${r}`} names={RANGE_NAMES} />}>
        {props.stats ? <TimeChart s={props.stats.vsize} lines={bandLines()} stacked fmt={(v) => bytes(Math.round(v)) + 'v'} label="Mempool size by fee rate band" /> : <Unavailable what="Mempool history" />}
      </Card>
      <div class="grid-2">
        <Card title="Incoming transactions" right={<span class="muted small">vB per second</span>}>
          {props.stats ? <TimeChart s={props.stats.rate} lines={[{ key: 'rate', name: 'vB/s', color: 's1' }]} zero fmt={(v) => `${Math.round(v)} vB/s`} height={170} label="Incoming vbytes per second" /> : <Unavailable what="Incoming rate" />}
        </Card>
        <Card title="Waiting now, by fee rate">
          {hist.length ? (
            <ShareBars rows={FEE_BANDS.map((_, i) => ({ name: `${bandName(i)} ${unit()}`, pct: (bandV[i] / totV) * 100, right: bytes(bandV[i]) + 'v', color: BAND_COLORS[i] })).reverse()} />
          ) : (
            <p class="muted">Empty.</p>
          )}
        </Card>
      </div>
      {props.replacements.length ? (
        <Card title="Recent replacements" right={<span class="muted small">replace-by-fee: a pending tx swapped for one paying more</span>}>
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>New transaction</th>
                  <th class="r">Fee rate</th>
                  <th>Replaced</th>
                  <th class="r hide-s">Old rate</th>
                  <th class="hide-s">Type</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {props.replacements.slice(0, 15).map((r) => {
                  const old = r.replaces[0];
                  return (
                    <tr>
                      <td>
                        <TxLink txid={r.tx.txid} />
                        {r.mined ? <span class="chip small">mined</span> : null}
                      </td>
                      <td class="r">
                        {rate(r.tx.rate)} {unit()}
                      </td>
                      {/* The replaced tx no longer exists upstream, so it is plain text, not a link to a 404. */}
                      <td>{old ? <span class="mono muted" title={old.tx.txid}>{shortHash(old.tx.txid, 8)}</span> : '-'}{r.replaces.length > 1 ? <span class="muted small"> +{r.replaces.length - 1}</span> : null}</td>
                      <td class="r hide-s">{old ? `${rate(old.tx.rate)} ${unit()}` : ''}</td>
                      <td class="hide-s">{r.fullRbf ? <span class="chip">full RBF</span> : 'opt-in RBF'}</td>
                      <td>
                        <Time ts={Math.round(r.time)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
      {props.recent.length ? (
        <Card title="Latest arrivals">
          <table class="tbl">
            <thead>
              <tr>
                <th>Transaction</th>
                <th class="r">Value</th>
                <th class="r">Fee</th>
                <th class="r hide-s">Fee rate</th>
              </tr>
            </thead>
            <tbody>
              {props.recent.map((t) => (
                <tr>
                  <td>
                    <TxLink txid={t.txid} />
                  </td>
                  <td class="r">
                    <Amount lit={t.value} />
                  </td>
                  <td class="r">
                    {num(t.fee)} {C.small}
                  </td>
                  <td class="r hide-s">
                    {t.vsize ? rate(t.fee / t.vsize) : '0'} {unit()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </>
  );
}

// ---------- mining ----------

const POOL_COLORS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];

export function PoolTable(props: { pools: PoolsStats; range: string; limit?: number }) {
  const { pools } = props;
  const total = pools.blockCount || 1;
  const rows = props.limit ? pools.pools.slice(0, props.limit) : pools.pools;
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>#</th>
            <th>Pool</th>
            <th class="r">Est. hashrate</th>
            <th class="r">Blocks</th>
            <th class="r">Share</th>
            <th class="r hide-s">Empty</th>
            <th class="r hide-m">Avg health</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr>
              <td class="n">{p.rank}</td>
              <td>
                <a href={`/mining/pool/${p.slug}`}>{p.name}</a>
              </td>
              <td class="r">{hashrate((pools.lastEstimatedHashrate * p.blockCount) / total)}</td>
              <td class="r">{num(p.blockCount)}</td>
              <td class="r">{pct((p.blockCount / total) * 100, 1)}</td>
              <td class="r hide-s">{num(p.emptyBlocks)}</td>
              <td class="r hide-m">{p.avgMatchRate !== null && p.avgMatchRate !== undefined ? pct(p.avgMatchRate, 1) : '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function poolShareRows(pools: PoolsStats, n = 8) {
  const total = pools.blockCount || 1;
  const top = pools.pools.slice(0, n - 1);
  const rest = pools.pools.slice(n - 1).reduce((s, p) => s + p.blockCount, 0);
  const rows = top.map((p, i) => ({ name: <a href={`/mining/pool/${p.slug}`}>{p.name}</a>, pct: (p.blockCount / total) * 100, color: POOL_COLORS[i] }));
  if (rest) rows.push({ name: <span class="muted">Other</span>, pct: (rest / total) * 100, color: POOL_COLORS[n - 1] });
  return rows;
}

const diffLine = (pts: [number, number][], until: number): Series => {
  const x = pts.map((p) => p[0]);
  const y: (number | null)[] = pts.map((p) => p[1]);
  if (pts.length && until > x[x.length - 1]) (x.push(until), y.push(y[y.length - 1]));
  return { x, ys: { diff: y } };
};

export function MiningPage(props: {
  diff: DiffAdj | null;
  pools: PoolsStats | null;
  hr: { hr: Series; diff: [number, number][]; currentHashrate: number; currentDifficulty: number } | null;
  reward: RewardStats | null;
  adjustments: Adjustment[];
  blocks: Block[];
  price: number;
}) {
  const r = props.reward;
  const n = r ? r.endBlock - r.startBlock + 1 : 0;
  return (
    <>
      <div class="page-h">
        <h1>Mining</h1>
        <p class="muted">Who mines {C.name}, how much work secures it, and what miners earn.</p>
      </div>
      <div class="stats">
        {props.hr ? <Stat label="Hashrate" value={hashrate(props.hr.currentHashrate)} sub="3 day estimate" /> : null}
        {props.hr ? <Stat label="Difficulty" value={compact(props.hr.currentDifficulty)} sub={num(Math.round(props.hr.currentDifficulty))} /> : null}
        {r ? <Stat label={`Miner revenue, last ${n} blocks`} value={<Amount lit={Number(r.totalReward)} />} sub={props.price ? `$${num(Math.round((Number(r.totalReward) / LITOSHI) * props.price))}` : undefined} /> : null}
        {r ? <Stat label="Fees in that time" value={<Amount lit={Number(r.totalFee)} />} sub={`${pct((Number(r.totalFee) / Number(r.totalReward)) * 100, 2)} of revenue`} /> : null}
        {r ? <Stat label="Avg fee per tx" value={`${num(Math.round(Number(r.totalFee) / Math.max(1, Number(r.totalTx))))} ${C.small}`} sub={`${num(Number(r.totalTx))} txs`} /> : null}
      </div>
      {props.diff ? <DifficultyCard d={props.diff} /> : null}
      <div class="grid-2">
        <Card title="Mining pools, last week" right={<a href="/mining/pools">All pools →</a>}>
          {props.pools ? (
            <>
              <ShareBars rows={poolShareRows(props.pools)} />
              <p class="muted small">
                {num(props.pools.blockCount)} blocks · {props.pools.pools.length} pools · {num(props.pools.pools.reduce((s, p) => s + p.emptyBlocks, 0))} empty blocks
              </p>
            </>
          ) : (
            <Unavailable what="Pool ranking" />
          )}
        </Card>
        <Card title="Hashrate, 3 months" right={<a href="/graphs/hashrate">More →</a>}>
          {props.hr ? <TimeChart s={props.hr.hr} lines={[{ key: 'hashrate', name: 'Hashrate', color: 's1' }]} fmt={hashrate} height={200} label="Network hashrate" /> : <Unavailable what="Hashrate" />}
        </Card>
      </div>
      <div class="grid-2">
        <Card title="Latest blocks" right={<a href="/blocks">All blocks →</a>}>
          <MinedBlocks blocks={props.blocks.slice(0, 10)} />
        </Card>
        <Card title="Difficulty adjustments" right={<a href="/graphs/difficulty">Chart →</a>}>
          <AdjustmentsTable rows={props.adjustments.slice(0, 10)} />
        </Card>
      </div>
      <Card title="More mining graphs">
        <p class="graph-links">
          {GRAPHS.filter((g) => g.group === 'Mining').map((g) => (
            <a class="chip" href={`/graphs/${g.id}`}>
              {g.name}
            </a>
          ))}
        </p>
      </Card>
    </>
  );
}

export function MinedBlocks(props: { blocks: Block[] }) {
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Height</th>
            <th>Pool</th>
            <th>Mined</th>
            <th class="r">Reward</th>
            <th class="r hide-s">Txs</th>
          </tr>
        </thead>
        <tbody>
          {props.blocks.map((b) => (
            <tr>
              <td>
                <a href={`/block/${b.height}`}>{num(b.height)}</a>
              </td>
              <td>
                <PoolLink b={b} />
              </td>
              <td>
                <Time ts={b.timestamp} />
              </td>
              <td class="r">{b.extras?.reward !== undefined ? <Amount lit={b.extras.reward} unit={false} dp={4} /> : ''}</td>
              <td class="r hide-s">{num(b.tx_count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AdjustmentsTable(props: { rows: Adjustment[] }) {
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Height</th>
            <th>Date</th>
            <th class="r">Difficulty</th>
            <th class="r">Change</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map(([t, h, d, ratio]) => (
            <tr>
              <td>
                <a href={`/block/${h}`}>{num(h)}</a>
              </td>
              <td>{date(t).slice(0, 10)}</td>
              <td class="r">{compact(d)}</td>
              <td class={`r ${ratio >= 1 ? 'pos' : 'neg'}`}>{signed((ratio - 1) * 100)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PoolsPage(props: { pools: PoolsStats | null; range: string }) {
  const p = props.pools;
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          <a href="/mining">Mining</a>
        </div>
        <h1>Mining pools</h1>
        <p class="muted">Pools are identified from coinbase tags and payout addresses. Hashrate is estimated from each pool's share of blocks.</p>
      </div>
      <div class="tabs-row">
        <RangeTabs ranges={MINING_RANGES} on={props.range} href={(r) => `/mining/pools?range=${r}`} names={RANGE_NAMES} />
      </div>
      {p ? (
        <>
          <div class="stats">
            <Stat label="Blocks" value={num(p.blockCount)} sub={`in ${RANGE_NAMES[props.range]}`} />
            <Stat label="Est. hashrate" value={hashrate(p.lastEstimatedHashrate)} />
            <Stat label="Pools" value={num(p.pools.length)} />
            <Stat label="Empty blocks" value={num(p.pools.reduce((s, x) => s + x.emptyBlocks, 0))} />
            <Stat label="Top 3 share" value={pct((p.pools.slice(0, 3).reduce((s, x) => s + x.blockCount, 0) / (p.blockCount || 1)) * 100, 1)} />
          </div>
          <div class="grid-main">
            <Card title="Ranking">
              <PoolTable pools={p} range={props.range} />
            </Card>
            <Card title="Share of blocks" cls="sticky">
              <ShareBars rows={poolShareRows(p)} />
              <p class="small">
                <a href="/graphs/dominance">Pool dominance over time →</a>
              </p>
            </Card>
          </div>
        </>
      ) : (
        <Unavailable what="Pool ranking" />
      )}
    </>
  );
}

export function PoolPage(props: { d: PoolDetail; hr: Series | null; blocks: Block[]; before: number | null; labels: Map<string, Label[]>; price: number }) {
  const d = props.d;
  const last = props.blocks[props.blocks.length - 1];
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          <a href="/mining/pools">Mining pools</a>
        </div>
        <h1>{d.pool.name}</h1>
        {d.pool.link ? (
          <p class="small">
            <a href={d.pool.link} rel="nofollow noopener" target="_blank">
              {d.pool.link.replace(/^https?:\/\//, '')} ↗
            </a>
          </p>
        ) : null}
      </div>
      <div class="stats">
        <Stat label="Est. hashrate" value={hashrate(d.estimatedHashrate)} sub={`${pct(d.blockShare['1w'] * 100, 1)} of the network (1w)`} />
        <Stat label="Blocks 24h" value={num(d.blockCount['24h'])} sub={pct(d.blockShare['24h'] * 100, 1)} />
        <Stat label="Blocks 1w" value={num(d.blockCount['1w'])} sub={pct(d.blockShare['1w'] * 100, 1)} />
        <Stat label="Blocks all time" value={num(d.blockCount.all)} sub={pct(d.blockShare.all * 100, 1)} />
        {d.avgBlockHealth !== null ? <Stat label="Avg block health" value={pct(d.avgBlockHealth, 1)} sub="how closely blocks match the expected template" /> : null}
        <Stat label="Total reward" value={`${compactLtc(Number(d.totalReward))} ${C.ticker}`} sub={props.price ? `$${compact((Number(d.totalReward) / LITOSHI) * props.price)} today` : undefined} />
      </div>
      <Card title="Hashrate and share">
        {props.hr ? (
          <div class="grid-2 tight">
            <TimeChart s={props.hr} lines={[{ key: 'hashrate', name: 'Hashrate', color: 's1' }]} fmt={hashrate} height={180} label="Pool hashrate" />
            <TimeChart s={props.hr} lines={[{ key: 'share', name: 'Share', color: 's2' }]} zero fmt={(v) => pct(v, 1)} height={180} label="Pool share of hashrate" />
          </div>
        ) : (
          <Unavailable what="Pool history" />
        )}
      </Card>
      <div class="grid-main">
        <Card title="Blocks mined">
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Height</th>
                  <th>Mined</th>
                  <th class="r">Reward</th>
                  <th class="r hide-s">Fees</th>
                  <th class="r hide-s">Txs</th>
                  <th class="r hide-m">Size</th>
                  <th class="r hide-m">Health</th>
                </tr>
              </thead>
              <tbody>
                {props.blocks.map((b) => (
                  <tr>
                    <td>
                      <a href={`/block/${b.height}`}>{num(b.height)}</a>
                    </td>
                    <td>
                      <Time ts={b.timestamp} />
                    </td>
                    <td class="r">{b.extras?.reward !== undefined ? <Amount lit={b.extras.reward} unit={false} dp={4} /> : ''}</td>
                    <td class="r hide-s">{b.extras?.totalFees !== undefined ? <Amount lit={b.extras.totalFees} unit={false} dp={5} /> : ''}</td>
                    <td class="r hide-s">{num(b.tx_count)}</td>
                    <td class="r hide-m">{bytes(b.size)}</td>
                    <td class="r hide-m">{(b.extras as any)?.matchRate !== undefined && (b.extras as any)?.matchRate !== null ? pct((b.extras as any).matchRate, 0) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <nav class="pager">
            {props.before !== null ? <a href={`/mining/pool/${d.pool.slug}`}>← Latest</a> : null}
            {last && props.blocks.length >= 10 ? <a href={`/mining/pool/${d.pool.slug}?before=${last.height}`}>Older →</a> : null}
          </nav>
        </Card>
        <div>
          <Card title="Identified by">
            <h3 class="small muted">Payout addresses</h3>
            {d.pool.addresses.length ? (
              <ul class="list">
                {d.pool.addresses.map((a) => (
                  <li>
                    <Addr address={a} labels={props.labels} short />
                  </li>
                ))}
              </ul>
            ) : (
              <p class="muted small">None published.</p>
            )}
            <h3 class="small muted">Coinbase tags</h3>
            <p class="chips">
              {d.pool.regexes.length ? d.pool.regexes.map((r) => <code class="chip">{r}</code>) : <span class="muted small">None</span>}
            </p>
            <p class="muted small">Pool identification comes from litecoinspace.org's pool list.</p>
          </Card>
        </div>
      </div>
    </>
  );
}

// ---------- graphs ----------

export const GRAPHS = [
  { id: 'hashrate', name: 'Hashrate', group: 'Mining', ranges: HASH_RANGES, dflt: '1y' },
  { id: 'difficulty', name: 'Difficulty', group: 'Mining', ranges: HASH_RANGES, dflt: '1y' },
  { id: 'dominance', name: 'Pool dominance', group: 'Mining', ranges: HASH_RANGES, dflt: '1y' },
  { id: 'fees', name: 'Block fees', group: 'Mining', ranges: MINING_RANGES, dflt: '1m' },
  { id: 'rewards', name: 'Block rewards', group: 'Mining', ranges: MINING_RANGES, dflt: '1y' },
  { id: 'fee-rates', name: 'Block fee rates', group: 'Mining', ranges: MINING_RANGES, dflt: '1m' },
  { id: 'sizes', name: 'Block sizes', group: 'Mining', ranges: MINING_RANGES, dflt: '1m' },
  { id: 'health', name: 'Block health', group: 'Mining', ranges: MINING_RANGES, dflt: '1m' },
  { id: 'mempool', name: 'Mempool by fee rate', group: 'Mempool', ranges: STAT_RANGES, dflt: '24h' },
  { id: 'txrate', name: 'Incoming tx rate', group: 'Mempool', ranges: STAT_RANGES, dflt: '24h' },
] as const;
export type GraphId = (typeof GRAPHS)[number]['id'];

export const GRAPH_TEXT: Record<GraphId, string> = {
  hashrate: 'Estimated total hashing power securing the network, averaged per day.',
  difficulty: `Mining difficulty. It retargets every 2,016 blocks to keep blocks near ${C.blockSeconds / 60} minutes apart.`,
  dominance: 'Share of hashrate by pool over time. The 7 largest pools in the range are shown; the rest are grouped as Other.',
  fees: 'Average total fees per block.',
  rewards: 'Average miner reward per block: the block subsidy plus fees. Steps mark halvings.',
  'fee-rates': 'Fee rates paid inside mined blocks, as percentiles of each block.',
  sizes: 'Average block size on disk and virtual size (weight / 4).',
  health: 'How closely mined blocks match the block the mempool predicted (100% = identical).',
  mempool: 'Pending transaction volume, stacked by fee rate band.',
  txrate: 'Rate of new transactions entering the mempool, in virtual bytes per second.',
};

/** Per-chart SEO copy: a unique title, meta description and an explainer under each chart. */
export const GRAPH_SEO: Record<GraphId, { title: string; description: string; about: string[] }> = {
  hashrate: {
    title: 'Litecoin Hashrate Chart: Network Hash Rate History',
    description: 'Litecoin network hashrate history, estimated from block times and difficulty: daily averages over ranges up to all time.',
    about: [
      'Hashrate is the number of Scrypt hashes per second that miners point at Litecoin. Nobody reports it directly: it is estimated from how fast blocks arrive at the current difficulty, so short ranges are noisy and daily averages are the useful line.',
      'A rising hashrate means more machines are securing the chain and attacks cost more. Because Dogecoin and the smaller Scrypt coins are merge-mined with Litecoin, most of this hashrate also secures those chains at the same time.',
    ],
  },
  difficulty: {
    title: 'Litecoin Difficulty Chart and Adjustment History',
    description: 'Litecoin mining difficulty over time with every retarget: how much each 2,016-block adjustment moved difficulty and when the next one is due.',
    about: [
      'Difficulty sets how hard it is to find a valid block. Litecoin retargets every 2,016 blocks (about 3.5 days at 2.5 minutes per block) so that blocks keep arriving near the 2.5 minute target whatever the hashrate does.',
      'Each step on the chart is one retarget. The table lists the most recent adjustments with their size; a positive change means blocks came faster than target over the last period because hashrate grew.',
    ],
  },
  dominance: {
    title: 'Litecoin Mining Pool Dominance Over Time',
    description: 'Share of Litecoin blocks found by each mining pool over time, so you can see how concentrated Litecoin hashrate is and how it shifts between pools.',
    about: [
      'Each band is one pool share of the blocks found in the period, identified from coinbase tags and payout addresses. The seven largest pools in the range are shown and the rest are grouped as Other.',
      'Pool share is a proxy for hashrate concentration. A pool above 50% could in principle reorganize recent blocks, so watching this chart is the simplest decentralization check for Litecoin and every chain merge-mined with it.',
    ],
  },
  fees: {
    title: 'Litecoin Block Fees Chart: Total Fees per Block',
    description: 'Average total transaction fees paid per Litecoin block over time, in LTC, showing how much of miner income comes from fees rather than the block subsidy.',
    about: [
      'Every Litecoin block pays its miner the block subsidy plus the fees of the transactions inside it. This chart shows the fee part, averaged per block, so spikes mark periods of heavy demand for block space.',
      'Fees matter more after each halving, because the subsidy shrinks while fees do not. Compare this chart with block rewards to see the share of miner revenue that fees make up.',
    ],
  },
  rewards: {
    title: 'Litecoin Block Rewards Chart: Subsidy and Fees per Block',
    description: 'Average Litecoin miner reward per block (subsidy plus fees) over time. The steps are the halvings at blocks 840,000, 1,680,000 and 2,520,000.',
    about: [
      'The block reward is the new coins a miner may create (the subsidy) plus fees. Litecoin started at 50 LTC per block and halves the subsidy every 840,000 blocks: 25 LTC from block 840,000, 12.5 LTC from 1,680,000 and 6.25 LTC from 2,520,000.',
      'The next halving, to 3.125 LTC, happens at block 3,360,000. The supply approaches 84 million LTC but never quite reaches it.',
    ],
  },
  'fee-rates': {
    title: 'Litecoin Fee Rates Chart: litoshi per vByte in Mined Blocks',
    description: 'Fee rates actually paid in mined Litecoin blocks, as percentiles in litoshi per virtual byte, to see what it took to get confirmed over time.',
    about: [
      'Fee rate is the fee divided by the transaction virtual size (vbytes), the number miners sort by when they fill a block. Each line is a percentile of the rates paid inside the blocks of the period.',
      'The lowest percentile shows the cheapest fee that still got in. When it sits at the minimum relay fee (1 litoshi per vbyte in Litecoin Core), blocks had spare room and any standard fee confirmed in the next block.',
    ],
  },
  sizes: {
    title: 'Litecoin Block Size Chart: Size and Weight per Block',
    description: 'Average Litecoin block size on disk and virtual size (weight / 4) over time, a direct measure of how full Litecoin blocks are.',
    about: [
      'Since SegWit activated on Litecoin in 2017, block capacity is measured in weight units: up to 4 million per block, or 1 million virtual bytes. Size on disk can exceed 1 MB because witness data counts at a quarter of its bytes.',
      'MWEB data travels in a separate extension block, so peg-ins and private MWEB transfers do not crowd out regular transactions here.',
    ],
  },
  health: {
    title: 'Litecoin Block Health: Mined vs Expected Blocks',
    description: 'How closely each mined Litecoin block matched the block the mempool predicted, as a percentage. Low scores flag missing or unexpected transactions.',
    about: [
      'Block health compares each mined block with the template a node would have built from its own mempool at that moment. 100% means the miner included exactly the expected transactions.',
      'Small dips are normal (propagation delays, transactions a pool accelerated). Repeated low scores from one pool can mean it filters transactions or mines from a stale template.',
    ],
  },
  mempool: {
    title: 'Litecoin Mempool Chart: Pending Transactions by Fee Rate',
    description: 'Size of the Litecoin mempool over time, stacked by fee rate band, showing backlogs of unconfirmed transactions and what fee clears them.',
    about: [
      'The mempool holds valid transactions waiting for a block. Each colored band is the virtual size waiting at a fee rate range, so a tall chart means a backlog and the top bands show who pays to jump the queue.',
      'At about one 1 million vbyte block every 2.5 minutes, a mempool under a few million vbytes clears within a few blocks.',
    ],
  },
  txrate: {
    title: 'Litecoin Transaction Rate Chart: Incoming vBytes per Second',
    description: 'The rate of new transactions entering the Litecoin mempool, in virtual bytes per second, compared with the rate blocks can clear.',
    about: [
      'This is demand for block space in real time. Litecoin clears about 6,667 vbytes per second on average (1 million vbytes every 150 seconds); when incoming stays above that line the mempool grows.',
      'Short bursts above the line are common around exchange withdrawal batches and are cleared by the next blocks.',
    ],
  },
};

export function GraphsPage(props: { chart: GraphId; range: string; body: Child }) {
  const g = GRAPHS.find((x) => x.id === props.chart)!;
  const seo = GRAPH_SEO[g.id];
  return (
    <>
      <div class="page-h">
        <h1>{seo.title.split(':')[0]}</h1>
        <p class="muted">{seo.description}</p>
      </div>
      <nav class="tabs graph-tabs" aria-label="Charts">
        <a href="/graphs">All charts</a>
        {GRAPHS.map((x) => (
          <a href={`/graphs/${x.id}`} class={x.id === g.id ? 'on' : ''}>
            {x.name}
          </a>
        ))}
      </nav>
      <Card title={g.name} right={<RangeTabs ranges={g.ranges} on={props.range} href={(r) => (r === g.dflt ? `/graphs/${g.id}` : `/graphs/${g.id}?range=${r}`)} names={RANGE_NAMES} />}>
        <p class="muted small">{GRAPH_TEXT[g.id]}</p>
        {props.body}
      </Card>
      <Card title="About this chart">
        {seo.about.map((t) => (
          <p>{t}</p>
        ))}
        <p class="muted small">
          Related: <a href="/mining">Mining overview</a> · <a href="/mempool">Mempool and fees</a> · <a href="/learn">Litecoin guides</a>
        </p>
      </Card>
      <p class="muted small">Source: litecoinspace.org. Long ranges are averaged so the charts stay fast; hover for exact values.</p>
    </>
  );
}

/** /graphs: every chart with what it shows. */
export function GraphsIndexPage() {
  const groups = [...new Set(GRAPHS.map((g) => g.group))];
  return (
    <>
      <div class="page-h">
        <h1>{C.name} charts</h1>
        <p class="muted">Network history for {C.name}: hashrate, difficulty, pools, fees, block space and the mempool, over ranges from hours to years.</p>
      </div>
      {groups.map((grp) => (
        <Card title={grp}>
          <ul class="chart-index">
            {GRAPHS.filter((g) => g.group === grp).map((g) => (
              <li>
                <a href={`/graphs/${g.id}`}>
                  <b>{g.name}</b>
                </a>
                <span class="muted small">{GRAPH_SEO[g.id].description}</span>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </>
  );
}

export function graphBody(id: GraphId, data: any): Child {
  if (!data) return <Unavailable what="This chart" />;
  const H = 320;
  const lit = (v: number) => `${compactLtc(v)} ${C.ticker}`;
  switch (id) {
    case 'hashrate':
      return <TimeChart s={data.hr} lines={[{ key: 'hashrate', name: 'Hashrate', color: 's1' }]} fmt={hashrate} height={H} label="Hashrate" />;
    case 'difficulty':
      return (
        <>
          <TimeChart s={diffLine(data.diff, data.hr.x[data.hr.x.length - 1] ?? 0)} lines={[{ key: 'diff', name: 'Difficulty', color: 's1' }]} step fmt={(v) => compact(v)} height={H} label="Difficulty" />
          <h3 class="spaced">Recent adjustments</h3>
          <AdjustmentsTable rows={(data.adjustments ?? []).slice(0, 20)} />
        </>
      );
    case 'dominance': {
      const keys = Object.keys(data.ys);
      return <TimeChart s={data} lines={keys.map((k, i) => ({ key: k, name: k, color: POOL_COLORS[i] }))} stacked max={100} fmt={(v) => pct(v, 1)} height={H} label="Pool dominance" />;
    }
    case 'fees':
      return <TimeChart s={data} lines={[{ key: 'fees', name: 'Avg fees', color: 's1' }]} zero fmt={lit} height={H} label="Block fees" />;
    case 'rewards':
      return <TimeChart s={data} lines={[{ key: 'rewards', name: 'Avg reward', color: 's1' }]} zero fmt={lit} height={H} label="Block rewards" />;
    case 'fee-rates':
      return (
        <TimeChart
          s={data}
          lines={[
            { key: 'p10', name: '10th percentile', color: 'q2' },
            { key: 'p25', name: '25th', color: 'q4' },
            { key: 'p50', name: 'Median', color: 'q6' },
            { key: 'p75', name: '75th', color: 'q8' },
            { key: 'p90', name: '90th', color: 'q9' },
          ]}
          zero
          fmt={(v) => `${rate(v)} ${unit()}`}
          height={H}
          label="Block fee rates"
        />
      );
    case 'sizes':
      return (
        <TimeChart
          s={data}
          lines={[
            { key: 'size', name: 'Size', color: 's1' },
            { key: 'vsize', name: 'Virtual size', color: 's2' },
          ]}
          zero
          fmt={(v) => bytes(Math.round(v))}
          height={H}
          label="Block sizes"
        />
      );
    case 'health':
      return <TimeChart s={data} lines={[{ key: 'health', name: 'Health', color: 's1' }]} fmt={(v) => pct(v, 1)} height={H} label="Block health" />;
    case 'mempool':
      return <TimeChart s={data.vsize} lines={bandLines()} stacked fmt={(v) => bytes(Math.round(v)) + 'v'} height={H} label="Mempool by fee rate" />;
    case 'txrate':
      return <TimeChart s={data.rate} lines={[{ key: 'rate', name: 'vB/s', color: 's1' }]} zero fmt={(v) => `${Math.round(v)} vB/s`} height={H} label="Incoming tx rate" />;
  }
}

// ---------- block extras ----------

const DIST_EDGES = [0, 1, 2, 3, 5, 10, 20, 50, 100, 500];
export function BlockFeesSection(props: { b: Block; summary: BlockTxSummary[] | null; audit: AuditSummary | null; labels: Map<string, Label[]> }) {
  const b = props.b;
  const x: any = b.extras ?? {};
  const fr: number[] = x.feeRange ?? [];
  const txs = (props.summary ?? []).filter((t, i) => i > 0 || t.fee > 0); // drop the coinbase
  const bins = DIST_EDGES.map((lo, i) => {
    const hi = DIST_EDGES[i + 1];
    const inBin = txs.filter((t) => t.rate >= lo && (hi === undefined || t.rate < hi));
    return { label: hi === undefined ? `${lo}+` : `${lo}`, value: inBin.length, title: `${hi === undefined ? `${lo}+` : `${lo}-${hi}`} ${unit()}: ${inBin.length} txs, ${bytes(inBin.reduce((s, t) => s + t.vsize, 0))}v` };
  });
  const a = props.audit;
  const subsidy = x.reward !== undefined && x.totalFees !== undefined ? x.reward - x.totalFees : null;
  const tag = x.coinbaseSignatureAscii ? tagText(x.coinbaseSignatureAscii) : '';
  return (
    <>
      <div class="stats">
        {fr.length ? <Stat label="Median fee rate" value={`~${rate(x.medianFee || fr[3] || 0)} ${unit()}`} sub={`span ${rate(fr[0])} - ${rate(fr[fr.length - 1])}`} /> : null}
        {x.avgFeeRate !== undefined ? <Stat label="Avg fee rate" value={`${rate(x.avgFeeRate)} ${unit()}`} sub={`avg fee ${num(x.avgFee ?? 0)} ${C.small}`} /> : null}
        {x.virtualSize !== undefined ? <Stat label="Virtual size" value={bytes(Math.round(x.virtualSize)) + 'v'} sub={`${pct((x.virtualSize / 1_000_000) * 100, 1)} full`} /> : null}
        {x.matchRate !== undefined && x.matchRate !== null ? (
          <Stat label="Health" value={pct(x.matchRate, 1)} sub={x.expectedFees ? <>expected fees <Amount lit={x.expectedFees} unit={false} /></> : 'match with the predicted block'} />
        ) : null}
      </div>
      <div class="grid-2">
        <Card title="Fee rates in this block">
          {txs.length ? (
            <>
              <Histogram bins={bins} />
              <p class="muted small">Transactions by fee rate ({unit()}). Hover a bar for details.</p>
            </>
          ) : (
            <p class="muted small">Only the coinbase.</p>
          )}
        </Card>
        <Card title="Block details">
          <dl class="kv">
            {subsidy !== null ? (
              <>
                <dt>Subsidy</dt>
                <dd>
                  <Amount lit={subsidy} /> + fees <Amount lit={x.totalFees} />
                </dd>
              </>
            ) : null}
            {tag ? (
              <>
                <dt>Coinbase text</dt>
                <dd class="mono small">{tag}</dd>
              </>
            ) : null}
            <dt>Inputs / outputs</dt>
            <dd>
              {num(x.totalInputs ?? 0)} / {num(x.totalOutputs ?? 0)}
            </dd>
            <dt>UTXO set change</dt>
            <dd>{x.utxoSetChange !== undefined ? (x.utxoSetChange > 0 ? '+' : '') + num(x.utxoSetChange) : '-'}</dd>
            <dt>SegWit txs</dt>
            <dd>
              {num(x.segwitTotalTxs ?? 0)} of {num(b.tx_count)} ({pct(((x.segwitTotalTxs ?? 0) / Math.max(1, b.tx_count)) * 100, 0)})
            </dd>
            <dt>Avg tx size</dt>
            <dd>{x.avgTxSize !== undefined ? `${num(Math.round(x.avgTxSize))} B` : '-'}</dd>
            <dt>First seen</dt>
            <dd>{x.firstSeen ? date(x.firstSeen) : '-'}</dd>
            <dt>Median time</dt>
            <dd>{date(b.mediantime)}</dd>
            {x.coinbaseAddresses?.length ? (
              <>
                <dt>Paid to</dt>
                <dd>
                  {x.coinbaseAddresses.map((ad: string) => (
                    <Addr address={ad} labels={props.labels} short />
                  ))}
                </dd>
              </>
            ) : null}
          </dl>
        </Card>
      </div>
      {a && (a.missingTxs?.length || a.addedTxs?.length) ? (
        <Card title="Block audit" right={<span class="muted small">mined block vs the block the mempool predicted</span>}>
          <div class="mini-stats">
            <div>
              <div class="big">{num(a.missingTxs?.length ?? 0)}</div>
              <div class="muted small">expected but left out</div>
            </div>
            <div>
              <div class="big">{num(a.addedTxs?.length ?? 0)}</div>
              <div class="muted small">included but not expected</div>
            </div>
            <div>
              <div class="big">{num(a.freshTxs?.length ?? 0)}</div>
              <div class="muted small">too new to expect</div>
            </div>
            <div>
              <div class="big">{num(a.fullrbfTxs?.length ?? 0)}</div>
              <div class="muted small">full RBF</div>
            </div>
          </div>
          <div class="grid-2 tight">
            <AuditList title="Left out" ids={a.missingTxs ?? []} />
            <AuditList title="Added" ids={a.addedTxs ?? []} />
          </div>
        </Card>
      ) : null}
    </>
  );
}

const AuditList = (p: { title: string; ids: string[] }) =>
  p.ids.length ? (
    <div>
      <h3 class="small muted">{p.title}</h3>
      <ul class="list">
        {p.ids.slice(0, 8).map((id) => (
          <li>
            <TxLink txid={id} />
          </li>
        ))}
        {p.ids.length > 8 ? <li class="muted small">and {p.ids.length - 8} more</li> : null}
      </ul>
    </div>
  ) : (
    <div />
  );

function tagText(s: string) {
  const tags = s.match(/\/[\x20-\x2e\x30-\x7e]{2,40}\//g);
  if (tags) return tags.join(' ');
  const runs = s.match(/[\x20-\x7e]{5,}/g) ?? [];
  return runs.sort((x, y) => y.length - x.length)[0]?.trim().slice(0, 40) || '';
}

// ---------- tx extras ----------

export function TxNetworkCard(props: {
  confirmed: boolean;
  feeRate: number;
  firstSeen: number | null;
  eta: { blocks: number; seconds: number } | null;
  cpfp: Cpfp | null;
  rbf: { replacements: Replacement | null; replaces: string[] | null } | null;
  txid: string;
}) {
  const c = props.cpfp;
  const eff = c?.effectiveFeePerVsize;
  const related = [...(c?.ancestors ?? []).map((t) => ({ ...t, rel: 'parent' })), ...(c?.descendants ?? []).map((t) => ({ ...t, rel: 'child' }))];
  const chain = flattenRbf(props.rbf?.replacements ?? null);
  const replacedBy = chain.length && chain[0].tx.txid !== props.txid ? chain[0].tx.txid : null;
  if (!props.firstSeen && !props.eta && !related.length && chain.length < 2 && !(props.rbf?.replaces?.length)) return null;
  return (
    <Card title="Fee and timing">
      <div class="mini-stats">
        {props.firstSeen ? (
          <div>
            <div class="big">
              <Time ts={props.firstSeen} />
            </div>
            <div class="muted small">first seen {date(props.firstSeen)}</div>
          </div>
        ) : null}
        {!props.confirmed && props.eta ? (
          <div>
            <div class="big">~{Math.round(props.eta.seconds / 60)} min</div>
            <div class="muted small">estimated wait ({props.eta.blocks === 1 ? 'next block' : `about ${props.eta.blocks} blocks`})</div>
          </div>
        ) : null}
        {eff && Math.abs(eff - props.feeRate) > 0.01 ? (
          <div>
            <div class="big">
              {rate(eff)} {unit()}
            </div>
            <div class="muted small">effective rate with related txs (CPFP)</div>
          </div>
        ) : null}
      </div>
      {replacedBy ? (
        <p class="note small">
          This transaction was replaced by <TxLink txid={replacedBy} /> (replace-by-fee).
        </p>
      ) : null}
      {related.length ? (
        <>
          <h3 class="small muted">Related transactions (CPFP)</h3>
          <ul class="list">
            {related.map((t) => (
              <li>
                <span class="chip">{t.rel}</span> <TxLink txid={t.txid} />
                <span class="muted small">
                  {rate(t.fee / (t.weight / 4))} {unit()}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {chain.length > 1 ? (
        <>
          <h3 class="small muted">Replacement history</h3>
          <ul class="list">
            {chain.map((r) => (
              <li>
                {r.tx.txid === props.txid ? <strong class="mono small">{shortHash(r.tx.txid, 8)}</strong> : <TxLink txid={r.tx.txid} />}
                <span class="muted small">
                  {rate(r.tx.rate)} {unit()} · <Time ts={Math.round(r.time)} />
                </span>
                {r.tx.mined ? <span class="chip">mined</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Card>
  );
}

function flattenRbf(r: Replacement | null): Replacement[] {
  const out: Replacement[] = [];
  const walk = (n: Replacement) => {
    out.push(n);
    n.replaces.forEach(walk);
  };
  if (r) walk(r);
  return out;
}

// ---------- broadcast ----------

export function BroadcastPage(props: { error?: string; hex?: string }) {
  return (
    <div class="narrow">
      <div class="page-h">
        <h1>Broadcast a transaction</h1>
        <p class="muted">
          Paste a signed raw transaction in hex. It is relayed to the {C.name} network through {C.id === 'ltc' ? 'litecoinspace.org' : "Nintondo's Dogecoin node API"}. Nothing is stored here. <a href="/tools/decode-tx">Decode it first</a> to check the outputs.
        </p>
      </div>
      <Card>
        <form method="post" action="/tx/push" class="label-form">
          <label>
            Raw transaction (hex)
            <textarea name="hex" rows={8} class="mono" required spellcheck={false} placeholder="0200000001...">
              {props.hex ?? ''}
            </textarea>
          </label>
          {props.error ? <p class="err">{props.error}</p> : null}
          <button class="btn" type="submit">
            Broadcast
          </button>
        </form>
      </Card>
    </div>
  );
}
