// Litecoin and Dogecoin reference pages: halving, supply, fees, converters, Dogecoin mining and
// charts, tools (raw tx decoder), rich list distribution, the daily whale archive and entity pages.
// Built from the shared design system in ui.tsx and charts.tsx.
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import { inlineScript } from '../lib/security';
import { C } from '../lib/coin';
import type { Block } from '../lib/chain';
import type { Label } from '../lib/types';
import { CATEGORIES } from '../lib/types';
import { bytes, compactLtc, date, hashrate, LITOSHI, num, shortHash, usd } from '../lib/format';
import { DOGE_ERAS, fmtAmount, fmtUsd, LTC_HALVING_INTERVAL, LTC_MAX_SUPPLY, type Halving } from '../lib/econ';
import type { DailyRow, PoolTotal } from '../lib/daily';
import { entityName, KINDS, whaleMin, type WhaleDay, type WhaleRow } from '../lib/whales';
import { coinStr, type DecodedTx } from '../lib/txdecode';
import { Amount, Card, LabelChip, LineChart, StatTile, Time, Usd } from './ui';
import { RangeTabs, ShareBars, TimeChart } from './charts';
import { WhaleTable } from './whales';

const tk = () => C.ticker;
const unitName = () => (C.id === 'ltc' ? 'litoshi' : 'koinu');

// ---------- shared bits ----------

export type Faq = [string, string];

export function faqLd(items: Faq[]) {
  return { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) };
}

function FaqCard(props: { items: Faq[]; title?: string }) {
  return (
    <Card title={props.title ?? 'Questions'} cls="faq">
      {props.items.map(([q, a]) => (
        <details class="faq-q">
          <summary>{q}</summary>
          <p>{a}</p>
        </details>
      ))}
    </Card>
  );
}

function PageHead(props: { kicker?: Child; title: Child; lead?: Child; links?: Child }) {
  return (
    <div class="page-h">
      {props.kicker ? <div class="kicker">{props.kicker}</div> : null}
      <h1>{props.title}</h1>
      {props.lead ? <p class="lead">{props.lead}</p> : null}
      {props.links ? <p class="small">{props.links}</p> : null}
    </div>
  );
}

const fmtDate = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
const coins = (v: number, d = 2) => v.toLocaleString('en-US', { maximumFractionDigits: d });
const pctStr = (v: number, d = 2) => `${v.toFixed(d)}%`;

/** Daily series from stats_daily rows (skips nulls). */
function dailySeries(rows: DailyRow[], f: (r: DailyRow) => number | null): [number, number][] {
  const out: [number, number][] = [];
  for (const r of rows) {
    const v = f(r);
    if (v !== null && Number.isFinite(v)) out.push([Date.parse(r.day + 'T00:00:00Z') / 1000, v]);
  }
  return out;
}

