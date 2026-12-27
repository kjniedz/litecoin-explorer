// Whale alert feed, exchange flows and the home page card. Colors use the existing CSS variables
// inline (no stylesheet changes): inflow to exchanges in --neg, outflow in --pos.
import type { Label } from '../lib/types';
import { C } from '../lib/coin';
import { compactLtc, date, LITOSHI, num, shortHash, usd } from '../lib/format';
import { entityName, FLOW_RANGES, KINDS, whaleMin, type Flows, type Kind, type WhaleRow } from '../lib/whales';
import { Addr, Card, Icon, Pager, Stat, Time } from './ui';
import { RangeTabs } from './charts';

type Coverage = { from: number | null; to: number | null; n: number; scanned_at: number | null; state: { head: number; tail: number; floor: number } | null };

const KIND_STYLE: Record<Kind, string> = {
  inflow: 'color:var(--neg);border-color:var(--neg)',
  outflow: 'color:var(--pos);border-color:var(--pos)',
  internal: '',
  whale: 'color:var(--s7);border-color:var(--s7)',
  unknown: '',
};

export function KindChip(props: { row: Pick<WhaleRow, 'kind' | 'from_entity' | 'to_entity'> }) {
  const k = props.row.kind;
  const text = k === 'internal' && props.row.from_entity && props.row.to_entity && props.row.from_entity !== props.row.to_entity ? 'Exchange to exchange' : KINDS[k];
  return (
    <span class={`chip ${k === 'unknown' || k === 'internal' ? 'auto' : ''}`} style={KIND_STYLE[k] ? `background:transparent;${KIND_STYLE[k]}` : undefined}>
      {text}
    </span>
  );
}

function usdOf(r: WhaleRow, price: number) {
  const v = r.usd ?? (price ? (r.amount / LITOSHI) * price : 0);
  return v ? usd(v) : null;
}

function Party(props: { addr: string | null; name: string | null; labels: Map<string, Label[]>; count: number; word: string }) {
  return (
    <span class="addr-wrap">
      {props.addr ? (
        props.labels.get(props.addr)?.length ? (
          <Addr address={props.addr} labels={props.labels} short />
        ) : (
          <>
            <Addr address={props.addr} short />
            {props.name ? <span class="chip">{props.name}</span> : null}
          </>
        )
      ) : (
        <span class="muted">{C.id === 'ltc' ? 'MWEB or non-standard' : 'non-standard'}</span>
      )}
      {props.count > 1 ? (
        <span class="muted small">
          {' '}
          +{num(props.count - 1)} {props.count - 1 === 1 ? props.word.replace(/s$/, '') : props.word}
        </span>
      ) : null}
    </span>
  );
}

