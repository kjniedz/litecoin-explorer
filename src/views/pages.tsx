import type { Child } from 'hono/jsx';
import type { Label, NetStats, RichRow } from '../lib/types';
import { C } from '../lib/coin';
import { CATEGORIES, SOURCES } from '../lib/types';
import type { AddressStats, Block, Tx } from '../lib/chain';
import { isCoinbase, mwebHint, netFor } from '../lib/chain';
import { addressType } from '../lib/address';
import { isHogAddr, peginKernel } from '../lib/mweb';
import { MwebFlowsCard } from './mweb';
import { LIMITS } from '../lib/billing';
import { WHALE_MIN } from '../lib/whales';
import { DifficultyCard, FeeTiers } from './network';
import { ago, bytes, compactLtc, date, hashrate, LITOSHI, num, pct, shortHash, usd } from '../lib/format';
import { Addr, Amount, AutoTag, Card, Copy, Delta, LabelChip, LineChart, Pager, Stat, Time, TxFlow, TxLink, Usd } from './ui';

const now = () => Math.floor(Date.now() / 1000);

// ---------- shared bits ----------

export function autoTags(info: { tx_count: number | null; last_active: number | null; first_seen?: number | null }, balance: number) {
  const tags: { text: string; title: string }[] = [];
  if (info.tx_count !== null && info.tx_count >= 5000) tags.push({ text: 'High activity', title: '5,000+ transactions: usually an exchange or service' });
  if (info.last_active) {
    const yrs = (now() - info.last_active) / (365 * 86400);
    if (yrs >= 5) tags.push({ text: `Dormant ${Math.floor(yrs)}y`, title: `No confirmed activity since ${date(info.last_active)}` });
    else if (yrs >= 1) tags.push({ text: 'Dormant 1y+', title: `No confirmed activity since ${date(info.last_active)}` });
  }
  if (balance >= C.whale * LITOSHI) tags.push({ text: `Whale ${C.whaleText}`, title: `Holds at least ${C.whale.toLocaleString('en-US')} ${C.ticker}` });
  return tags;
}

function StatsStrip(props: { s: NetStats | null }) {
  const s = props.s;
  if (!s) return null;
  return (
    <div class="stats">
      <Stat label={`${C.ticker} price`} value={s.price_usd ? usd(s.price_usd) : 'unknown'} sub={s.supply && s.price_usd ? `Mkt cap ${usd((s.supply / LITOSHI) * s.price_usd)}` : undefined} />
      <Stat label="Block height" value={<a href={`/block/${s.height}`}>{num(s.height)}</a>} sub={`Difficulty ${compactNum(s.difficulty)}`} />
      <Stat label="Hashrate" value={hashrate(s.hashrate)} sub={C.id === 'ltc' ? '3 day estimate' : 'network estimate'} />
      <Stat label="Circulating" value={`${compactLtc(s.supply)} ${C.ticker}`} sub={C.maxSupply ? `of ${compactLtc(C.maxSupply * LITOSHI)} max (${pct((s.supply / (C.maxSupply * LITOSHI)) * 100, 1)})` : 'no supply cap'} />
      <Stat label="Transactions 24h" value={(s.tx_estimated ? '~' : '') + num(s.tx_24h)} sub={s.volume_24h ? `${s.estimated ? '~' : ''}${compactLtc(s.volume_24h)} ${C.ticker} moved${s.estimated ? ' (est.)' : ''}` : undefined} />
      <Stat label="Mempool" value={`${num(s.mempool_count)} txs`} sub={bytes(s.mempool_vsize) + ' vsize'} />
    </div>
  );
}

function compactNum(n: number) {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return n.toFixed(0);
}

/** MWEB is not an address, but it holds more than almost any: show where it would rank. */
function MwebRow(props: { balance: number; supply: number; price: number; top: number; compact?: boolean }) {
  return (
    <tr class="mweb-row">
      <td class="n">-</td>
      <td class="a">
        <a class="mweb-name" href="/mweb">
          MWEB extension block
        </a>{' '}
        <span class="chip mweb">private</span> <span class="muted small">all coins held privately in MWEB, not one owner</span>
      </td>
      <td class="r">
        <Amount lit={props.balance} unit={false} />
      </td>
      {props.price ? (
        <td class="r hide-s">
          <Usd lit={props.balance} price={props.price} />
        </td>
      ) : null}
      <td class="r hide-s">
        <span class="share">
          {pct((props.balance / props.supply) * 100, 3)}
          <i style={`width:${Math.min(100, (props.balance / props.top) * 100).toFixed(1)}%`} />
        </span>
      </td>
      <td class="r hide-m" colSpan={props.compact ? 2 : 4}>
        <a class="small" href="/mweb">MWEB explorer →</a>
      </td>
      <td class="hide-s" />
    </tr>
  );
}