function Countdown(props: { eta: number }) {
  const eta = Math.floor(props.eta);
  const s = Math.max(0, eta - Math.floor(Date.now() / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const cell = (v: number, l: string, k: string) => (
    <div class="cd-cell">
      <span class="cd-v" data-cd={k}>
        {String(v).padStart(k === 'd' ? 1 : 2, '0')}
      </span>
      <span class="cd-l">{l}</span>
    </div>
  );
  return (
    <div class="countdown" data-countdown={eta} role="timer" aria-label={`About ${d} days ${h} hours to go`}>
      {cell(d, 'days', 'd')}
      {cell(h, 'hours', 'h')}
      {cell(m, 'minutes', 'm')}
      {cell(sec, 'seconds', 's')}
    </div>
  );
}

// ---------- halving: Litecoin ----------

export interface LtcHalvingData {
  tip: number;
  tipTime: number;
  avgSeconds: number; // measured over the window
  window: number; // blocks in the average
  next: Halving;
  eta: number;
  etaTarget: number; // ETA at the 150 s target
  eras: (Halving & { time: number | null; projected: boolean })[];
  supply: number; // litoshi issued at the tip
  price: number;
}

export function LtcHalvingPage(props: { d: LtcHalvingData; faq: Faq[] }) {
  const d = props.d;
  const left = d.next.height - d.tip;
  const era = Math.floor(d.tip / LTC_HALVING_INTERVAL);
  const progress = ((d.tip - era * LTC_HALVING_INTERVAL) / LTC_HALVING_INTERVAL) * 100;
  const cur = d.eras[era];
  const pts: [number, number][] = d.eras.filter((e) => e.time).map((e) => [e.time!, e.supplyAt / LITOSHI]);
  pts.push([d.tipTime, d.supply / LITOSHI]);
  pts.sort((a, b) => a[0] - b[0]);
  return (
    <>
      <PageHead
        kicker="Litecoin halving"
        title="Litecoin halving countdown"
        lead={
          <>
            The next Litecoin halving is at block {num(d.next.height)}, when the block reward drops from {cur.reward / LITOSHI} to {d.next.reward / LITOSHI} LTC. At the recent pace of one block every {d.avgSeconds.toFixed(1)} seconds that is about <b>{fmtDate(d.eta)}</b>.
          </>
        }
        links={
          <>
            <a href="/supply">Litecoin supply</a> · <a href="/mining">Mining</a> · <a href="/convert">LTC to USD</a>
          </>
        }
      />
      <section class="card halving-hero">
        <Countdown eta={d.eta} />
        <div class="progress" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Progress through the current reward era">
          <i style={`width:${progress.toFixed(2)}%`} />
        </div>
        <p class="small muted">
          {num(left)} blocks to go · {progress.toFixed(1)}% of the way through halving era {era + 1} (blocks {num(era * LTC_HALVING_INTERVAL)} to {num(d.next.height - 1)}).
        </p>
      </section>
      <div class="tiles">
        <StatTile label="Current block" value={num(d.tip)} sub={<Time ts={d.tipTime} />} href={`/block/${d.tip}`} />
        <StatTile label="Blocks remaining" value={num(left)} sub={`halving at ${num(d.next.height)}`} />
        <StatTile label="Estimated date" value={fmtDate(d.eta)} sub={`${d.avgSeconds.toFixed(1)} s per block over the last ${num(d.window)} blocks`} />
        <StatTile label="At the 150 s target" value={fmtDate(d.etaTarget)} sub="if blocks arrive exactly on schedule" />
        <StatTile label="Reward now" value={`${cur.reward / LITOSHI} LTC`} sub={d.price ? `${fmtUsd((cur.reward / LITOSHI) * d.price)} per block` : 'per block'} />
        <StatTile label="Reward after" value={`${d.next.reward / LITOSHI} LTC`} sub={`daily issuance falls from ${num(Math.round((86400 / 150) * (cur.reward / LITOSHI)))} to ${num(Math.round((86400 / 150) * (d.next.reward / LITOSHI)))} LTC`} />
      </div>
      <div class="grid-2">
        <Card title="Supply issued">
          <p class="big">
            {coins(d.supply / LITOSHI, 0)} <span class="small muted">of {coins(LTC_MAX_SUPPLY / LITOSHI, 0)} LTC</span>
          </p>
          <div class="progress" aria-hidden="true">
            <i style={`width:${((d.supply / LTC_MAX_SUPPLY) * 100).toFixed(2)}%`} />
          </div>
          <p class="small muted">
            {pctStr((d.supply / LTC_MAX_SUPPLY) * 100)} of all Litecoin that will ever exist has been mined. Computed from the subsidy schedule at block {num(d.tip)}: the genesis reward cannot be spent and is left out, as consensus does.
          </p>
        </Card>
        <Card title="Supply over time">
          <LineChart points={pts} height={180} fmt={(v) => (v ? `${compactLtc(v * LITOSHI)} LTC` : '0')} label="LTC issued" />
          <p class="small muted">Issued supply at each halving and today. Past points use real block times.</p>
        </Card>
      </div>
      <Card title="Reward schedule">
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Halving</th>
                <th class="r">Block</th>
                <th>Date</th>
                <th class="r">Reward (LTC)</th>
                <th class="r hide-s">Issued before it</th>
                <th class="r hide-s">% of max</th>
              </tr>
            </thead>
            <tbody>
              {d.eras.map((e) => (
                <tr class={e.n === era + 1 ? 'row-next' : ''}>
                  <td>{e.n === 0 ? 'Launch' : `${ordinal(e.n)}${e.n === era + 1 ? ' (next)' : ''}`}</td>
                  <td class="r">{e.n === 0 ? '0' : <a href={e.projected ? undefined : `/block/${e.height}`}>{num(e.height)}</a>}</td>
                  <td>{e.time ? (e.projected ? <span class="muted">about {fmtDate(e.time)}</span> : fmtDate(e.time)) : <span class="muted">unknown</span>}</td>
                  <td class="r">{fmtAmount(e.reward / LITOSHI)}</td>
                  <td class="r hide-s">{coins(e.supplyAt / LITOSHI, 0)}</td>
                  <td class="r hide-s">{pctStr((e.supplyAt / LTC_MAX_SUPPLY) * 100)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="small muted">
          Rule from Litecoin Core: the subsidy starts at 50 LTC and is cut in half (a binary right shift of the litoshi amount) every {num(LTC_HALVING_INTERVAL)} blocks. Past dates are the real block times; future dates assume 150 second blocks from the estimate above. The reward reaches zero after 33 halvings, around the year {new Date((d.tipTime + (33 * LTC_HALVING_INTERVAL - d.tip) * 150) * 1000).getUTCFullYear()}.
        </p>
      </Card>
      <FaqCard items={props.faq} />
    </>
  );
}

/** 1000 -> 1K, 2500000 -> 2.5M: band edges, which are round numbers. */
function shortAmt(n: number): string {
  for (const [v, u] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) if (n >= v) return `${+(n / v).toFixed(2)}${u}`;
  return fmtAmount(n);
}

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// ---------- halving: Dogecoin ----------

export interface DogeHalvingData {
  tip: number;
  tipTime: number;
  flatTime: number | null; // block 600,000 time
  supply: number; // whole coins
  blockSeconds: number;
  perYear: number; // coins
  years: { year: number; start: number | null; end: number | null; added: number | null; inflation: number | null; projected: boolean }[];
  price: number;
}

export function DogeHalvingPage(props: { d: DogeHalvingData; faq: Faq[] }) {
  const d = props.d;
  const infl = (d.perYear / d.supply) * 100;
  return (
    <>
      <PageHead
        kicker="Dogecoin halving"
        title="Does Dogecoin have a halving?"
        lead={
          <>
            No. Dogecoin's block reward halved every 100,000 blocks in its first year, then switched to a flat <b>10,000 DOGE per block</b> at block 600,000{d.flatTime ? ` (${fmtDate(d.flatTime)})` : ''}. There are no more halvings and no supply cap: about {compactLtc(d.perYear * LITOSHI)} new DOGE are mined every year, a fixed amount that is a slowly shrinking share of the supply.
          </>
        }
        links={
          <>
            <a href="/supply">Dogecoin supply</a> · <a href="/mining">Mining</a> · <a href="/convert">DOGE to USD</a>
          </>
        }
      />
      <div class="tiles">
        <StatTile label="Block reward" value="10,000 DOGE" sub={d.price ? `${fmtUsd(10_000 * d.price)} per block` : 'per block, forever'} />
        <StatTile label="Circulating supply" value={`${compactLtc(d.supply * LITOSHI)} DOGE`} sub={`at block ${num(d.tip)}`} />
        <StatTile label="New DOGE per year" value={compactLtc(d.perYear * LITOSHI)} sub={`at ${d.blockSeconds.toFixed(1)} s per block`} />
        <StatTile label="Inflation rate" value={pctStr(infl)} sub="per year, and falling as supply grows" />
      </div>
      <Card title="Reward schedule">
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Blocks</th>
                <th class="r">Reward (DOGE)</th>
                <th class="hide-s">What changed</th>
              </tr>
            </thead>
            <tbody>
              {DOGE_ERAS.map((e) => (
                <tr class={e.to === null ? 'row-next' : ''}>
                  <td>
                    {num(e.from)} to {e.to === null ? 'now' : num(e.to)}
                  </td>
                  <td class="r">{e.reward}</td>
                  <td class="hide-s small">{e.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="small muted">From Dogecoin Core's block subsidy function: random rewards until block 144,999, then 500,000 DOGE shifted right once per 100,000 blocks, then a flat 10,000 DOGE from block 600,000.</p>
      </Card>
      <Card title="Supply growth by year">
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Year</th>
                <th class="r">Supply at start</th>
                <th class="r">Added</th>
                <th class="r">Inflation</th>
              </tr>
            </thead>
            <tbody>
              {d.years.map((y) => (
                <tr>
                  <td>
                    {y.year}
                    {y.projected ? <span class="muted small"> projected</span> : null}
                  </td>
                  <td class="r">{y.start === null ? <span class="muted">-</span> : `${coins(y.start / 1e9, 2)}B`}</td>
                  <td class="r">{y.added === null ? <span class="muted">-</span> : `${coins(y.added / 1e9, 2)}B`}</td>
                  <td class="r">{y.inflation === null ? <span class="muted">-</span> : pctStr(y.inflation)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="small muted">Past years come from the daily supply record; projected years add 10,000 DOGE per block at the measured block time. The amount added stays flat, so the percentage keeps falling: it halves roughly every time the supply doubles.</p>
      </Card>
      <FaqCard items={props.faq} />
    </>
  );
}

// ---------- supply ----------

export interface SupplyData {
  tip: number;
  supply: number; // whole coins
  max: number | null; // whole coins
  perDay: number; // coins
  perYear: number;
  blockSeconds: number;
  reward: number; // coins per block
  price: number;
  mweb: number | null; // LTC in MWEB, whole coins
  top100: number | null; // whole coins held by the top 100
  nextHalving: { height: number; eta: number; reward: number } | null;
  history: DailyRow[];
}

export function SupplyPage(props: { d: SupplyData; faq: Faq[] }) {
  const d = props.d;
  const infl = (d.perYear / d.supply) * 100;
  const hist = dailySeries(d.history, (r) => r.supply);
  return (
    <>
      <PageHead
        kicker={`${C.name} supply`}
        title={`${C.name} circulating supply`}
        lead={
          d.max ? (
            <>
              {coins(d.supply, 0)} LTC have been mined, {pctStr((d.supply / d.max) * 100)} of the {coins(d.max, 0)} LTC that will ever exist. Miners add {num(Math.round(d.perDay))} LTC a day at {d.reward} LTC per block.
            </>
          ) : (
            <>
              {coins(d.supply, 0)} DOGE are in circulation. Dogecoin has no maximum supply: miners add {num(Math.round(d.perDay))} DOGE a day at a flat 10,000 DOGE per block.
            </>
          )
        }
        links={
          <>
            <a href="/halving">{C.id === 'ltc' ? 'Halving countdown' : 'Does Dogecoin halve?'}</a> · <a href="/rich-list/distribution">Who holds it</a> · <a href="/graphs">Charts</a>
          </>
        }
      />
      <div class="tiles">
        <StatTile label="Circulating" value={`${compactLtc(d.supply * LITOSHI)} ${tk()}`} sub={d.price ? `market cap ${usd(d.supply * d.price)}` : `at block ${num(d.tip)}`} />
        {d.max ? <StatTile label="Maximum supply" value={`${compactLtc(d.max * LITOSHI)} LTC`} sub={`${pctStr((d.supply / d.max) * 100)} mined`} /> : <StatTile label="Maximum supply" value="None" sub="10,000 DOGE per block forever" />}
        <StatTile label="Issued per day" value={`${d.perDay >= 1e6 ? compactLtc(d.perDay * LITOSHI) : num(Math.round(d.perDay))} ${tk()}`} sub={d.price ? `${usd(d.perDay * d.price)} a day` : `${num(Math.round(86400 / d.blockSeconds))} blocks`} />
        <StatTile label="Inflation rate" value={pctStr(infl)} sub={`${compactLtc(d.perYear * LITOSHI)} ${tk()} a year`} />
        {d.mweb !== null ? <StatTile label="Held in MWEB" value={`${compactLtc(d.mweb * LITOSHI)} LTC`} sub={`${pctStr((d.mweb / d.supply) * 100)} of supply`} href="/mweb" /> : null}
        {d.top100 !== null ? <StatTile label="Top 100 addresses" value={pctStr((d.top100 / d.supply) * 100)} sub={`${compactLtc(d.top100 * LITOSHI)} ${tk()}`} href="/rich-list/distribution" /> : null}
      </div>
      {d.max ? (
        <Card title="Mined so far">
          <div class="progress" aria-hidden="true">
            <i style={`width:${((d.supply / d.max) * 100).toFixed(2)}%`} />
          </div>
          <p class="small muted">
            {coins(d.max - d.supply, 0)} LTC are left to mine.{' '}
            {d.nextHalving ? (
              <>
                The reward halves to {d.nextHalving.reward} LTC at block {num(d.nextHalving.height)}, about {fmtDate(d.nextHalving.eta)} (<a href="/halving">countdown</a>).
              </>
            ) : null}
          </p>
        </Card>
      ) : null}
      <Card title="Supply history">
        <LineChart points={hist} height={220} fmt={(v) => `${compactLtc(v * LITOSHI)} ${tk()}`} label={`${tk()} supply`} />
        <p class="small muted">Daily circulating supply. Source: SoChain daily series, stored by {C.id === 'ltc' ? 'LitecoinScan' : 'DogecoinScan'}; today's point comes from our own stats.</p>
      </Card>
      <Card title="How the numbers are computed">
        <dl class="kv">
          <dt>Circulating</dt>
          <dd>{C.id === 'ltc' ? 'Every block subsidy from block 1 to the tip (the genesis reward cannot be spent). Coins lost to burned or forgotten keys are still counted: no chain can tell them apart.' : 'Sum of all coinbase outputs to the tip, from our stats source. When that disagrees with the daily series by more than 2%, the last daily close plus the 10,000 DOGE per block mined since is shown instead. Lost coins are still counted.'}</dd>
          <dt>Per day</dt>
          <dd>
            {num(d.reward)} {tk()} per block × {num(Math.round(86400 / d.blockSeconds))} blocks a day ({d.blockSeconds.toFixed(1)} s average over the last 30 days; the target is {C.blockSeconds} s).
          </dd>
          <dt>Inflation</dt>
          <dd>New coins in a year divided by today's supply. Fees are not new coins and are left out.</dd>
        </dl>
      </Card>
      <FaqCard items={props.faq} />
    </>
  );
}

// ---------- fees ----------

export interface FeeTier {
  name: string;
  rate: number; // base units per vB
}

export interface FeesData {
  tiers: FeeTier[];
  price: number;
  typical: { name: string; vb: number }[];
  method: string;
  recent: { height: number; time: number; txs: number; median: number | null; p10: number | null; p90: number | null; fees: number | null }[];
  mempool: { count: number; vsize: number } | null;
  rateSeries: { x: number[]; ys: Record<string, (number | null)[]> } | null; // per-block percentiles (LTC 1 month)
  daily: DailyRow[];
}

export function FeesPage(props: { d: FeesData; faq: Faq[] }) {
  const d = props.d;
  const u = `${unitName()}/vB`;
  const cost = (rate: number, vb: number) => (rate * vb) / LITOSHI;
  const med = d.tiers.find((t) => t.name.includes('Standard')) ?? d.tiers[Math.floor(d.tiers.length / 2)];
  const feeDaily = dailySeries(d.daily, (r) => r.fees_median);
  return (
    <>
      <PageHead
        kicker={`${C.name} fees`}
        title={`${C.name} transaction fees today`}
        lead={
          med ? (
            <>
              A typical {C.name} payment ({d.typical[0].vb} vbytes) costs about <b>{coinStr(BigInt(Math.round(med.rate * d.typical[0].vb)))} {tk()}</b>
              {d.price ? <> ({fmtUsd(cost(med.rate, d.typical[0].vb) * d.price)})</> : null} at the going rate of {num(med.rate)} {u}.
            </>
          ) : (
            'Fee estimates are unavailable right now.'
          )
        }
        links={
          <>
            <a href="/mempool">Mempool</a> · <a href="/api/v1/fees">Fees API</a> · <a href="/tools/decode-tx">Decode a transaction</a>
          </>
        }
      />
      <div class="tiles">
        {d.tiers.map((t) => (
          <StatTile label={t.name} value={`${num(t.rate)} ${u}`} sub={`${coinStr(BigInt(Math.round(t.rate * d.typical[0].vb)))} ${tk()}${d.price ? ` · ${fmtUsd(cost(t.rate, d.typical[0].vb) * d.price)}` : ''}`} />
        ))}
        {d.mempool ? <StatTile label="Mempool" value={`${num(d.mempool.count)} txs`} sub={bytes(d.mempool.vsize) + ' waiting'} href="/mempool" /> : null}
      </div>
      <p class="small muted">{d.method}</p>
      <Card title="What a transaction costs">
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Transaction</th>
                <th class="r">Size</th>
                {d.tiers.map((t) => (
                  <th class="r hide-s">{t.name}</th>
                ))}
                <th class="r">USD{med ? ` (${med.name.toLowerCase()})` : ''}</th>
              </tr>
            </thead>
            <tbody>
              {d.typical.map((x) => (
                <tr>
                  <td>{x.name}</td>
                  <td class="r nowrap">{num(x.vb)} vB</td>
                  {d.tiers.map((t) => (
                    <td class="r hide-s">{coinStr(BigInt(Math.round(t.rate * x.vb)))}</td>
                  ))}
                  <td class="r">{med && d.price ? fmtUsd(cost(med.rate, x.vb) * d.price) : <span class="muted">-</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="small muted">
          Fee = rate × virtual size. Amounts in {tk()}. 1 {tk()} = 100,000,000 {unitName()}.
        </p>
      </Card>
      {d.rateSeries ? (
        <Card title="Fee rates paid per block, last month">
          <TimeChart
            s={d.rateSeries}
            lines={[
              { key: 'p10', name: '10th percentile', color: 's3' },
              { key: 'p50', name: 'Median', color: 's1' },
              { key: 'p90', name: '90th percentile', color: 's2' },
            ]}
            fmt={(v) => `${v.toFixed(v < 10 ? 1 : 0)} ${u}`}
            height={240}
            label="Fee rates"
            area={false}
          />
        </Card>
      ) : null}
      {d.recent.length ? (
        <Card title="Recent blocks">
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Block</th>
                  <th>Mined</th>
                  <th class="r">Txs</th>
                  <th class="r">Median rate</th>
                  <th class="r hide-s">10th to 90th</th>
                  <th class="r hide-s">Total fees</th>
                </tr>
              </thead>
              <tbody>
                {d.recent.map((b) => (
                  <tr>
                    <td>
                      <a href={`/block/${b.height}`}>{num(b.height)}</a>
                    </td>
                    <td>
                      <Time ts={b.time} />
                    </td>
                    <td class="r">{num(b.txs)}</td>
                    <td class="r">{b.median === null ? <span class="muted">-</span> : `${rateStr(b.median)} ${u}`}</td>
                    <td class="r hide-s">{b.p10 === null || b.p90 === null ? <span class="muted">-</span> : `${rateStr(b.p10)} to ${rateStr(b.p90)}`}</td>
                    <td class="r hide-s">{b.fees === null ? <span class="muted">-</span> : <Amount lit={b.fees} unit={false} dp={5} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
      <Card title="Median fee per transaction, by day">
        <LineChart points={feeDaily} height={220} fmt={(v) => `${v < 0.01 ? v.toFixed(6) : v.toFixed(4)} ${tk()}`} label={`Median fee (${tk()})`} />
        <p class="small muted">Median fee paid per confirmed transaction each day, in {tk()}. Source: SoChain daily series stored in our database.</p>
      </Card>
      <FaqCard items={props.faq} />
    </>
  );
}

const rateStr = (r: number) => (r >= 100 ? num(Math.round(r)) : r >= 10 ? r.toFixed(0) : r.toFixed(1));

// ---------- converter ----------

export interface ConvertData {
  price: number;
  priceAt: number;
  change24h: number | null;
  amounts: number[];
  amount?: number; // calculator input
  dir: 'to-usd' | 'to-coin';
  unit: 'coin' | 'base';
}

export function ConvertPage(props: { d: ConvertData }) {
  const d = props.d;
  const amt = d.amount ?? (d.dir === 'to-usd' ? 1 : 100);
  const coinAmt = d.dir === 'to-usd' ? (d.unit === 'base' ? amt / LITOSHI : amt) : d.price ? amt / d.price : 0;
  const usdAmt = d.dir === 'to-usd' ? coinAmt * d.price : amt;
  return (
    <>
      <PageHead
        kicker="Converter"
        title={`${tk()} to USD converter`}
        lead={
          <>
            1 {tk()} = <b>{fmtUsd(d.price)}</b> right now{d.change24h !== null ? ` (${d.change24h > 0 ? '+' : ''}${d.change24h.toFixed(2)}% in 24 hours)` : ''}. Convert {C.name} to US dollars and back, or to {unitName()}, the smallest unit (1 {tk()} = 100,000,000 {unitName()}).
          </>
        }
      />
      <Card title="Calculator">
        <form class="convert-form" method="get" action="/convert" data-convert={d.price} data-unit={unitName()}>
          <label>
            Amount
            <input type="number" name="amount" min="0" step="any" value={String(amt)} inputmode="decimal" required />
          </label>
          <label>
            Convert
            <select name="dir">
              <option value="to-usd" selected={d.dir === 'to-usd'}>
                {tk()} to USD
              </option>
              <option value="to-coin" selected={d.dir === 'to-coin'}>
                USD to {tk()}
              </option>
            </select>
          </label>
          <label>
            {tk()} unit
            <select name="unit">
              <option value="coin" selected={d.unit === 'coin'}>
                {tk()}
              </option>
              <option value="base" selected={d.unit === 'base'}>
                {unitName()}
              </option>
            </select>
          </label>
          <button class="btn" type="submit">
            Convert
          </button>
        </form>
        <div class="convert-out" aria-live="polite">
          <div>
            <span class="big" data-out="coin">
              {fmtAmount(coinAmt)}
            </span>{' '}
            {tk()}
            <div class="small muted" data-out="base">
              {num(Math.round(coinAmt * LITOSHI))} {unitName()}
            </div>
          </div>
          <span class="convert-eq" aria-hidden="true">
            =
          </span>
          <div>
            <span class="big" data-out="usd">
              {fmtUsd(usdAmt)}
            </span>
            <div class="small muted">US dollars</div>
          </div>
        </div>
        <p class="small muted">
          Price {fmtUsd(d.price)} per {tk()} as of {date(d.priceAt)}, from public exchange tickers. Prices move: use this as a guide, not a quote.
        </p>
      </Card>
      <Card title={`Common ${tk()} amounts`}>
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>{tk()}</th>
                <th class="r">USD</th>
                <th class="r hide-s">{unitName()}</th>
              </tr>
            </thead>
            <tbody>
              {d.amounts.map((a) => (
                <tr>
                  <td>
                    <a href={`/convert/${a}-${tk().toLowerCase()}-to-usd`}>
                      {fmtAmount(a)} {tk()}
                    </a>
                  </td>
                  <td class="r">{fmtUsd(a * d.price)}</td>
                  <td class="r hide-s mono small">{num(Math.round(a * LITOSHI))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={`USD to ${tk()}`}>
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>USD</th>
                <th class="r">{tk()}</th>
              </tr>
            </thead>
            <tbody>
              {[1, 5, 10, 20, 50, 100, 500, 1000, 10000].map((v) => (
                <tr>
                  <td>{fmtUsd(v)}</td>
                  <td class="r">{d.price ? fmtAmount(Number((v / d.price).toPrecision(8))) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

export interface ConvertAmountData {
  amount: number;
  price: number;
  priceAt: number;
  change24h: number | null;
  supply: number; // whole coins
  holders: { atLeast: number; capped: boolean; cutoff: number } | null; // addresses holding at least amount
  rank: number | null; // rank such a balance would have
  typicalFee: number | null; // coins for one typical payment
  prev: number | null;
  next: number | null;
  week: [number, number][]; // hourly price, 7 days
}

export function ConvertAmountPage(props: { d: ConvertAmountData }) {
  const d = props.d;
  const value = d.amount * d.price;
  const a = fmtAmount(d.amount);
  return (
    <>
      <PageHead
        kicker="Converter"
        title={`${a} ${tk()} to USD`}
        lead={
          <>
            {a} {C.name} ({tk()}) is worth <b>{fmtUsd(value)}</b> at {fmtUsd(d.price)} per {tk()}
            {d.change24h !== null ? <>, {d.change24h >= 0 ? 'up' : 'down'} {Math.abs(d.change24h).toFixed(2)}% over 24 hours</> : null}.
          </>
        }
        links={
          <>
            <a href="/convert">Converter</a> · <a href="/rich-list">Rich list</a> · <a href="/fees">Fees</a>
          </>
        }
      />
      <div class="tiles">
        <StatTile label={`${a} ${tk()}`} value={fmtUsd(value)} sub={`as of ${date(d.priceAt)}`} change={d.change24h} spark={d.week.map((p) => p[1] * d.amount)} sparkLabel="Value over 7 days" />
        <StatTile label={`In ${unitName()}`} value={num(Math.round(d.amount * LITOSHI))} sub={`1 ${tk()} = 100,000,000 ${unitName()}`} />
        <StatTile label="Share of supply" value={`${((d.amount / d.supply) * 100).toPrecision(2)}%`} sub={`of ${compactLtc(d.supply * LITOSHI)} ${tk()}`} />
        {d.typicalFee ? <StatTile label="Typical fee to send it" value={`${coinStr(BigInt(Math.round(d.typicalFee * LITOSHI)))} ${tk()}`} sub={d.price ? fmtUsd(d.typicalFee * d.price) : undefined} href="/fees" /> : null}
      </div>
      <Card title={`Who holds ${a} ${tk()} or more`}>
        {d.holders ? (
          <p>
            {d.holders.capped ? (
              <>
                More than {num(d.holders.atLeast)} addresses hold at least {a} {tk()}. Our rich list tracks the top {num(d.holders.atLeast)}, which ends at about {fmtAmount(Math.round(d.holders.cutoff))} {tk()}, so the full count is higher.
              </>
            ) : (
              <>
                {num(d.holders.atLeast)} address{d.holders.atLeast === 1 ? '' : 'es'} hold at least {a} {tk()}.{' '}
                {d.rank ? (
                  <>
                    A balance of exactly {a} {tk()} would rank <b>#{num(d.rank)}</b> on the <a href={`/rich-list?rank=${d.rank}`}>{C.name} rich list</a>.
                  </>
                ) : null}
              </>
            )}{' '}
            One address is not one person: exchanges hold coins for millions of users in a handful of addresses, and one person can use many addresses.
          </p>
        ) : (
          <p class="muted">The rich list is not available right now.</p>
        )}
      </Card>
      <Card title="Value over the last 7 days">
        <LineChart points={d.week.map((p) => [p[0], p[1] * d.amount] as [number, number])} height={180} fmt={(v) => fmtUsd(v)} label={`${a} ${tk()} in USD`} />
      </Card>
      <Card title="Nearby amounts">
        <p class="chips">
          {d.prev ? (
            <a class="chip" href={`/convert/${d.prev}-${tk().toLowerCase()}-to-usd`}>
              {fmtAmount(d.prev)} {tk()} = {fmtUsd(d.prev * d.price)}
            </a>
          ) : null}
          {d.next ? (
            <a class="chip" href={`/convert/${d.next}-${tk().toLowerCase()}-to-usd`}>
              {fmtAmount(d.next)} {tk()} = {fmtUsd(d.next * d.price)}
            </a>
          ) : null}
          <a class="chip" href={`/convert?amount=${d.amount}&dir=to-usd`}>
            Open in the calculator
          </a>
        </p>
        <p class="small muted">
          The other way: {fmtUsd(value)} buys {a} {tk()} today, and $1 buys {d.price ? fmtAmount(Number((1 / d.price).toPrecision(6))) : '-'} {tk()}. Price from public exchange tickers, refreshed every minute.
        </p>
      </Card>
    </>
  );
}

// ---------- Dogecoin mining, pools, graphs ----------

export interface DogeMiningData {
  hashrate: number;
  difficulty: number;
  blockSeconds: number;
  avgFees: number | null; // koinu per block, recent
  price: number;
  pools: { rows: PoolTotal[]; total: number; from: string | null; to: string | null };
  blocks: Block[];
  daily: DailyRow[];
}

export function DogeMiningPage(props: { d: DogeMiningData }) {
  const d = props.d;
  const perDay = 86400 / d.blockSeconds;
  const revenue = (10_000 + (d.avgFees ?? 0) / LITOSHI) * perDay;
  const top = d.pools.rows.filter((p) => p.pool !== 'unknown').slice(0, 8);
  return (
    <>
      <PageHead
        kicker="Dogecoin mining"
        title="Dogecoin mining: hashrate, difficulty and pools"
        lead={
          <>
            Dogecoin is mined with Scrypt and has been merge mined with Litecoin since block 371,337 (September 2014): the same work secures both chains, so most Dogecoin blocks come from Litecoin pools. Each block pays a flat 10,000 DOGE plus fees, about {num(Math.round(perDay))} blocks a day.
          </>
        }
        links={
          <>
            <a href="/mining/pools">Pools</a> · <a href="/graphs/hashrate">Hashrate chart</a> · <a href="/merge-mining" data-root>
              Merge mining
            </a>{' '}
            · <a href="/calculator" data-root>Mining calculator</a>
          </>
        }
      />
      <div class="tiles">
        <StatTile label="Hashrate" value={hashrate(d.hashrate)} sub="24 hour estimate" href="/graphs/hashrate" />
        <StatTile label="Difficulty" value={compactNum(d.blocks[0]?.difficulty || d.difficulty)} sub={d.blocks[0] ? `at block ${num(d.blocks[0].height)}, retargets every block` : "retargets every block (DigiShield)"} href="/graphs/difficulty" />
        <StatTile label="Block time" value={`${d.blockSeconds.toFixed(1)} s`} sub="target 60 s" />
        <StatTile label="Miner revenue per day" value={`${compactLtc(revenue * LITOSHI)} DOGE`} sub={d.price ? usd(revenue * d.price) : undefined} />
      </div>
      <div class="grid-2">
        <Card title="Pools, last 7 days" right={<a href="/mining/pools">All pools →</a>}>
          {top.length ? <ShareBars rows={top.map((p, i) => ({ name: p.pool, pct: (p.blocks / (d.pools.total || 1)) * 100, right: `${((p.blocks / (d.pools.total || 1)) * 100).toFixed(1)}%`, color: `s${(i % 8) + 1}` }))} /> : <p class="muted">Pool data is not available yet.</p>}
        </Card>
        <Card title="Hashrate, 90 days">
          <LineChart points={dailySeries(d.daily, (r) => r.hashrate)} height={200} fmt={(v) => hashrate(v)} label="Hashrate" />
        </Card>
      </div>
      <Card title="Latest blocks" right={<a href="/blocks">All blocks →</a>}>
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Block</th>
                <th>Mined</th>
                <th class="r">Txs</th>
                <th class="r hide-s">Size</th>
                <th class="r">Reward</th>
                <th class="r hide-s">Difficulty</th>
              </tr>
            </thead>
            <tbody>
              {d.blocks.map((b) => (
                <tr>
                  <td>
                    <a href={`/block/${b.height}`}>{num(b.height)}</a>
                  </td>
                  <td>
                    <Time ts={b.timestamp} />
                  </td>
                  <td class="r">{num(b.tx_count)}</td>
                  <td class="r hide-s">{bytes(b.size)}</td>
                  <td class="r"><Amount lit={b.extras?.reward || 10_000 * LITOSHI} unit={false} dp={2} /></td>
                  <td class="r hide-s">{compactNum(b.difficulty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="How Dogecoin mining works">
        <dl class="kv">
          <dt>Algorithm</dt>
          <dd>Scrypt, the same as Litecoin, so the same ASIC miners work on both.</dd>
          <dt>Merge mining</dt>
          <dd>AuxPoW since block 371,337: a Litecoin pool can submit the same work to Dogecoin and collect both rewards. That is why Dogecoin's hashrate tracks Litecoin's.</dd>
          <dt>Difficulty</dt>
          <dd>DigiShield adjusts difficulty every block to hold blocks near 60 seconds.</dd>
          <dt>Reward</dt>
          <dd>
            10,000 DOGE per block since block 600,000, plus fees. No halvings (<a href="/halving">why</a>).
          </dd>
        </dl>
      </Card>
    </>
  );
}

function compactNum(n: number) {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return n.toFixed(2);
}

export const POOL_RANGES = ['7d', '30d', '90d', '1y'] as const;
export const POOL_RANGE_DAYS: Record<string, number> = { '7d': 7, '30d': 30, '90d': 90, '1y': 365 };
const POOL_RANGE_NAMES: Record<string, string> = { '7d': '7 days', '30d': '30 days', '90d': '90 days', '1y': '1 year' };

export function DogePoolsPage(props: { range: string; pools: { rows: PoolTotal[]; total: number; from: string | null; to: string | null } }) {
  const p = props.pools;
  const named = p.rows.filter((r) => r.pool !== 'unknown');
  const unknown = p.rows.find((r) => r.pool === 'unknown')?.blocks ?? 0;
  return (
    <>
      <PageHead
        kicker="Dogecoin mining"
        title="Dogecoin mining pools"
        lead={<>Which pools found Dogecoin blocks, ranked by blocks over the last {POOL_RANGE_NAMES[props.range]}. Most Dogecoin blocks are merge mined by Litecoin pools.</>}
        links={
          <>
            <a href="/mining">Mining overview</a> · <a href="/merge-mining" data-root>Merge mining</a>
          </>
        }
      />
      <div class="tabs-row">
        <RangeTabs ranges={POOL_RANGES} on={props.range} href={(r) => `/mining/pools${r === '7d' ? '' : `?range=${r}`}`} names={POOL_RANGE_NAMES} />
      </div>
      {named.length ? (
        <>
          <Card title="Share of blocks">
            <ShareBars rows={named.slice(0, 12).map((r, i) => ({ name: r.pool, pct: (r.blocks / (p.total || 1)) * 100, right: `${((r.blocks / (p.total || 1)) * 100).toFixed(1)}%`, color: `s${(i % 8) + 1}` }))} />
          </Card>
          <Card title="All pools">
            <div class="table-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th class="r">#</th>
                    <th>Pool</th>
                    <th class="r">Blocks</th>
                    <th class="r">Share</th>
                    <th class="r hide-s">Blocks a day</th>
                  </tr>
                </thead>
                <tbody>
                  {named.map((r, i) => (
                    <tr>
                      <td class="r muted">{i + 1}</td>
                      <td>{r.pool}</td>
                      <td class="r">{num(r.blocks)}</td>
                      <td class="r">{pctStr((r.blocks / (p.total || 1)) * 100)}</td>
                      <td class="r hide-s">{(r.blocks / (POOL_RANGE_DAYS[props.range] || 1)).toFixed(1)}</td>
                    </tr>
                  ))}
                  {unknown ? (
                    <tr>
                      <td class="r muted">-</td>
                      <td class="muted">Unidentified</td>
                      <td class="r">{num(unknown)}</td>
                      <td class="r">{pctStr((unknown / (p.total || 1)) * 100)}</td>
                      <td class="r hide-s">{(unknown / (POOL_RANGE_DAYS[props.range] || 1)).toFixed(1)}</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : (
        <Card>
          <p class="muted">Pool data has not been collected yet. It is pulled once a day; check back shortly.</p>
        </Card>
      )}
      <p class="small muted">
        {num(p.total)} blocks{p.from && p.to ? ` from ${p.from} to ${p.to} (complete UTC days)` : ''}. Pools are identified from the tags they put in coinbase transactions (SoChain's daily pool series). A pool that leaves no tag counts as unidentified; shares are of blocks found, not of hashrate.
      </p>
    </>
  );
}

export const DAILY_GRAPHS = [
  { id: 'price', name: 'Price', fmt: (v: number) => fmtUsd(v), get: (r: DailyRow) => r.price_usd, text: 'Daily price in US dollars.' },
  { id: 'transactions', name: 'Transactions', fmt: (v: number) => num(Math.round(v)), get: (r: DailyRow) => r.tx_count, text: 'Confirmed transactions per day.' },
  { id: 'active-addresses', name: 'Active addresses', fmt: (v: number) => num(Math.round(v)), get: (r: DailyRow) => r.active_addresses, text: 'Distinct addresses that sent or received coins each day.' },
  { id: 'new-addresses', name: 'New addresses', fmt: (v: number) => num(Math.round(v)), get: (r: DailyRow) => r.new_addresses, text: 'Addresses seen for the first time each day.' },
  { id: 'hashrate', name: 'Hashrate', fmt: (v: number) => hashrate(v), get: (r: DailyRow) => r.hashrate, text: 'Estimated hashing power, averaged per day.' },
  { id: 'difficulty', name: 'Difficulty', fmt: (v: number) => compactNum(v), get: (r: DailyRow) => r.difficulty, text: 'Average mining difficulty per day. Dogecoin retargets every block.' },
  { id: 'block-time', name: 'Block time', fmt: (v: number) => `${v.toFixed(1)} s`, get: (r: DailyRow) => r.block_interval, text: 'Average seconds between blocks each day (target 60 s).' },
  { id: 'fees', name: 'Median fee', fmt: (v: number) => `${v.toFixed(4)} DOGE`, get: (r: DailyRow) => r.fees_median, text: 'Median fee paid per transaction each day, in DOGE.' },
  { id: 'total-fees', name: 'Total fees', fmt: (v: number) => `${compactLtc(v * LITOSHI)} DOGE`, get: (r: DailyRow) => r.fees_total, text: 'All fees paid to miners each day, in DOGE.' },
  { id: 'block-size', name: 'Block size', fmt: (v: number) => bytes(Math.round(v)), get: (r: DailyRow) => r.block_size, text: 'Average block size each day.' },
  { id: 'supply', name: 'Supply', fmt: (v: number) => `${compactLtc(v * LITOSHI)} DOGE`, get: (r: DailyRow) => r.supply, text: 'Circulating supply at the end of each day.' },
] as const;
export const DAILY_RANGES = ['90d', '1y', 'all'] as const;
export const DAILY_RANGE_DAYS: Record<string, number | null> = { '90d': 90, '1y': 365, all: null };
const DAILY_RANGE_NAMES: Record<string, string> = { '90d': '90 days', '1y': '1 year', all: 'All' };

export function DailyGraphsPage(props: { chart: string; range: string; rows: DailyRow[] }) {
  const g = DAILY_GRAPHS.find((x) => x.id === props.chart) ?? DAILY_GRAPHS[0];
  const pts = dailySeries(props.rows, g.get);
  const last = pts[pts.length - 1];
  return (
    <>
      <div class="page-h">
        <h1>{C.name} charts</h1>
        <p class="muted">Daily history for {C.name}: price, activity, mining, fees and supply.</p>
      </div>
      <nav class="tabs graph-tabs">
        {DAILY_GRAPHS.map((x) => (
          <a href={`/graphs/${x.id}`} class={x.id === g.id ? 'on' : ''}>
            {x.name}
          </a>
        ))}
      </nav>
      <Card title={g.name} right={<RangeTabs ranges={DAILY_RANGES} on={props.range} href={(r) => `/graphs/${g.id}${r === '1y' ? '' : `?range=${r}`}`} names={DAILY_RANGE_NAMES} />}>
        <p class="muted small">
          {g.text}
          {last ? ` Latest: ${g.fmt(last[1])} (${new Date(last[0] * 1000).toISOString().slice(0, 10)}).` : ''}
        </p>
        <LineChart points={pts} height={320} fmt={g.fmt} label={g.name} />
      </Card>
      <p class="muted small">Source: SoChain daily series, stored in our database once a day; today's price, supply, hashrate and difficulty come from our own hourly snapshot. Hover for exact values.</p>
    </>
  );
}

// ---------- tools ----------

export function ToolsPage() {
  const tools: [string, string, string][] = [
    ['/tools/verify-message', 'Verify a signed message', `Check that a message was signed by the owner of a ${C.name} address, the usual way to prove you control an address.`],
    ['/tools/decode-tx', 'Decode a raw transaction', `Paste a signed or unsigned ${C.name} transaction in hex and see its inputs, outputs, addresses, size and fee before you broadcast it.`],
    ['/tx/push', 'Broadcast a transaction', `Send a signed ${C.name} transaction to the network.`],
    ['/convert', `${C.ticker} to USD converter`, `Convert ${C.ticker} to US dollars and ${unitName()}.`],
    ['/fees', 'Fee estimates', `What a ${C.name} transaction costs right now.`],
  ];
  return (
    <>
      <PageHead kicker="Tools" title={`${C.name} tools`} lead={`Free utilities for working with ${C.name} transactions. Everything runs on this site; nothing you paste is stored.`} />
      <div class="tool-grid">
        {tools.map(([href, t, d]) => (
          <a class="card tool-card" href={href}>
            <h2>{t}</h2>
            <p class="muted small">{d}</p>
          </a>
        ))}
      </div>
    </>
  );
}

export interface VerifyView {
  address: string;
  message: string;
  signature: string;
  result?: { ok: true; type: string } | { ok: false; reason: string };
}

export function VerifyMessagePage(props: { v: VerifyView }) {
  const v = props.v;
  const r = v.result;
  return (
    <>
      <PageHead
        kicker="Tools"
        title={`Verify a signed ${C.name} message`}
        lead={`Paste an address, the exact message and its signature to check that the message was signed with that address's private key. Works with signatures from ${C.name} Core, Electrum-style wallets and most hardware wallets. Nothing is stored.`}
        links={
          <>
            <a href="/tools">All tools</a> · <a href="/tools/decode-tx">Decode a transaction</a>
          </>
        }
      />
      <Card>
        <form method="post" action="/tools/verify-message" class="label-form">
          <label>
            Address
            <input name="address" class="mono" required spellcheck={false} autocomplete="off" value={v.address} placeholder={C.placeholder} />
          </label>
          <label>
            Message (exactly as signed)
            <textarea name="message" rows={4} required spellcheck={false}>
              {v.message}
            </textarea>
          </label>
          <label>
            Signature (base64)
            <textarea name="signature" rows={2} class="mono" required spellcheck={false} placeholder="H... or I...">
              {v.signature}
            </textarea>
          </label>
          <button class="btn" type="submit">
            Verify
          </button>
        </form>
      </Card>
      {r ? (
        r.ok ? (
          <div class="notice ok" role="status">
            <p>
              <strong>Valid signature.</strong> The message was signed by the key behind <span class="mono break">{v.address}</span> ({r.type}).
            </p>
          </div>
        ) : (
          <div class="notice bad" role="alert">
            <p>
              <strong>Not verified.</strong> {r.reason}
            </p>
          </div>
        )
      ) : null}
      <Card title="How it works">
        <p class="small muted">
          A signed message proves control of an address without moving coins. The wallet hashes the message with the "{C.name} Signed Message" prefix and signs it; the signature lets anyone recover the public key and compare it with the address. A valid signature
          only proves who signed the text, not when, so ask the signer to include a date or a challenge phrase you chose.
        </p>
      </Card>
    </>
  );
}

export interface DecodeView {
  hex: string;
  error?: string;
  tx?: DecodedTx;
  prevouts?: (({ address: string | null; value: number } | null) | undefined)[];
  onChain?: boolean;
  lookupNote?: string;
}

export function DecodeTxPage(props: { v: DecodeView; price: number }) {
  const v = props.v;
  const t = v.tx;
  const known = v.prevouts ?? [];
  const inSum = known.every((p) => p) && known.length === (t?.inputs.length ?? -1) ? known.reduce((s, p) => s + (p?.value ?? 0), 0) : null;
  const fee = t && inSum !== null && !t.inputs[0]?.coinbase ? inSum - Number(t.totalOut) : null;
  return (
    <>
      <PageHead
        kicker="Tools"
        title={`Decode a raw ${C.name} transaction`}
        lead={`Paste a raw transaction in hex to see what it does: inputs, outputs, addresses, amounts, size and fee. Decoding happens on this server and nothing is stored or broadcast.`}
        links={
          <>
            <a href="/tools">All tools</a> · <a href="/tx/push">Broadcast a transaction</a>
          </>
        }
      />
      <Card>
        <form method="post" action="/tools/decode-tx" class="label-form">
          <label>
            Raw transaction (hex)
            <textarea name="hex" rows={6} class="mono" required spellcheck={false} placeholder="0200000001...">
              {v.hex}
            </textarea>
          </label>
          {v.error ? <p class="err">{v.error}</p> : null}
          <button class="btn" type="submit">
            Decode
          </button>
        </form>
      </Card>
      {t ? (
        <>
          {t.warnings.length ? (
            <div class="notice small">
              {t.warnings.map((w) => (
                <p>{w}</p>
              ))}
            </div>
          ) : null}
          <div class="tiles">
            <StatTile label="Outputs total" value={`${coinStr(t.totalOut)} ${tk()}`} sub={props.price ? usd((Number(t.totalOut) / LITOSHI) * props.price) : undefined} />
            <StatTile label="Fee" value={t.inputs[0]?.coinbase ? 'none' : fee !== null ? `${coinStr(BigInt(fee))} ${tk()}` : 'unknown'} sub={t.inputs[0]?.coinbase ? 'coinbase: creates new coins, pays no fee' : fee !== null ? `${(fee / t.vsize).toLocaleString('en-US', { maximumFractionDigits: fee / t.vsize < 100 ? 1 : 0 })} ${unitName()}/vB${props.price ? ` · ${fmtUsd((fee / LITOSHI) * props.price)}` : ''}` : v.lookupNote ?? 'needs the spent outputs'} />
            <StatTile label="Size" value={`${num(t.vsize)} vB`} sub={`${num(t.size)} bytes, weight ${num(t.weight)}`} />
            <StatTile label="Inputs / outputs" value={`${t.inputs.length} / ${t.outputs.length}`} sub={t.inputs.some((i) => i.rbf) ? 'signals replace-by-fee' : 'final sequence numbers'} />
          </div>
          <Card title="Summary">
            <dl class="kv">
              <dt>Txid</dt>
              <dd class="mono break">
                {v.onChain ? <a href={`/tx/${t.txid}`}>{t.txid}</a> : t.txid} {v.onChain ? <span class="chip">on chain</span> : <span class="chip">not seen on chain</span>}
              </dd>
              {t.wtxid !== t.txid ? (
                <>
                  <dt>Wtxid</dt>
                  <dd class="mono break">{t.wtxid}</dd>
                </>
              ) : null}
              <dt>Version</dt>
              <dd>{t.version}</dd>
              <dt>Format</dt>
              <dd>{t.mweb ? (t.segwit ? 'SegWit with MWEB data' : 'MWEB data') : t.hogex ? 'MWEB integrating transaction (HogEx)' : t.segwit ? 'SegWit' : 'Legacy'}</dd>
              <dt>Locktime</dt>
              <dd>{t.locktime === 0 ? '0 (none)' : t.locktime < 500_000_000 ? `block ${num(t.locktime)}` : date(t.locktime)}</dd>
            </dl>
          </Card>
          <Card title={`Inputs (${t.inputs.length})`}>
            <div class="table-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Spends</th>
                    <th class="hide-s">From</th>
                    <th class="r">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {t.inputs.map((i, n) => {
                    const p = known[n];
                    return (
                      <tr>
                        <td class="muted">{n}</td>
                        <td class="mono small">{i.coinbase ? 'coinbase (new coins)' : <a href={`/tx/${i.txid}`}>{shortHash(i.txid, 8)}:{i.vout}</a>}</td>
                        <td class="hide-s mono small">{p?.address ? <a href={`/address/${p.address}`}>{shortHash(p.address, 8)}</a> : <span class="muted">{p === null ? 'not found' : '-'}</span>}</td>
                        <td class="r">{p ? <Amount lit={p.value} unit={false} /> : <span class="muted">-</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {v.lookupNote ? <p class="small muted">{v.lookupNote}</p> : null}
          </Card>
          <Card title={`Outputs (${t.outputs.length})`}>
            <div class="table-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>To</th>
                    <th class="hide-s">Type</th>
                    <th class="r">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {t.outputs.map((o) => (
                    <tr>
                      <td class="muted">{o.n}</td>
                      <td class="mono small break">
                        {o.address ? <a href={`/address/${o.address}`}>{o.address}</a> : <span class="muted">{o.note ?? 'no address'}</span>}
                        {o.address && o.note ? <div class="muted">{o.note}</div> : null}
                      </td>
                      <td class="hide-s small">{o.type}</td>
                      <td class="r">{coinStr(o.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Scripts">
            {t.outputs.map((o) => (
              <details class="script">
                <summary class="small">Output {o.n} script</summary>
                <p class="mono small break">{o.asm || o.script}</p>
              </details>
            ))}
            {t.inputs.map((i, n) =>
              i.coinbase ? null : (
                <details class="script">
                  <summary class="small">Input {n} {i.witness.length ? 'witness' : 'scriptSig'}</summary>
                  <p class="mono small break">{i.witness.length ? i.witness.join(' ') : i.scriptSigAsm || '(empty)'}</p>
                </details>
              ),
            )}
          </Card>
        </>
      ) : null}
    </>
  );
}

// ---------- rich list distribution ----------

export interface Tier {
  min: number; // whole coins
  n: number; // addresses at or above (within the top list)
  bal: number; // base units held by those addresses
  capped: boolean; // count limited by the list size
  n30: number | null; // count 30 days ago
}

export interface DistData {
  supply: number; // whole coins
  listSize: number;
  cutoff: number; // smallest balance on the list, whole coins
  tiers: Tier[];
  bands: { min: number; max: number | null; n: number; bal: number }[];
  topN: { n: number; bal: number }[];
  history: { day: string; top10: number; top100: number; top1000: number }[]; // whole coins
  price: number;
}

export function DistributionPage(props: { d: DistData; faq: Faq[] }) {
  const d = props.d;
  const share = (v: number) => (d.supply ? (v / d.supply) * 100 : 0);
  const hx = d.history.map((h) => Date.parse(h.day + 'T00:00:00Z') / 1000);
  const big = d.tiers.filter((t) => !t.capped);
  const headline = big.length ? big[big.length - 1] : null;
  return (
    <>
      <PageHead
        kicker={`${C.name} rich list`}
        title={`${C.name} wealth distribution`}
        lead={
          <>
            How {tk()} is spread across addresses: holder counts by balance, how much the top 10, 100, 1,000 and 10,000 hold, and how that has changed.
            {headline ? (
              <>
                {' '}
                {num(headline.n)} addresses hold at least {fmtAmount(headline.min)} {tk()}.
              </>
            ) : null}
          </>
        }
        links={
          <>
            <a href="/rich-list">Rich list</a> · <a href="/supply">Supply</a> · <a href="/labels">Who owns them</a>
          </>
        }
      />
      <div class="tiles">
        {d.topN.map((t) => (
          <StatTile label={`Top ${num(t.n)} addresses`} value={pctStr(share(t.bal / LITOSHI))} sub={`${compactLtc(t.bal)} ${tk()}`} />
        ))}
      </div>
      <Card title={`How many addresses hold at least`}>
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Balance</th>
                <th class="r">Addresses</th>
                <th class="r hide-s">30 days ago</th>
                <th class="r">They hold</th>
                <th class="r hide-s">% of supply</th>
              </tr>
            </thead>
            <tbody>
              {d.tiers.map((t) => (
                <tr>
                  <td>
                    {fmtAmount(t.min)}+ {tk()}
                    {d.price ? <div class="small muted">{t.min * d.price >= 10 ? "$" + num(Math.round(t.min * d.price)) : usd(t.min * d.price)}+</div> : null}
                  </td>
                  <td class="r">{t.capped ? <span title={`Our list ends at ${fmtAmount(Math.round(d.cutoff))} ${tk()}`}>{num(d.listSize)}+</span> : num(t.n)}</td>
                  <td class="r hide-s">{t.capped || t.n30 === null ? <span class="muted">-</span> : <span>{num(t.n30)} {t.n !== t.n30 ? <span class={t.n > t.n30 ? 'pos' : 'neg'}>({t.n > t.n30 ? '+' : ''}{num(t.n - t.n30)})</span> : null}</span>}</td>
                  <td class="r">{t.capped ? <span class="muted">-</span> : `${compactLtc(t.bal)} ${tk()}`}</td>
                  <td class="r hide-s">{t.capped ? <span class="muted">-</span> : pctStr(share(t.bal / LITOSHI))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="small muted">
          Counts come from our rich list of the top {num(d.listSize)} addresses, which ends at about {fmtAmount(Math.round(d.cutoff))} {tk()}. Thresholds below that show "{num(d.listSize)}+" because more addresses qualify than we track.
        </p>
      </Card>
      <Card title="Balance bands">
        <ShareBars rows={d.bands.map((b, i) => ({ name: <>{`${shortAmt(b.min)}${b.max ? ` to ${shortAmt(b.max)}` : '+'} ${tk()}`}<span class="sb-sub">{num(b.n)} address{b.n === 1 ? '' : 'es'}</span></>, pct: share(b.bal / LITOSHI), right: pctStr(share(b.bal / LITOSHI), 1), color: `q${Math.min(9, 3 + i)}` }))} />
        <p class="small muted">Share of all {tk()} held by the addresses in each band (top {num(d.listSize)} only).</p>
      </Card>
      {d.history.length > 1 ? (
        <Card title="Concentration over time">
          <TimeChart
            s={{ x: hx, ys: { top10: d.history.map((h) => share(h.top10)), top100: d.history.map((h) => share(h.top100)), top1000: d.history.map((h) => share(h.top1000)) } }}
            lines={[
              { key: 'top10', name: 'Top 10', color: 's1' },
              { key: 'top100', name: 'Top 100', color: 's2' },
              { key: 'top1000', name: 'Top 1,000', color: 's3' },
            ]}
            fmt={(v) => `${v.toFixed(2)}%`}
            height={240}
            label="Share of supply"
            area={false}
          />
          <p class="small muted">Share of supply held by the largest addresses each day, from our daily rich list snapshots (today's supply as the base).</p>
        </Card>
      ) : null}
      <FaqCard items={props.faq} />
    </>
  );
}

// ---------- whale archive ----------

export function WhaleArchivePage(props: { days: WhaleDay[]; price: number; from: number | null }) {
  const p = props.price;
  return (
    <>
      <PageHead
        kicker="Whale alert"
        title={`${C.name} whale transfers by day`}
        lead={<>Every day of large {tk()} transfers ({num(whaleMin())}+ {tk()}) the whale index has recorded, with totals and exchange flows. Each day has its own page with every transfer.</>}
        links={
          <>
            <a href="/whales">Live whale alert</a> · <a href="/flows">Exchange flows</a> · <a href="/whales.xml">RSS</a>
          </>
        }
      />
      <Card>
        {props.days.length ? (
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Day</th>
                  <th class="r">Transfers</th>
                  <th class="r">Moved</th>
                  <th class="r hide-s">Largest</th>
                  <th class="r hide-s">Into exchanges</th>
                  <th class="r hide-s">Out of exchanges</th>
                </tr>
              </thead>
              <tbody>
                {props.days.map((d) => (
                  <tr>
                    <td>
                      <a href={`/whales/${d.day}`}>{fmtDate(Date.parse(d.day + 'T00:00:00Z') / 1000)}</a>
                    </td>
                    <td class="r">{num(d.n)}</td>
                    <td class="r">
                      {compactLtc(d.amount)} {tk()}
                      {p ? <div class="small muted">{usd((d.amount / LITOSHI) * p)}</div> : null}
                    </td>
                    <td class="r hide-s">{compactLtc(d.top)}</td>
                    <td class="r hide-s">{d.inflow ? compactLtc(d.inflow) : <span class="muted">0</span>}</td>
                    <td class="r hide-s">{d.outflow ? compactLtc(d.outflow) : <span class="muted">0</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="muted">No transfers recorded yet.</p>
        )}
        <p class="small muted">Days are UTC.{props.from ? ` The index reaches back to ${date(props.from).slice(0, 10)}.` : ''} USD figures use today's price.</p>
      </Card>
    </>
  );
}

export function WhaleDayPage(props: { day: string; rows: WhaleRow[]; labels: Map<string, Label[]>; price: number; prev: string | null; next: string | null; today: boolean; summary: string }) {
  const t0 = Date.parse(props.day + 'T00:00:00Z') / 1000;
  const p = props.price;
  const total = props.rows.reduce((s, r) => s + r.amount, 0);
  const byKind = new Map<string, number>();
  for (const r of props.rows) byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + r.amount);
  return (
    <>
      <PageHead
        kicker={<a href="/whales/archive">Whale archive</a>}
        title={`${C.name} whale transfers on ${fmtDate(t0)}`}
        lead={props.summary}
        links={
          <>
            {props.prev ? <a href={`/whales/${props.prev}`}>← {props.prev}</a> : null}
            {props.prev ? ' · ' : null}
            <a href="/whales/archive">All days</a>
            {props.next ? <> · <a href={`/whales/${props.next}`}>{props.next} →</a></> : null}
          </>
        }
      />
      <div class="tiles">
        <StatTile label="Transfers" value={num(props.rows.length)} sub={`${num(whaleMin())}+ ${tk()} each${props.today ? ', so far today' : ''}`} />
        <StatTile label="Moved" value={`${compactLtc(total)} ${tk()}`} sub={p ? usd((total / LITOSHI) * p) : undefined} />
        {(['inflow', 'outflow'] as const).map((k) => (
          <StatTile label={KINDS[k]} value={`${byKind.get(k) ? compactLtc(byKind.get(k)!) : '0'} ${tk()}`} sub={((n) => `${num(n)} transfer${n === 1 ? '' : 's'}`)(props.rows.filter((r) => r.kind === k).length)} />
        ))}
      </div>
      <Card title="Every transfer, largest first">
        <WhaleTable rows={props.rows} labels={props.labels} price={p} />
        <p class="small muted">USD values use the price when each transfer was indexed, or today's price for older rows.</p>
      </Card>
    </>
  );
}

// ---------- entity ----------

export function EntityPage(props: {
  slug: string;
  labels: Label[];
  balances: Map<string, { balance: number; rank: number }>;
  price: number;
  reserves: [number, number][]; // [time, whole coins]
  flows: { t: number; inflow: number; outflow: number; n: number }[];
  whales: WhaleRow[];
  whaleLabels: Map<string, Label[]>;
  mwebFlows?: Child;
}) {
  const names = [...new Set(props.labels.map((l) => l.name))];
  const name = names.length === 1 ? names[0] : entityName(props.labels.find((l) => l.status === 'verified')?.name ?? props.labels[0]?.name ?? null, props.slug);
  const byAddr = new Map<string, Label>();
  for (const l of props.labels) if (!byAddr.has(l.address)) byAddr.set(l.address, l);
  const total = [...byAddr.keys()].reduce((s, a) => s + (props.balances.get(a)?.balance ?? 0), 0);
  const cat = props.labels[0]?.category ?? 'other';
  // Wallet roles by label wording (hot, cold, deposit...), so a mixed entity says what it holds.
  const roles = new Map<string, { n: number; bal: number }>();
  for (const [a, l] of byAddr) {
    const m = l.name.match(/\b(hot|cold|deposit|withdrawal|reserve|main)\b/i);
    const role = m ? m[1].toLowerCase() : 'other';
    const r = roles.get(role) ?? { n: 0, bal: 0 };
    r.n++;
    r.bal += props.balances.get(a)?.balance ?? 0;
    roles.set(role, r);
  }
  const fIn = props.flows.reduce((s, f) => s + f.inflow, 0);
  const fOut = props.flows.reduce((s, f) => s + f.outflow, 0);
  const hasFlows = props.flows.some((f) => f.n);
  return (
    <>
      <div class="page-h">
        <div class="kicker">Entity · {CATEGORIES[cat] ?? cat}</div>
        <h1>
          {name} {C.name} {cat === 'exchange' || cat === 'custodian' ? 'reserves' : 'addresses'}
        </h1>
        <p class="muted">
          {byAddr.size} labelled address{byAddr.size === 1 ? '' : 'es'}
          {roles.size > 1 || (roles.size === 1 && !roles.has('other'))
            ? ` (${[...roles.entries()].filter(([r]) => r !== 'other').map(([r, x]) => `${x.n} ${r} wallet${x.n === 1 ? '' : 's'}`).join(', ')})`
            : ''}
          {total ? (
            <>
              {' '}
              · <Amount lit={total} /> in the top 10,000 <Usd lit={total} price={props.price} />
            </>
          ) : null}
        </p>
        <p class="small">
          <a href={`/whales?entity=${encodeURIComponent(props.slug)}`}>Whale transfers</a> · <a href="/flows">Exchange flows</a> · <a href={`/api/v1/entity/${props.slug}`}>JSON</a>
        </p>
      </div>
      <div class="grid-2">
        <Card title="Holdings, last 90 days">
          <LineChart points={props.reserves} height={190} fmt={(v) => `${compactLtc(v * LITOSHI)} ${tk()}`} label={`${name} balance`} />
          <p class="small muted">Sum of the labelled addresses that are in the top 10,000, from daily rich list snapshots. Coins held in addresses nobody has labelled are not included.</p>
        </Card>
        <Card title="Large flows, last 30 days">
          {hasFlows ? (
            <>
              <TimeChart
                s={{ x: props.flows.map((f) => f.t), ys: { inflow: props.flows.map((f) => f.inflow / LITOSHI), outflow: props.flows.map((f) => -f.outflow / LITOSHI) } }}
                lines={[
                  { key: 'inflow', name: 'In', color: 's1' },
                  { key: 'outflow', name: 'Out (negative)', color: 's2' },
                ]}
                fmt={(v) => `${compactLtc(Math.abs(v) * LITOSHI)} ${tk()}`}
                height={170}
                label="Daily inflow and outflow"
                zero
                area={false}
              />
              <p class="small muted">
                {compactLtc(fIn)} {tk()} in, {compactLtc(fOut)} {tk()} out across transfers of {num(whaleMin())}+ {tk()}.
              </p>
            </>
          ) : (
            <p class="muted small">No transfers of {num(whaleMin())}+ {tk()} to or from these addresses in the last 30 days.</p>
          )}
        </Card>
      </div>
      <Card title="Addresses">
        <div class="table-wrap">
          <table class="tbl ent-addrs">
            <thead>
              <tr>
                <th>Address</th>
                <th class="hide-s">Label</th>
                <th class="r">Rank</th>
                <th class="r">Balance</th>
              </tr>
            </thead>
            <tbody>
              {[...byAddr.entries()]
                .sort((x, y) => (props.balances.get(y[0])?.balance ?? 0) - (props.balances.get(x[0])?.balance ?? 0))
                .map(([a, l]) => (
                  <tr>
                    <td>
                      <a class="mono" href={`/address/${a}`}>
                        {shortHash(a, 14)}
                      </a>
                    </td>
                    <td class="hide-s">
                      <LabelChip label={l} />
                    </td>
                    <td class="r">{props.balances.get(a)?.rank ?? <span class="muted">-</span>}</td>
                    <td class="r">{props.balances.has(a) ? <Amount lit={props.balances.get(a)!.balance} unit={false} /> : <span class="muted">outside top 10,000</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Card>
      {props.whales.length ? (
        <Card title="Recent large transfers" right={<a href={`/whales?entity=${encodeURIComponent(props.slug)}`}>All →</a>}>
          <WhaleTable rows={props.whales} labels={props.whaleLabels} price={props.price} compact />
        </Card>
      ) : null}
      {props.mwebFlows ?? null}
    </>
  );
}

/** Small client helpers for the countdown and converter (progressive enhancement over the server render). */
export const FEATURE_SCRIPT = raw(
  inlineScript(
  '(function(){' +
    "var c=document.querySelector('[data-countdown]');" +
    "if(c){var e=+c.getAttribute('data-countdown');var t=function(){var s=Math.max(0,e-Math.floor(Date.now()/1000));var v={d:Math.floor(s/86400),h:Math.floor(s%86400/3600),m:Math.floor(s%3600/60),s:s%60};c.querySelectorAll('[data-cd]').forEach(function(x){var k=x.getAttribute('data-cd');x.textContent=k==='d'?v[k]:String(v[k]).padStart(2,'0')})};setInterval(t,1000)}" +
    "var f=document.querySelector('[data-convert]');" +
    "if(f){var p=+f.getAttribute('data-convert'),un=f.getAttribute('data-unit');var q=function(k){return document.querySelector('[data-out=\"'+k+'\"]')};" +
    "var u=function(){var a=+f.amount.value||0,dir=f.dir.value,base=f.unit.value==='base';var coin=dir==='to-usd'?(base?a/1e8:a):(p?a/p:0);var usd=dir==='to-usd'?coin*p:a;var ab=Math.abs(usd);" +
    "q('coin').textContent=coin.toLocaleString('en-US',{maximumFractionDigits:8});q('base').textContent=Math.round(coin*1e8).toLocaleString('en-US')+' '+un;" +
    "q('usd').textContent='$'+usd.toLocaleString('en-US',{minimumFractionDigits:ab>=1?2:0,maximumFractionDigits:ab>=1?2:ab>=0.01?4:6})};" +
    "f.addEventListener('input',u);f.addEventListener('change',u)}" +
    '})();',
  ),
);