/** Feed table. compact drops the block and fee columns for the home page card. */
export function WhaleTable(props: { rows: WhaleRow[]; labels: Map<string, Label[]>; price: number; compact?: boolean }) {
  if (!props.rows.length) return <p class="muted">No large transfers recorded yet. The scanner checks new blocks every few minutes.</p>;
  return (
    <div class="table-wrap">
      <table class="tbl whales">
        <thead>
          <tr>
            <th>When</th>
            <th class="r">Amount</th>
            <th>Type</th>
            <th>From</th>
            <th>To</th>
            {props.compact ? null : <th class="hide-m">Tx</th>}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r) => (
            <tr>
              <td class="small">
                <a href={`/tx/${r.txid}`} class="muted">
                  <Time ts={r.time} />
                </a>
              </td>
              <td class="r">
                <a href={`/tx/${r.txid}`} class="amt">
                  {Math.round(r.amount / LITOSHI).toLocaleString('en-US')}
                  <span class="unit"> {C.ticker}</span>
                </a>
                {usdOf(r, props.price) ? <div class="usd small muted">{usdOf(r, props.price)}</div> : null}
              </td>
              <td>
                <KindChip row={r} />
              </td>
              <td>
                <Party addr={r.from_addr} name={r.from_name} labels={props.labels} count={props.compact ? 0 : r.n_in} word="inputs" />
              </td>
              <td>
                <Party addr={r.to_addr} name={r.to_name} labels={props.labels} count={0} word="outputs" />
              </td>
              {props.compact ? null : (
                <td class="hide-m small">
                  <a class="mono" href={`/tx/${r.txid}`}>
                    {shortHash(r.txid, 6)}
                  </a>
                  <div class="muted">
                    <a class="muted" href={`/block/${r.height}`}>
                      #{num(r.height)}
                    </a>
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WhaleMovesCard(props: { rows: WhaleRow[]; labels: Map<string, Label[]>; price: number }) {
  return (
    <Card
      title="Latest whale moves"
      right={
        <>
          <a href="/flows">Exchange flows</a> · <a href="/whales">All whale moves →</a>
        </>
      }
    >
      <WhaleTable rows={props.rows} labels={props.labels} price={props.price} compact />
    </Card>
  );
}

const minPresets = () => [1, 10, 100].map((m) => whaleMin() * m);
const short = (n: number) => compactLtc(n * LITOSHI).replace(/\.0+(?=[KMB])|\.00$/, '');

function CoverageNote(props: { cov: Coverage }) {
  const c = props.cov;
  return (
    <p class="muted small">
      {c.n ? (
        <>
          {num(c.n)} transfers since {date(c.from).slice(0, 10)}
          {c.state ? <> · scanned up to block #{num(c.state.head)}</> : null}
          {c.scanned_at ? <> · checked <Time ts={c.scanned_at} /></> : null}
        </>
      ) : (
        'The first scan is still running.'
      )}
    </p>
  );
}

export function WhalesPage(props: {
  rows: WhaleRow[];
  labels: Map<string, Label[]>;
  price: number;
  page: number;
  pages: number;
  total: number;
  kind?: Kind;
  min: number;
  entity?: string;
  cov: Coverage;
}) {
  const q = (o: { kind?: string; min?: number; page?: number }) => {
    const p = new URLSearchParams();
    const kind = 'kind' in o ? o.kind : props.kind;
    const min = 'min' in o ? o.min : props.min;
    if (kind) p.set('type', kind);
    if (min && min > whaleMin()) p.set('min', String(min));
    if (props.entity) p.set('entity', props.entity);
    if (o.page && o.page > 1) p.set('page', String(o.page));
    const s = p.toString();
    return `/whales${s ? '?' + s : ''}`;
  };
  const rss = `/whales.xml${props.kind || props.min > whaleMin() ? `?${new URLSearchParams({ ...(props.kind ? { type: props.kind } : {}), ...(props.min > whaleMin() ? { min: String(props.min) } : {}) })}` : ''}`;
  return (
    <>
      <div class="page-h">
        <h1>
          {C.name} whale alert{props.entity ? `: ${entityName(null, props.entity)}` : ''}
        </h1>
        <p class="lead">
          Every confirmed {C.ticker} transfer of {num(whaleMin())}+ {C.ticker}, with the sending and receiving wallets named where the address is labelled. Exchange wallets come from published proof-of-reserves lists and the open label registry. Change returning to the sender is not counted.
        </p>
        <p class="small">
          <a href={rss}>RSS feed</a> · <a href="/api/v1/whales">JSON API</a> · <a href="/flows">Exchange flows</a>
          {props.entity ? (
            <>
              {' '}
              · <a href={`/entity/${props.entity}`}>{entityName(null, props.entity)} addresses</a> · <a href="/whales">All entities</a>
            </>
          ) : null}
        </p>
      </div>
      <nav class="filters" aria-label="Transfer type">
        <a href={q({ kind: undefined, page: 1 })} class={!props.kind ? 'on' : ''}>
          All
        </a>
        {(Object.keys(KINDS) as Kind[]).map((k) => (
          <a href={q({ kind: k, page: 1 })} class={props.kind === k ? 'on' : ''}>
            {KINDS[k]}
          </a>
        ))}
      </nav>
      <nav class="filters" aria-label="Minimum amount">
        {minPresets().map((m) => (
          <a href={q({ min: m, page: 1 })} class={props.min === m ? 'on' : ''}>
            {short(m)}+ {C.ticker}
          </a>
        ))}
        <span class="muted small">{num(props.total)} transfers</span>
      </nav>
      <Card>
        <WhaleTable rows={props.rows} labels={props.labels} price={props.price} />
        <Pager page={props.page} pages={props.pages} href={(p) => q({ page: p })} />
        <CoverageNote cov={props.cov} />
      </Card>
      <p class="muted small">
        Types: <b>exchange inflow</b> means coins reached a labelled exchange wallet from outside it, often ahead of a sale; <b>exchange outflow</b> left one, often a withdrawal to self custody; <b>exchange internal</b> moved between wallets of exchanges; <b>whale to whale</b> joined two large holders (labelled, or in the top 10,000); everything else is <b>unknown</b>. Deposits to unlabelled exchange deposit addresses show as unknown until someone labels them. <a href="/labels/new">Add a label</a>.
      </p>
    </>
  );
}

const RANGE_NAMES: Record<string, string> = { '24h': '24 hours', '7d': '7 days', '30d': '30 days' };

const cl = (v: number) => (v ? compactLtc(v) : '0');

/** Two-sided bars: exchange inflow up, outflow down, one bar per bucket. */
function FlowChart(props: { f: Flows }) {
  const bs = props.f.buckets;
  if (!bs.length || bs.every((b) => !b.inflow && !b.outflow)) {
    return (
      <div class="x-empty">
        <span class="x-empty-ic">
          <Icon name="exchange" size={18} />
        </span>
        <p>
          <b>No exchange transfers in this range</b>
        </p>
        <p class="muted small">Large moves into or out of labelled exchange wallets show up here as they are indexed. Try a longer range.</p>
      </div>
    );
  }
  const W = 800, H = 200, mid = H / 2;
  const max = Math.max(...bs.map((b) => Math.max(b.inflow, b.outflow)), 1);
  const bw = W / bs.length;
  const label = (t: number) => (props.f.bucket < 86400 ? date(t).slice(5, 16) : date(t).slice(0, 10));
  return (
    <figure class="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Exchange inflow and outflow">
        {bs.map((b, i) => {
          const hi = (b.inflow / max) * (mid - 4);
          const ho = (b.outflow / max) * (mid - 4);
          const x = (i * bw + bw * 0.15).toFixed(1);
          const w = Math.max(1, bw * 0.7).toFixed(1);
          const n = b.inflow - b.outflow;
          if (!b.scanned) {
            return (
              <g>
                <title>{`${label(b.t)}: not scanned yet (before the whale index starts)`}</title>
                <rect x={x} y={(mid - 3).toFixed(1)} width={w} height="6" class="flow-gap" />
              </g>
            );
          }
          const title = b.n ? `${label(b.t)}: ${cl(b.inflow)} in, ${cl(b.outflow)} out, net ${n > 0 ? '+' : ''}${cl(n)} ${C.ticker}` : `${label(b.t)}: none`;
          return (
            <g>
              <title>{title}</title>
              <rect x={x} y={(mid - hi).toFixed(1)} width={w} height={hi.toFixed(1)} style="fill:var(--neg);opacity:.8" />
              <rect x={x} y={mid.toFixed(1)} width={w} height={ho.toFixed(1)} style="fill:var(--pos);opacity:.8" />
            </g>
          );
        })}
        <line x1="0" x2={W} y1={mid} y2={mid} class="chart-mid" />
      </svg>
      <figcaption class="chart-axis muted small">
        <span>{label(bs[0].t)}</span>
        <span>
          <span class="key" style="background:var(--neg)" /> into exchanges · <span class="key" style="background:var(--pos)" /> out of exchanges
          {bs.some((b) => !b.scanned) ? (
            <>
              {' '}
              · <span class="key flow-gap" /> not scanned yet
            </>
          ) : null}{' '}
          · peak {compactLtc(max)} {C.ticker}
        </span>
        <span>{label(bs[bs.length - 1].t)}</span>
      </figcaption>
    </figure>
  );
}

function Net(props: { v: number; price: number }) {
  if (!props.v) return <span class="muted">0</span>;
  return (
    <span class={props.v > 0 ? 'neg' : 'pos'} title={props.price ? usd((props.v / LITOSHI) * props.price) : undefined}>
      {props.v > 0 ? '+' : '-'}
      {compactLtc(Math.abs(props.v))}
    </span>
  );
}

export function FlowsPage(props: { f: Flows; price: number; cov: Coverage }) {
  const f = props.f;
  const net = f.inflow - f.outflow;
  const p = props.price;
  const u = (v: number) => (p && v ? usd((v / LITOSHI) * p) : undefined);
  return (
    <>
      <div class="page-h">
        <h1>{C.name} exchange flows</h1>
        <p class="lead">
          How much {C.ticker} moved into and out of labelled exchange wallets, per day and per exchange. Net inflow (more coins arriving at exchanges) often comes before selling; net outflow usually means withdrawals to self custody.
        </p>
      </div>
      <div class="tabs-row">
        <RangeTabs ranges={FLOW_RANGES} on={f.range} href={(r) => `/flows?range=${r}`} names={RANGE_NAMES} />
      </div>
      <div class="stats">
        <Stat label={`Into exchanges, ${f.range}`} value={`${cl(f.inflow)} ${C.ticker}`} sub={u(f.inflow)} />
        <Stat label={`Out of exchanges, ${f.range}`} value={`${cl(f.outflow)} ${C.ticker}`} sub={u(f.outflow)} />
        <Stat label="Net flow" value={<><Net v={net} price={p} /> {C.ticker}</>} sub={net > 0 ? 'net inflow to exchanges' : net < 0 ? 'net outflow from exchanges' : 'balanced'} />
        <Stat label="Transfers counted" value={num(f.n)} sub={`${num(whaleMin())}+ ${C.ticker} each`} />
      </div>
      <Card title={`Inflow and outflow per ${f.bucket < 86400 ? 'hour' : 'day'}`} right={<span class="muted small">{RANGE_NAMES[f.range]}</span>}>
        <FlowChart f={f} />
      </Card>
      <Card title="By exchange" right={<a href="/whales?type=inflow">Inflow transfers →</a>}>
        {f.entities.length ? (
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Exchange</th>
                  <th class="r">Inflow</th>
                  <th class="r">Outflow</th>
                  <th class="r">Net ({C.ticker})</th>
                  <th class="r hide-s">Transfers</th>
                </tr>
              </thead>
              <tbody>
                {f.entities.map((e) => (
                  <tr>
                    <td>
                      <a href={`/whales?entity=${encodeURIComponent(e.entity)}`}>{e.name}</a>{' '}
                      <a class="muted small" href={`/entity/${e.entity}`}>
                        addresses
                      </a>
                    </td>
                    <td class="r" title={u(e.inflow)}>
                      {compactLtc(e.inflow)}
                    </td>
                    <td class="r" title={u(e.outflow)}>
                      {compactLtc(e.outflow)}
                    </td>
                    <td class="r">
                      <Net v={e.inflow - e.outflow} price={p} />
                    </td>
                    <td class="r hide-s">{num(e.n_in + e.n_out)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="muted">No transfers to or from labelled exchange wallets in this range yet.</p>
        )}
      </Card>
      <p class="muted small">
        Counted from transfers of {num(whaleMin())}+ {C.ticker} where one side is a labelled exchange wallet. Smaller transfers and unlabelled deposit addresses are not included, so this shows the direction of large money, not every coin. A move between two different exchanges counts as outflow for one and inflow for the other.
      </p>
      <CoverageNote cov={props.cov} />
    </>
  );
}

// ---------- RSS ----------

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function who(name: string | null, entity: string | null, addr: string | null) {
  if (name || entity) return entityName(name, entity);
  return addr ? `${addr.slice(0, 8)}…${addr.slice(-4)}` : 'unknown';
}

export function whaleTitle(r: WhaleRow, price: number): string {
  const amt = Math.round(r.amount / LITOSHI).toLocaleString('en-US');
  const v = r.usd ?? (price ? (r.amount / LITOSHI) * price : 0);
  return `${amt} ${C.ticker}${v ? ` (${usd(v)})` : ''} moved from ${who(r.from_name, r.from_entity, r.from_addr)} to ${who(r.to_name, r.to_entity, r.to_addr)}`;
}

export function whalesRss(rows: WhaleRow[], o: { siteUrl: string; title: string; self: string; price: number }): string {
  const base = o.siteUrl.replace(/\/$/, '');
  const items = rows
    .map((r) => {
      const link = `${base}/tx/${r.txid}`;
      const desc = `${KINDS[r.kind]}. Block ${r.height}, ${r.n_in} inputs, ${r.n_out} outputs.`;
      return `<item><title>${xml(whaleTitle(r, o.price))}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><pubDate>${new Date(r.time * 1000).toUTCString()}</pubDate><category>${xml(KINDS[r.kind])}</category><description>${xml(desc)}</description></item>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${xml(o.title)}</title><link>${base}/whales</link><atom:link href="${xml(o.self)}" rel="self" type="application/rss+xml"/><description>${xml(`Large ${C.name} transfers (${num(whaleMin())}+ ${C.ticker}) with exchange and wallet labels.`)}</description><language>en</language><ttl>5</ttl>${items}</channel></rss>`;
}