export function RichTable(props: { rows: RichRow[]; labels: Map<string, Label[]>; stats: NetStats | null; compact?: boolean; mweb?: number | null }) {
  const supply = props.stats?.supply || 7.8e15;
  const price = props.stats?.price_usd ?? 0;
  const mw = props.mweb ?? 0;
  // Insert the MWEB row where its balance falls, if that is on this page.
  const at = mw ? props.rows.findIndex((r, i) => r.balance < mw && (i > 0 ? props.rows[i - 1].balance >= mw : r.rank === 1)) : -1;
  return (
    <div class="table-wrap">
      <table class="tbl rich">
        <thead>
          <tr>
            <th class="n">#</th>
            <th>Address</th>
            <th class="r">Balance</th>
            {price ? <th class="r hide-s">Value</th> : null}
            <th class="r hide-s">% supply</th>
            <th class="r hide-m">24h</th>
            <th class="r hide-m">7d</th>
            {props.compact ? null : <th class="r hide-m">30d</th>}
            {props.compact ? null : <th class="r hide-m">Txs</th>}
            <th class="hide-s">Last active</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r, i) => {
            const tags = props.compact ? [] : autoTags(r, r.balance);
            return (
              <>
              {i === at ? <MwebRow balance={mw} supply={supply} price={price} top={Math.max(props.rows[0].balance, mw)} compact={props.compact} /> : null}
              <tr id={`r${r.rank}`}>
                <td class="n">{r.rank}</td>
                <td class="a">
                  <Addr address={r.address} labels={props.labels} max={2} />
                  {tags.map((t) => (
                    <AutoTag text={t.text} title={t.title} />
                  ))}
                </td>
                <td class="r">
                  <Amount lit={r.balance} unit={false} />
                </td>
                {price ? (
                  <td class="r hide-s">
                    <Usd lit={r.balance} price={price} />
                  </td>
                ) : null}
                <td class="r hide-s">
                  <span class="share">
                    {pct((r.balance / supply) * 100, 3)}
                    <i style={`width:${Math.min(100, (r.balance / props.rows[0].balance) * 100).toFixed(1)}%`} />
                  </span>
                </td>
                <td class="r hide-m">
                  <Delta now={r.balance} then={r.d1} price={price} />
                </td>
                <td class="r hide-m">
                  <Delta now={r.balance} then={r.d7} price={price} />
                </td>
                {props.compact ? null : (
                  <td class="r hide-m">
                    <Delta now={r.balance} then={r.d30} price={price} />
                  </td>
                )}
                {props.compact ? null : <td class="r hide-m">{r.tx_count === null ? <span class="muted">…</span> : num(r.tx_count)}</td>}
                <td class="hide-s">{r.last_active ? <Time ts={r.last_active} /> : <span class="muted">…</span>}</td>
              </tr>
              </>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- home ----------

export function HomePage(props: {
  stats: NetStats | null;
  rows: RichRow[];
  labels: Map<string, Label[]>;
  blocks: Block[];
  dist: { top10: number; top100: number; top1000: number; top10000: number; n: number };
  recentLabels: Label[];
  meta: { source: string; at: number } | null;
  mweb?: number | null;
  network?: { fees: any; diff: any; price: number } | null;
  whales?: Child;
}) {
  const s = props.stats;
  const supply = s?.supply || 1;
  const net = props.network;
  return (
    <>
      <section class="hero">
        <h1>{C.name} rich list &amp; address registry</h1>
        <p class="lead">
          The {num(props.dist.n || 10000)} largest {C.name} addresses, who owns them, and where their coins move. Every label is open: anyone can add one, vote on it, or suggest a fix.
        </p>
      </section>
      <StatsStrip s={s} />
      <div class="stats">
        <Stat label="Top 10 addresses hold" value={pct((props.dist.top10 / supply) * 100)} sub={`${compactLtc(props.dist.top10)} ${C.ticker}`} />
        <Stat label="Top 100 hold" value={pct((props.dist.top100 / supply) * 100)} sub={`${compactLtc(props.dist.top100)} ${C.ticker}`} />
        <Stat label="Top 1,000 hold" value={pct((props.dist.top1000 / supply) * 100)} sub={`${compactLtc(props.dist.top1000)} ${C.ticker}`} />
        {props.dist.n > 1000 ? <Stat label={`Top ${num(props.dist.n)} hold`} value={pct((props.dist.top10000 / supply) * 100)} sub={`${compactLtc(props.dist.top10000)} ${C.ticker}`} /> : null}
      </div>
      <Card
        title="Richest addresses"
        right={
          <>
            {props.meta ? <span class="muted small">updated <Time ts={props.meta.at} /> · {props.meta.source}</span> : null} <a href="/rich-list">Full top {num(props.dist.n || 1000)} →</a>
          </>
        }
      >
        {props.rows.length ? <RichTable rows={props.rows} labels={props.labels} stats={s} compact mweb={props.mweb} /> : <p class="muted">The rich list is loading for the first time. Check back in a minute.</p>}
      </Card>
      {props.whales ?? null}
      {net ? (
        <div class="grid-2">
          {net.fees ? (
            <Card title="Transaction fees" right={<a href="/mempool">Mempool →</a>}>
              <FeeTiers fees={net.fees} price={net.price} />
            </Card>
          ) : (
            <div />
          )}
          {net.diff ? <DifficultyCard d={net.diff} compact /> : <div />}
        </div>
      ) : null}
      <div class="grid-2">
        <Card title="Latest blocks" right={<a href="/blocks">All blocks →</a>}>
          <BlocksTable blocks={props.blocks.slice(0, 8)} compact />
        </Card>
        <Card title="Recently labelled" right={<a href="/labels?tab=recent">Registry →</a>}>
          {props.recentLabels.length ? (
            <ul class="list">
              {props.recentLabels.map((l) => (
                <li>
                  <LabelChip label={l} link />
                  <a class="mono small" href={`/address/${l.address}`}>
                    {shortHash(l.address, 10)}
                  </a>
                  <span class="muted small">
                    <Time ts={l.created_at} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p class="muted">No community labels yet.</p>
          )}
          <p>
            <a class="btn" href="/labels/new">
              + Add a label
            </a>
          </p>
        </Card>
      </div>
    </>
  );
}

// ---------- rich list ----------

export function RichListPage(props: {
  rows: RichRow[];
  labels: Map<string, Label[]>;
  stats: NetStats | null;
  page: number;
  pages: number;
  filter: string;
  total: number;
  meta: { source: string; at: number; count?: number } | null;
  byCategory: { category: string; n: number; bal: number }[];
  dist: { tiers: { n: number; bal: number }[]; bands: { min: number; max: number | null; n: number; bal: number }[] } | null;
  mweb?: number | null;
}) {
  const f = props.filter;
  const count = props.meta?.count ?? 1000;
  const href = (p: number) => `/rich-list?page=${p}${f ? `&filter=${f}` : ''}`;
  const supply = props.stats?.supply || 1;
  return (
    <>
      <div class="page-h">
        <h1>Top {num(count)} richest {C.name} addresses</h1>
        <p class="muted">
          Ranked by confirmed balance. {props.meta ? <>Top 1,000 updated <Time ts={props.meta.at} /> from {props.meta.source}; ranks past 1,000 refresh daily. </> : null}
          24h / 7d / 30d columns compare against our daily snapshots.{' '}
          <a href={`/rich-list.csv${f ? `?filter=${f}` : ''}`}>Download CSV</a>
        </p>
      </div>
      {props.dist && !f && props.page === 1 ? (
        <div class="grid-2">
          <Card title="Concentration">
            <table class="tbl dist">
              <thead>
                <tr>
                  <th>Addresses</th>
                  <th class="r">Hold</th>
                  <th class="r">% of supply</th>
                </tr>
              </thead>
              <tbody>
                {props.dist.tiers.map((t) => (
                  <tr>
                    <td>Top {num(t.n)}</td>
                    <td class="r">{compactLtc(t.bal)} {C.ticker}</td>
                    <td class="r">{pct((t.bal / supply) * 100, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card title="By balance">
            <table class="tbl dist">
              <thead>
                <tr>
                  <th>Balance ({C.ticker})</th>
                  <th class="r">Addresses</th>
                  <th class="r">Hold</th>
                  <th class="r">% of supply</th>
                </tr>
              </thead>
              <tbody>
                {props.dist.bands.map((b) => (
                  <tr>
                    <td>
                      {b.max === null ? `${compactLtc(b.min * LITOSHI)}+` : `${compactLtc(b.min * LITOSHI)} - ${compactLtc(b.max * LITOSHI)}`}
                    </td>
                    <td class="r">{num(b.n)}</td>
                    <td class="r">{compactLtc(b.bal)}</td>
                    <td class="r">{pct((b.bal / supply) * 100, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p class="muted small">Within the top {num(count)}.</p>
          </Card>
        </div>
      ) : null}
      {props.byCategory.length ? (
        <div class="cat-strip">
          {props.byCategory.map((c) => (
            <a class={`cat-pill cat-${c.category} ${f === c.category ? 'on' : ''}`} href={`/rich-list?filter=${c.category}`}>
              <strong>{CATEGORIES[c.category] ?? c.category}</strong>
              <span>
                {c.n} addr · {compactLtc(c.bal)} {C.ticker} · {pct((c.bal / supply) * 100, 1)}
              </span>
            </a>
          ))}
        </div>
      ) : null}
      <div class="filters">
        {[
          ['', 'All'],
          ['labelled', 'Labelled'],
          ['unlabelled', 'Unlabelled'],
          ['movers', 'Moved 7d'],
          ['dormant', 'Dormant 1y+'],
        ].map(([k, v]) => (
          <a class={f === k ? 'on' : ''} href={k ? `/rich-list?filter=${k}` : '/rich-list'}>
            {v}
          </a>
        ))}
        <span class="muted small">{num(props.total)} addresses</span>
        <form class="rank-jump" action="/rich-list" method="get">
          <input type="number" name="rank" min="1" max={count} placeholder="Rank #" aria-label="Jump to rank" />
          <button class="btn small" type="submit">Go</button>
        </form>
      </div>
      <Card>
        {props.rows.length ? <RichTable rows={props.rows} labels={props.labels} stats={props.stats} mweb={f ? null : props.mweb} /> : <p class="muted">Nothing matches this filter.</p>}
        <Pager page={props.page} pages={props.pages} href={href} />
      </Card>
      {props.page === 1 && !f ? (
        <Card title={`About the ${C.name} rich list`}>
          <div class="prose small">
            <p>
              This list ranks the {num(count)} {C.name} addresses holding the most {C.ticker}. Balances come straight from the chain and refresh every hour; the change columns compare each balance with 24 hours, 7 days and 30 days ago.
            </p>
            <p>
              An address is not a person. The biggest addresses usually belong to exchanges and custodians holding coins for many customers, which is why owner labels matter: they come from exchange proof of reserves, public reserve lists, archived wallet clusters and community submissions, and every label shows its source.{' '}
              {C.id === 'ltc' ? 'Coins held privately in MWEB cannot be ranked by address, so they appear as a single MWEB row. ' : ''}
              Know who owns an address? <a href="/labels/new">Submit a label</a>. Need the data? Download the <a href="/rich-list.csv">CSV</a> or use the <a href="/api">API</a>.
            </p>
          </div>
        </Card>
      ) : null}
    </>
  );
}

// ---------- address ----------

export function AddressPage(props: {
  address: string;
  stats: AddressStats;
  txs: Tx[];
  labels: Label[];
  ioLabels: Map<string, Label[]>;
  myVotes: Map<number, number>;
  rank: number | null;
  history: [number, number][];
  tip: number;
  price: number;
  info: { tx_count: number | null; last_active: number | null; first_seen: number | null } | null;
  nextCursor: string | null;
  isFirstPage: boolean;
  turnstileKey?: string;
  related: { address: string; balance: number | null }[];
  mwebFlows?: Parameters<typeof MwebFlowsCard>[0] | null;
}) {
  const st = props.stats;
  const bal = st.chain_stats.funded_txo_sum - st.chain_stats.spent_txo_sum;
  const pend = st.mempool_stats.funded_txo_sum - st.mempool_stats.spent_txo_sum;
  const tags = autoTags({ tx_count: st.chain_stats.tx_count, last_active: props.info?.last_active ?? props.txs.find((t) => t.status.confirmed)?.status.block_time ?? null }, bal);
  const a = props.address;
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          Address{props.rank ? <> · <a href={`/rich-list?page=${Math.ceil(props.rank / 100)}`}>Rank #{props.rank}</a></> : null} · {addressType(a)}
        </div>
        <h1 class="mono break">
          {a} <Copy text={a} />
        </h1>
        <div class="chips">
          {props.labels.map((l) => (
            <LabelChip label={l} link />
          ))}
          {tags.map((t) => (
            <AutoTag text={t.text} title={t.title} />
          ))}
          {props.labels.length === 0 ? <span class="muted small">No labels yet.</span> : null}
          <a class="chip add" href="#labels">
            + label
          </a>
        </div>
      </div>
      <div class="stats">
        <Stat label="Balance" value={<Amount lit={bal} />} sub={<Usd lit={bal} price={props.price} />} />
        {pend ? <Stat label="Unconfirmed" value={<Amount lit={pend} signed />} /> : null}
        <Stat label="Total received" value={<Amount lit={st.chain_stats.funded_txo_sum} />} sub={st.chain_stats.funded_txo_count ? `${num(st.chain_stats.funded_txo_count)} outputs` : undefined} />
        <Stat label="Total sent" value={<Amount lit={st.chain_stats.spent_txo_sum} />} sub={st.chain_stats.spent_txo_count ? `${num(st.chain_stats.spent_txo_count)} inputs` : undefined} />
        <Stat label="Transactions" value={num(st.chain_stats.tx_count + st.mempool_stats.tx_count)} sub={props.info?.first_seen ? `since ${date(props.info.first_seen).slice(0, 10)}` : undefined} />
      </div>

      {props.history.length > 1 ? (
        <Card title="Balance" right={<span class="muted small">reconstructed from the transactions below</span>}>
          <LineChart points={props.history} step fmt={(y) => compactLtc(y * LITOSHI) + ' ' + C.ticker} />
        </Card>
      ) : null}

      {props.mwebFlows ? <MwebFlowsCard {...props.mwebFlows} /> : null}

      <div class="grid-main">
        <Card
          title={`Transactions`}
          right={<span class="muted small">{props.isFirstPage ? 'newest first' : 'older page'} · net change for this address</span>}
        >
          <div class="tx-filter" data-tx-filter>
            <button type="button" class="on" data-f="all">All</button>
            <button type="button" data-f="in">Received</button>
            <button type="button" data-f="out">Sent</button>
          </div>
          {props.txs.length ? (
            props.txs.map((tx) => (
              <div data-dir={netFor(tx, a) >= 0 ? 'in' : 'out'}>
                <TxFlow tx={tx} labels={props.ioLabels} self={a} tip={props.tip} price={props.price} max={4} />
              </div>
            ))
          ) : (
            <p class="muted">No transactions.</p>
          )}
          <nav class="pager">
            {!props.isFirstPage ? <a href={`/address/${a}`}>← Newest</a> : null}
            {props.nextCursor ? <a href={`/address/${a}?after=${props.nextCursor}`}>Older →</a> : null}
          </nav>
        </Card>
        <aside>
          <Card title="Labels" cls="sticky">
            <div id="labels">
              {props.labels.length ? (
                <ul class="label-list">
                  {props.labels.map((l) => (
                    <LabelRow label={l} my={props.myVotes.get(l.id) ?? 0} />
                  ))}
                </ul>
              ) : (
                <p class="muted small">Nobody has labelled this address yet. Know who owns it?</p>
              )}
              <LabelForm address={a} turnstileKey={props.turnstileKey} />
            </div>
          </Card>
          {props.related.length ? (
            <Card title="Same wallet cluster">
              <ul class="list small">
                {props.related.map((r) => (
                  <li>
                    <a class="mono" href={`/address/${r.address}`}>
                      {shortHash(r.address, 10)}
                    </a>
                    {r.balance !== null ? <Amount lit={r.balance} /> : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </aside>
      </div>
    </>
  );
}

export function LabelRow(props: { label: Label; my: number }) {
  const l = props.label;
  const votable = l.source !== 'admin';
  return (
    <li class="label-row" data-label-id={l.id}>
      <div class="label-main">
        <LabelChip label={l} link />
        <span class="muted small">
          {CATEGORIES[l.category] ?? l.category} · {SOURCES[l.source] ?? l.source}{l.status === 'verified' ? ' · verified' : ''} · <Time ts={l.created_at} />
        </span>
        {l.note ? <p class="small">{l.note}</p> : null}
        {l.url ? (
          <a class="small" href={l.url} rel="nofollow noopener ugc" target="_blank">
            source ↗
          </a>
        ) : null}
      </div>
      {votable ? (
        <div class="votes">
          <button type="button" class={props.my === 1 ? 'on' : ''} data-vote="1" aria-label="Upvote">
            ▲
          </button>
          <span class="score">{l.score}</span>
          <button type="button" class={props.my === -1 ? 'on' : ''} data-vote="-1" aria-label="Downvote">
            ▼
          </button>
          <button type="button" class="link small" data-edit={JSON.stringify({ id: l.id, name: l.name, category: l.category, url: l.url ?? '', note: l.note ?? '' })}>
            edit
          </button>
        </div>
      ) : null}
    </li>
  );
}

export function LabelForm(props: { address?: string; turnstileKey?: string; error?: string; values?: Record<string, string> }) {
  const v = props.values ?? {};
  return (
    <form class="label-form" method="post" action="/labels" data-label-form>
      <h3>{props.address ? 'Add or correct a label' : 'Submit a label'}</h3>
      {props.error ? <p class="err">{props.error}</p> : null}
      {props.address ? (
        <input type="hidden" name="address" value={props.address} />
      ) : (
        <label>
          Address
          <input name="address" required value={v.address ?? ''} placeholder={C.placeholder} class="mono" spellcheck={false} />
        </label>
      )}
      <input type="hidden" name="replaces" value={v.replaces ?? ''} />
      <label>
        Label
        <input name="name" required maxlength={60} value={v.name ?? ''} placeholder="e.g. Binance cold wallet" />
      </label>
      <label>
        Category
        <select name="category">
          {Object.entries(CATEGORIES)
            .filter(([k]) => k !== 'cluster')
            .map(([k, n]) => (
              <option value={k} selected={v.category === k}>
                {n}
              </option>
            ))}
        </select>
      </label>
      <label>
        Source link <span class="muted">(optional, https)</span>
        <input name="url" type="url" value={v.url ?? ''} placeholder="https://..." />
      </label>
      <label>
        Note <span class="muted">(optional)</span>
        <textarea name="note" maxlength={280} rows={2} placeholder="How do you know?">
          {v.note ?? ''}
        </textarea>
      </label>
      <input class="hp" name="website" tabindex={-1} autocomplete="off" aria-hidden="true" />
      {props.turnstileKey ? (
        <>
          <div class="cf-turnstile" data-sitekey={props.turnstileKey}></div>
          <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
        </>
      ) : null}
      <button class="btn" type="submit">
        Submit label
      </button>
      <p class="muted small">Labels go live right away. Others can vote; heavily downvoted labels are hidden.</p>
    </form>
  );
}

// ---------- tx ----------

export function TxPage(props: { tx: Tx; labels: Map<string, Label[]>; tip: number; price: number; extra?: Child }) {
  const { tx } = props;
  const cb = isCoinbase(tx);
  const totalIn = tx.vin.reduce((s, i) => s + (i.prevout?.value ?? 0), 0);
  const totalOut = tx.vout.reduce((s, o) => s + o.value, 0);
  const vsize = Math.ceil(tx.weight / 4);
  const conf = tx.status.confirmed && tx.status.block_height ? props.tip - tx.status.block_height + 1 : 0;
  const mweb = mwebHint(tx);
  return (
    <>
      <div class="page-h">
        <div class="kicker">Transaction {mweb ? <span class="chip mweb">{mweb}</span> : null}</div>
        <h1 class="mono break small-h">
          {tx.txid} <Copy text={tx.txid} />
        </h1>
      </div>
      <div class="stats">
        <Stat label="Status" value={tx.status.confirmed ? `${num(conf)} confirmations` : 'Unconfirmed'} sub={tx.status.confirmed ? <a href={`/block/${tx.status.block_height}`}>Block #{num(tx.status.block_height!)}</a> : 'in mempool'} />
        <Stat label="Time" value={<Time ts={tx.status.block_time} />} sub={tx.status.block_time ? date(tx.status.block_time) : undefined} />
        <Stat label="Amount" value={<Amount lit={totalOut} />} sub={<Usd lit={totalOut} price={props.price} />} />
        <Stat label="Fee" value={cb ? 'none (coinbase)' : <Amount lit={tx.fee} />} sub={cb ? undefined : `${(tx.fee / vsize).toFixed(2)} ${C.small}/vB`} />
        <Stat label="Size" value={`${num(vsize)} vB`} sub={`${num(tx.size)} B · ${num(tx.weight)} WU`} />
      </div>
      {props.extra}
      {mweb === 'MWEB HogEx' ? (
        <p class="note small">
          This is the HogEx (integrating transaction) of block{' '}
          {tx.status.block_height ? <a href={`/block/${tx.status.block_height}#mweb`}>#{num(tx.status.block_height)}</a> : 'pending'}. It carries the whole MWEB balance from one block
          to the next, takes in this block's peg-ins and pays out its peg-outs (outputs after the first). <a href="/mweb">About MWEB</a>
        </p>
      ) : mweb === 'MWEB peg-in' ? (
        <p class="note small">
          This transaction pegs coins into MWEB, Litecoin's private extension block. From here the coins move privately; they reappear only if pegged out. <a href="/mweb">About MWEB</a>
        </p>
      ) : null}
      <Card title={`${tx.vin.length} input${tx.vin.length === 1 ? '' : 's'} → ${tx.vout.length} output${tx.vout.length === 1 ? '' : 's'}`}>
        <div class="tx-io big">
          <ul class="io">
            {cb ? (
              <li>
                <span class="muted">Coinbase (new coins + fees)</span>
              </li>
            ) : (
              tx.vin.map((i, n) => (
                <li>
                  <span class="idx muted">{n}</span>
                  <span class="grow">
                    <Addr address={i.prevout?.scriptpubkey_address} labels={props.labels} max={2} />
                    <a class="muted small prev" href={`/tx/${i.txid}`} title="Previous output">
                      ↩ {shortHash(i.txid, 6)}:{i.vout}
                    </a>
                  </span>
                  <Amount lit={i.prevout?.value ?? 0} cls="r" />
                </li>
              ))
            )}
          </ul>
          <div class="arrow" aria-hidden="true">
            →
          </div>
          <ul class="io">
            {tx.vout.map((o, n) => (
              <li>
                <span class="idx muted">{n}</span>
                <span class="grow">
                  {peginKernel(o.scriptpubkey) ? (
                    <span>
                      <span class="chip peg-in">into MWEB</span> kernel <a class="mono" href={`/mweb/kernel/${peginKernel(o.scriptpubkey)}`}>{shortHash(peginKernel(o.scriptpubkey)!, 8)}</a>
                    </span>
                  ) : isHogAddr(o.scriptpubkey) ? (
                    <span>
                      <span class="chip mweb">MWEB balance</span> <span class="muted small">carried to the next block</span>
                    </span>
                  ) : o.scriptpubkey_address ? (
                    <Addr address={o.scriptpubkey_address} labels={props.labels} max={2} />
                  ) : (
                    <span class="muted">{o.scriptpubkey_type === 'op_return' ? `OP_RETURN ${opReturnText(o.scriptpubkey_asm)}` : o.scriptpubkey_type}</span>
                  )}
                </span>
                <Amount lit={o.value} cls="r" />
              </li>
            ))}
          </ul>
        </div>
        {!cb ? (
          <p class="muted small">
            Total in <Amount lit={totalIn} /> · total out <Amount lit={totalOut} /> · fee <Amount lit={tx.fee} />
          </p>
        ) : null}
      </Card>
      <details class="card raw">
        <summary>Details</summary>
        <dl class="kv">
          <dt>Version</dt>
          <dd>{tx.version}</dd>
          <dt>Locktime</dt>
          <dd>{tx.locktime}</dd>
          <dt>Block hash</dt>
          <dd class="mono break">{tx.status.block_hash ?? 'pending'}</dd>
          <dt>RBF</dt>
          <dd>{tx.vin.some((i) => i.sequence < 0xfffffffe) ? 'signals replace-by-fee' : 'no'}</dd>
        </dl>
        <p class="small">
          <a href={`/api/v1/tx/${tx.txid}`}>Raw JSON</a>
        </p>
      </details>
    </>
  );
}

function opReturnText(asm?: string) {
  if (!asm) return '';
  const hex = asm.split(' ').pop() ?? '';
  if (!/^[0-9a-f]+$/i.test(hex)) return '';
  let s = '';
  for (let i = 0; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  return /^[\x20-\x7e]+$/.test(s) ? `"${s.slice(0, 80)}"` : shortHash(hex, 8);
}

// ---------- blocks ----------

export function BlocksTable(props: { blocks: Block[]; compact?: boolean }) {
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Height</th>
            <th>Mined</th>
            <th class="r">Txs</th>
            {props.compact ? null : <th class="r hide-s">Size</th>}
            {props.compact ? null : <th class="r hide-s">Output</th>}
            <th class="r hide-s">Fees</th>
            {props.compact || C.id !== 'ltc' ? null : <th class="r hide-m">Median fee</th>}
            {props.compact ? null : <th class="hide-m">Miner</th>}
          </tr>
        </thead>
        <tbody>
          {props.blocks.map((b) => (
            <tr data-h={b.height}>
              <td>
                <a href={`/block/${b.height}`}>{num(b.height)}</a>
              </td>
              <td>
                <Time ts={b.timestamp} />
              </td>
              <td class="r">{num(b.tx_count)}</td>
              {props.compact ? null : <td class="r hide-s">{bytes(b.size)}</td>}
              {props.compact ? null : <td class="r hide-s">{b.extras?.totalOutputAmt !== undefined ? compactLtc(b.extras.totalOutputAmt) + ' ' + C.ticker : ''}</td>}
              <td class="r hide-s">{b.extras?.totalFees !== undefined ? <Amount lit={b.extras.totalFees} unit={false} /> : ''}</td>
              {props.compact || C.id !== 'ltc' ? null : <td class="r hide-m">{medFee(b)}</td>}
              {props.compact ? null : <td class="hide-m">{b.extras?.pool?.name && b.extras.pool.name !== 'Unknown' ? (C.id === 'ltc' ? <a href={`/mining/pool/${b.extras.pool.slug}`}>{b.extras.pool.name}</a> : b.extras.pool.name) : b.extras?.coinbaseAddress ? <a class="mono small" href={`/address/${b.extras.coinbaseAddress}`}>{shortHash(b.extras.coinbaseAddress, 6)}</a> : <span class="muted">unknown</span>}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function medFee(b: Block) {
  const x: any = b.extras;
  const fr: number[] | undefined = x?.feeRange;
  if (!fr?.length) return '';
  const m = x.medianFee || fr[3] || 0;
  return `~${m >= 10 ? m.toFixed(0) : m.toFixed(1)} ${C.small}/vB`;
}

export function BlocksPage(props: { blocks: Block[]; from: number | null }) {
  const last = props.blocks[props.blocks.length - 1];
  const latest = props.blocks[0];
  const live = props.from === null && !!latest;
  const span = props.blocks.length > 1 ? (props.blocks[0].timestamp - last.timestamp) / (props.blocks.length - 1) : 0;
  const every = C.blockSeconds >= 120 ? `${C.blockSeconds / 60} minutes` : 'minute';
  const maxSize = Math.max(1, ...props.blocks.slice(0, 10).map((b) => b.size || 0));
  return (
    <>
      <div class="page-h card-h">
        <div>
          <h1>{C.name} blocks</h1>
          <p class="muted">A new {C.name} block about every {every}. {live ? 'This page updates on its own as blocks arrive.' : ''}</p>
        </div>
        {live ? (
          <span class="live" data-live-status>
            <i></i> Live
          </span>
        ) : null}
      </div>
      <div data-live-blocks={live ? '1' : undefined} data-tip={latest?.height ?? 0} data-interval={C.blockSeconds}>
        {live ? (
          <>
            <div class="next-block">
              <div class="stat">
                <div class="stat-l">Latest block</div>
                <div class="stat-v">
                  <a href={`/block/${latest.height}`}>#{num(latest.height)}</a>
                </div>
                <div class="stat-s">
                  {num(latest.tx_count)} txs, {bytes(latest.size)}
                </div>
              </div>
              <div class="stat">
                <div class="stat-l">Since last block</div>
                <div class="stat-v" data-since={latest.timestamp}>
                  {ago(latest.timestamp)}
                </div>
                <div class="nb-bar" data-nb={latest.timestamp} data-target={C.blockSeconds}>
                  <i></i>
                </div>
              </div>
              <div class="stat">
                <div class="stat-l">Average block time</div>
                <div class="stat-v">{span ? fmtDur(span) : 'unknown'}</div>
                <div class="stat-s">last {props.blocks.length} blocks, target {fmtDur(C.blockSeconds)}</div>
              </div>
              <div class="stat">
                <div class="stat-l">Txs in last {props.blocks.length} blocks</div>
                <div class="stat-v">{num(props.blocks.reduce((s, b) => s + (b.tx_count || 0), 0))}</div>
                <div class="stat-s">{num(Math.round(props.blocks.reduce((s, b) => s + (b.tx_count || 0), 0) / props.blocks.length))} per block</div>
              </div>
            </div>
            <div class="blk-strip" aria-label="Latest blocks">
              {props.blocks.slice(0, 10).map((b) => (
                <a class="blk" href={`/block/${b.height}`} data-h={b.height}>
                  <span class="blk-fill" style={`height:${Math.round(((b.size || 0) / maxSize) * 100)}%`}></span>
                  <b>#{num(b.height)}</b>
                  <span>{num(b.tx_count)} txs</span>
                  <span>{bytes(b.size)}</span>
                  <span>
                    <Time ts={b.timestamp} />
                  </span>
                </a>
              ))}
            </div>
          </>
        ) : null}
        <Card>
          <BlocksTable blocks={props.blocks} />
          <nav class="pager">
            {props.from !== null ? <a href="/blocks">← Latest</a> : null}
            {last && last.height > 0 ? <a href={`/blocks?from=${last.height - 1}`}>Older →</a> : null}
          </nav>
        </Card>
      </div>
    </>
  );
}

function fmtDur(s: number) {
  s = Math.round(s);
  if (s < 90) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

export function BlockPage(props: { block: Block; txs: Tx[]; labels: Map<string, Label[]>; tip: number; price: number; start: number; pageSize: number; extra?: Child }) {
  const b = props.block;
  const conf = props.tip - b.height + 1;
  const ps = props.pageSize;
  const cbTx = props.txs.find((t) => isCoinbase(t));
  const minerAddr = b.extras?.coinbaseAddress ?? cbTx?.vout.find((o) => o.scriptpubkey_address)?.scriptpubkey_address;
  const pages = Math.ceil(b.tx_count / ps);
  const page = Math.floor(props.start / ps) + 1;
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          {b.height > 0 ? <a href={`/block/${b.height - 1}`}>← #{num(b.height - 1)}</a> : null} Block{' '}
          {conf > 1 ? <a href={`/block/${b.height + 1}`}>#{num(b.height + 1)} →</a> : null}
        </div>
        <h1>Block #{num(b.height)}</h1>
        <p class="mono break small muted">
          {b.id} <Copy text={b.id} />
        </p>
      </div>
      <div class="stats">
        <Stat label="Mined" value={<Time ts={b.timestamp} />} sub={date(b.timestamp)} />
        <Stat label="Transactions" value={num(b.tx_count)} sub={`${num(conf)} confirmations`} />
        <Stat label="Size" value={bytes(b.size)} sub={`${num(b.weight)} WU`} />
        {b.extras?.reward !== undefined ? <Stat label="Reward" value={<Amount lit={b.extras.reward} />} sub={b.extras.totalFees !== undefined ? <>fees <Amount lit={b.extras.totalFees} /></> : undefined} /> : null}
        {b.extras?.totalOutputAmt !== undefined ? <Stat label="Total output" value={`${compactLtc(b.extras.totalOutputAmt)} ${C.ticker}`} sub={<Usd lit={b.extras.totalOutputAmt} price={props.price} />} /> : null}
        <Stat label="Miner" value={b.extras?.pool?.name && b.extras.pool.name !== 'Unknown' ? (C.id === 'ltc' ? <a href={`/mining/pool/${b.extras.pool.slug}`}>{b.extras.pool.name}</a> : b.extras.pool.name) : minerAddr ? 'payout address' : 'unknown'} sub={minerAddr ? <a class="mono" href={`/address/${minerAddr}`}>{shortHash(minerAddr, 6)}</a> : undefined} />
      </div>
      {props.start === 0 ? props.extra : null}
      <Card title={`Transactions ${props.start + 1}-${Math.min(props.start + ps, b.tx_count)} of ${num(b.tx_count)}`}>
        {props.txs.map((tx) => (
          <TxFlow tx={tx} labels={props.labels} tip={props.tip} price={props.price} max={4} />
        ))}
        <Pager page={page} pages={pages} href={(p) => `/block/${b.height}?start=${(p - 1) * ps}`} />
      </Card>
      <details class="card raw">
        <summary>Header</summary>
        <dl class="kv">
          <dt>Previous</dt>
          <dd class="mono break">
            <a href={`/block/${b.previousblockhash}`}>{b.previousblockhash}</a>
          </dd>
          <dt>Merkle root</dt>
          <dd class="mono break">{b.merkle_root}</dd>
          <dt>Version</dt>
          <dd>0x{b.version.toString(16)}</dd>
          <dt>Bits</dt>
          <dd>0x{b.bits.toString(16)}</dd>
          <dt>Nonce</dt>
          <dd>{b.nonce}</dd>
          <dt>Difficulty</dt>
          <dd>{num(Math.round(b.difficulty))}</dd>
        </dl>
      </details>
    </>
  );
}

// ---------- mempool ----------

export function MempoolPage(props: { mp: { count: number; vsize: number; total_fee: number }; recent: { txid: string; fee: number; vsize: number; value: number }[]; fees: { fastestFee: number; halfHourFee: number; hourFee: number; economyFee: number } | null }) {
  return (
    <>
      <div class="page-h">
        <h1>Mempool</h1>
        <p class="muted">Transactions waiting for a block.</p>
      </div>
      <div class="stats">
        <Stat label="Pending txs" value={num(props.mp.count)} />
        <Stat label="Size" value={bytes(props.mp.vsize) + ' vsize'} />
        {props.mp.total_fee ? <Stat label="Total fees" value={<Amount lit={props.mp.total_fee} />} /> : null}
        {props.fees ? <Stat label="Next block fee" value={`${props.fees.fastestFee} ${C.small}/vB`} sub={`minimum ${props.fees.economyFee} ${C.small}/vB`} /> : null}
      </div>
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
                <td class="r">{num(t.fee)} lit</td>
                <td class="r hide-s">{t.vsize ? (t.fee / t.vsize).toFixed(1) : '0'} {C.small}/vB</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      ) : (
        <p class="muted">The data source for this chain does not publish individual mempool transactions; search a txid to look one up.</p>
      )}
    </>
  );
}

// ---------- registry ----------

export function LabelsPage(props: {
  tab: string;
  entities: { entity: string; name: string; category: string; n: number; bal: number; verified: number }[];
  recent: Label[];
  q: string;
  cat: string;
  totals: { labels: number; addresses: number; entities: number; community: number };
}) {
  return (
    <>
      <div class="page-h">
        <h1>{C.name} address registry</h1>
        <p class="muted">
          An open directory of who owns which {C.name} addresses. {num(props.totals.labels)} labels on {num(props.totals.addresses)} addresses, {num(props.totals.community)} from the community.
          Free to use via the <a href="/api">API</a>.
        </p>
        <p>
          <a class="btn" href="/labels/new">
            + Submit a label
          </a>
        </p>
      </div>
      <div class="filters">
        <a class={props.tab === 'entities' ? 'on' : ''} href="/labels">
          Entities
        </a>
        <a class={props.tab === 'recent' ? 'on' : ''} href="/labels?tab=recent">
          Recent submissions
        </a>
        <form method="get" action="/labels" class="inline">
          <input type="hidden" name="tab" value={props.tab} />
          <input name="q" value={props.q} placeholder="Filter by name" />
          <select name="cat">
            <option value="">All categories</option>
            {Object.entries(CATEGORIES).map(([k, n]) => (
              <option value={k} selected={props.cat === k}>
                {n}
              </option>
            ))}
          </select>
          <button class="btn small" type="submit">
            Filter
          </button>
        </form>
      </div>
      <Card>
        {props.tab === 'recent' ? (
          <table class="tbl">
            <thead>
              <tr>
                <th>Label</th>
                <th>Address</th>
                <th class="hide-s">Category</th>
                <th class="r">Score</th>
                <th class="hide-s">Added</th>
              </tr>
            </thead>
            <tbody>
              {props.recent.map((l) => (
                <tr>
                  <td>
                    <LabelChip label={l} link />
                  </td>
                  <td>
                    <a class="mono small" href={`/address/${l.address}`}>
                      {shortHash(l.address, 12)}
                    </a>
                  </td>
                  <td class="hide-s">{CATEGORIES[l.category] ?? l.category}</td>
                  <td class="r">{l.score}</td>
                  <td class="hide-s">
                    <Time ts={l.created_at} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table class="tbl">
            <thead>
              <tr>
                <th>Entity</th>
                <th class="hide-s">Category</th>
                <th class="r">Addresses</th>
                <th class="r">Holdings (top 10,000)</th>
              </tr>
            </thead>
            <tbody>
              {props.entities.map((e) => (
                <tr>
                  <td>
                    <a href={`/entity/${e.entity}`}>
                      {e.verified ? <span class="tick">✓</span> : null} {e.name}
                    </a>
                  </td>
                  <td class="hide-s">{CATEGORIES[e.category] ?? e.category}</td>
                  <td class="r">{num(e.n)}</td>
                  <td class="r">{e.bal ? <Amount lit={e.bal} unit={false} /> : <span class="muted">-</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {(props.tab === 'recent' ? props.recent : props.entities).length === 0 ? <p class="muted">Nothing here yet.</p> : null}
      </Card>
    </>
  );
}

export function EntityPage(props: {
  slug: string;
  labels: Label[];
  balances: Map<string, { balance: number; rank: number }>;
  price: number;
  mwebFlows?: Parameters<typeof MwebFlowsCard>[0] | null;
}) {
  const name = props.labels.find((l) => l.status === 'verified')?.name ?? props.labels[0]?.name ?? props.slug;
  const byAddr = new Map<string, Label>();
  for (const l of props.labels) if (!byAddr.has(l.address)) byAddr.set(l.address, l);
  const total = [...byAddr.keys()].reduce((s, a) => s + (props.balances.get(a)?.balance ?? 0), 0);
  const cat = props.labels[0]?.category ?? 'other';
  return (
    <>
      <div class="page-h">
        <div class="kicker">Entity · {CATEGORIES[cat] ?? cat}</div>
        <h1>{name}</h1>
        <p class="muted">
          {byAddr.size} labelled address{byAddr.size === 1 ? '' : 'es'}
          {total ? (
            <>
              {' '}
              · <Amount lit={total} /> in the top 10,000 <Usd lit={total} price={props.price} />
            </>
          ) : null}
        </p>
      </div>
      <Card>
        <table class="tbl">
          <thead>
            <tr>
              <th>Address</th>
              <th>Label</th>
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
                  <td>
                    <LabelChip label={l} />
                  </td>
                  <td class="r">{props.balances.get(a)?.rank ?? <span class="muted">-</span>}</td>
                  <td class="r">{props.balances.has(a) ? <Amount lit={props.balances.get(a)!.balance} unit={false} /> : <span class="muted">outside top 10,000</span>}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </Card>
      {props.mwebFlows ? <MwebFlowsCard {...props.mwebFlows} title={`${name} and MWEB`} /> : null}
    </>
  );
}

export function NewLabelPage(props: { turnstileKey?: string; error?: string; values?: Record<string, string> }) {
  return (
    <div class="narrow">
      <div class="page-h">
        <h1>Submit a label</h1>
        <p class="muted">Know who controls a {C.name} address? Add it to the registry. Include a source link when you can; sourced labels earn trust faster.</p>
      </div>
      <Card>
        <LabelForm turnstileKey={props.turnstileKey} error={props.error} values={props.values} />
      </Card>
    </div>
  );
}

// ---------- admin ----------

export function AdminPage(props: { labels: Label[]; token: string; filter: string }) {
  return (
    <>
      <div class="page-h">
        <h1>Label moderation</h1>
        <div class="filters">
          {['recent', 'low', 'hidden'].map((f) => (
            <a class={props.filter === f ? 'on' : ''} href={`/admin?token=${encodeURIComponent(props.token)}&f=${f}`}>
              {f}
            </a>
          ))}
        </div>
      </div>
      <Card>
        <table class="tbl">
          <thead>
            <tr>
              <th>Label</th>
              <th>Address</th>
              <th>Source</th>
              <th class="r">Score</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {props.labels.map((l) => (
              <tr>
                <td>
                  <LabelChip label={l} />
                  {l.note ? <div class="small muted">{l.note}</div> : null}
                  {l.url ? (
                    <a class="small" href={l.url} rel="nofollow noopener" target="_blank">
                      {l.url}
                    </a>
                  ) : null}
                </td>
                <td>
                  <a class="mono small" href={`/address/${l.address}`}>
                    {shortHash(l.address, 10)}
                  </a>
                </td>
                <td>{l.source}</td>
                <td class="r">{l.score}</td>
                <td>{l.status}</td>
                <td>
                  <form method="post" action={`/admin/label/${l.id}?token=${encodeURIComponent(props.token)}`} class="inline">
                    <button name="action" value="verify" class="btn small">
                      verify
                    </button>
                    <button name="action" value="active" class="btn small ghost">
                      unverify
                    </button>
                    <button name="action" value="hide" class="btn small ghost">
                      hide
                    </button>
                    <button name="action" value="delete" class="btn small danger" data-confirm="Delete this label?">
                      delete
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

// ---------- api docs ----------

export function ApiPage(props: { base: string }) {
  const eps: [string, string][] = [
    ['/api/v1/rich-list?limit=100&offset=0', `Top 10,000 addresses with balance, rank and labels (up to ${LIMITS.free.rows} per call, ${LIMITS.pro.rows.toLocaleString('en-US')} with API Pro).`],
    ['/api/v1/address/{address}', 'Balance, totals and all labels for one address.'],
    ['/api/v1/labels?since={unix}&limit=500', `The whole registry, newest first. Use since= to sync incrementally (up to ${LIMITS.free.labels} per call, ${LIMITS.pro.labels.toLocaleString('en-US')} with API Pro).`],
    ['/api/v1/labels/{address}', 'Labels for one address.'],
    ['/api/v1/entity/{slug}', 'All addresses for one entity.'],
    ['/api/v1/tx/{txid}', 'Transaction with labels attached to every input and output.'],
    ['/api/v1/stats', 'Network stats and rich list distribution.'],
    ['/api/v1/whales?type=inflow&limit=50', `Whale alert: confirmed transfers of ${WHALE_MIN[C.id].toLocaleString('en-US')}+ ${C.ticker}, newest first, with labelled sender and receiver and a type (inflow, outflow, internal, whale, unknown). Filter by type, min (whole ${C.ticker}) and entity; page with before={unix} or offset.`],
    ['/api/v1/flows?range=7d', 'Exchange inflow, outflow and net flow per hour (24h) or day (7d, 30d), and per exchange.'],
    ['/whales.xml', 'RSS feed of whale transfers. Takes the same type, min and entity filters.'],
    ...(C.id === 'ltc'
      ? ([
          ['/api/v1/mweb', 'Coins held in MWEB and the last 24h of peg-ins, peg-outs, kernels and fees.'],
          ['/api/v1/mweb/flows/{address}', 'Peg-ins funded by, and peg-outs paid to, one address.'],
          ['/api/v1/fees', 'Recommended fee rates, projected next blocks and mempool size.'],
          ['/api/v1/mining?range=1w', 'Hashrate, difficulty adjustment estimate, miner revenue and the pool ranking (range 24h to all).'],
        ] as [string, string][])
      : []),
    ['POST /api/v1/labels', 'Submit a label. JSON body: {address, name, category, url?, note?}. Rate limited.'],
    ['POST /api/v1/labels/{id}/vote', 'JSON body: {value: 1 | -1}. One vote per client.'],
  ];
  return (
    <div class="narrow">
      <div class="page-h">
        <h1>{C.name} API</h1>
        <p class="muted">
          Free, JSON, CORS enabled, {LIMITS.free.perMin} requests a minute per IP and up to {LIMITS.free.rows} rich list rows per call. Labels are CC0: use them anywhere. Need more? <a href="/pricing" data-root>API Pro</a> raises the limits to {LIMITS.pro.perMin} a minute and {LIMITS.pro.rows.toLocaleString('en-US')} rows, and works on every chain. <a href="/developers" data-root>Keys and limits</a>.
        </p>
      </div>
      <Card>
        <table class="tbl">
          <tbody>
            {eps.map(([p, d]) => (
              <tr>
                <td class="mono small">{p.startsWith('POST') ? p : <a href={p.replace(/\{[^}]+\}/g, (m) => (m === '{address}' ? (C.id === 'doge' ? 'DEgDVFa2DoW1533dxeDVdTxQFhMzs1pMke' : 'LiDY79SxUJfjE6fyqyxXxh9kBpfi4sRoKf') : m === '{unix}' ? '0' : m))}>{p}</a>}</td>
                <td>{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p class="small muted">Categories: {Object.keys(CATEGORIES).join(', ')}.</p>
      </Card>
    </div>
  );
}

export function MessagePage(props: { title: string; body: string; q?: string }) {
  return (
    <div class="narrow center">
      <h1>{props.title}</h1>
      <p class="muted">{props.body}</p>
      <p>
        <a href="/">← Home</a>
      </p>
    </div>
  );
}

export function SearchPage(props: { q: string; labels: Label[] }) {
  return (
    <>
      <div class="page-h">
        <h1>Search: {props.q}</h1>
        <p class="muted">{props.labels.length ? `${props.labels.length} matching labels` : 'No address, transaction, block or label matched.'}</p>
      </div>
      {props.labels.length ? (
        <Card>
          <table class="tbl">
            <tbody>
              {props.labels.map((l) => (
                <tr>
                  <td>
                    <LabelChip label={l} link />
                  </td>
                  <td>
                    <a class="mono" href={`/address/${l.address}`}>
                      {l.address}
                    </a>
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

export { ago };
