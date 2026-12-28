import type { Child } from 'hono/jsx';
import { C } from '../lib/coin';
import type { Label } from '../lib/types';
import { CATEGORIES } from '../lib/types';
import { ltcParts, usd, shortHash, ago, date, LITOSHI } from '../lib/format';
import type { Tx } from '../lib/chain';
import { netFor, isCoinbase, mwebHint, txTotalOut } from '../lib/chain';
import { raw } from 'hono/html';
import { TimeChart } from './charts';
import { qrSvg } from '../lib/qr';

/** A coin amount. `dp` fixes the decimals (rounded, zero padded) so a column of amounts lines up. */
export function Amount(props: { lit: number; unit?: boolean; signed?: boolean; cls?: string; dp?: number }) {
  const [w, f] = props.dp === undefined ? ltcParts(props.lit) : fixedParts(props.lit, props.dp);
  const sign = props.signed && props.lit > 0 ? '+' : '';
  return (
    <span class={`amt ${props.cls ?? ''}`}>
      {sign}
      {w}
      <span class="frac">{f}</span>
      {props.unit === false ? null : <span class="unit"> {C.ticker}</span>}
    </span>
  );
}

function fixedParts(lit: number, dp: number): [string, string] {
  const step = 10 ** (8 - dp);
  const [w, f] = ltcParts(Math.round(lit / step) * step);
  return [w, dp > 0 ? '.' + (f.slice(1) + '0'.repeat(dp)).slice(0, dp) : ''];
}

export function Usd(props: { lit: number; price: number }) {
  if (!props.price) return null;
  return <span class="usd">{usd((props.lit / LITOSHI) * props.price)}</span>;
}

export function LabelChip(props: { label: Label; link?: boolean }) {
  const l = props.label;
  const cls = `chip cat-${l.category} ${l.status === 'verified' ? 'verified' : ''} src-${l.source}`;
  const title = `${CATEGORIES[l.category] ?? l.category} · ${l.status === 'verified' ? 'verified' : l.source}${l.source === 'community' ? ` · score ${l.score}` : ''}`;
  const icon = CAT_ICON[l.category];
  const inner = (
    <>
      {l.status === 'verified' ? <span class="tick" aria-label="verified">✓</span> : icon ? <Icon name={icon} /> : null}
      {l.name}
    </>
  );
  if (props.link && l.entity) {
    return (
      <a class={cls} href={`/entity/${l.entity}`} title={title}>
        {inner}
      </a>
    );
  }
  return (
    <span class={cls} title={title}>
      {inner}
    </span>
  );
}

export function AutoTag(props: { text: string; title?: string }) {
  const icon: IconName | null = /^Whale/.test(props.text) ? 'whale' : /^Dormant/.test(props.text) ? 'moon' : /activity/i.test(props.text) ? 'pulse' : null;
  return (
    <span class="chip auto" title={props.title ?? 'Automatic tag from on-chain activity'}>
      {icon ? <Icon name={icon} /> : null}
      {props.text}
    </span>
  );
}

/** Address link with its top label. */
export function Addr(props: { address?: string; labels?: Map<string, Label[]>; self?: string; short?: boolean; max?: number }) {
  const a = props.address;
  if (!a) return <span class="muted">non-standard</span>;
  const ls = props.labels?.get(a) ?? [];
  const max = props.max ?? 1;
  const shown = ls.slice(0, max);
  const isSelf = props.self === a;
  return (
    <span class="addr-wrap">
      {isSelf ? (
        <span class="addr self mono">{props.short ? shortHash(a, 10) : a}</span>
      ) : (
        <a class="addr mono" href={`/address/${a}`}>
          {props.short ? shortHash(a, 10) : a}
        </a>
      )}
      {shown.map((l) => (
        <LabelChip label={l} link />
      ))}
      {ls.length > max ? <span class="chip more">+{ls.length - max}</span> : null}
    </span>
  );
}

export function TxLink(props: { txid: string; short?: boolean }) {
  return (
    <a class="mono" href={`/tx/${props.txid}`}>
      {props.short === false ? props.txid : shortHash(props.txid, 10)}
    </a>
  );
}

export function Copy(props: { text: string; label?: string }) {
  return (
    <button class="copy" type="button" data-copy={props.text} aria-label={props.label ?? 'Copy to clipboard'} title={props.label ?? 'Copy'}>
      <Icon name="copy" />
    </button>
  );
}

export function Card(props: { title?: Child; right?: Child; children: Child; cls?: string }) {
  return (
    <section class={`card ${props.cls ?? ''}`}>
      {props.title ? (
        <div class="card-h">
          <h2>{props.title}</h2>
          {props.right ? <div class="card-r">{props.right}</div> : null}
        </div>
      ) : null}
      {props.children}
    </section>
  );
}

/** A plain headline number (the StatTile without change pill or sparkline). */
export function Stat(props: { label: string; value: Child; sub?: Child }) {
  return <StatTile label={props.label} value={props.value} sub={props.sub} />;
}

export function Delta(props: { now: number; then: number | null; price?: number }) {
  if (props.then === null || props.then === undefined) return <span class="muted">-</span>;
  const d = props.now - props.then;
  if (d === 0) return <span class="muted">0</span>;
  if (Math.abs(d) < LITOSHI / 100) return <span class="muted" title={`${d > 0 ? '+' : ''}${(d / LITOSHI).toFixed(8)}`}>~0</span>;
  return (
    <span class={d > 0 ? 'pos' : 'neg'} title={props.price ? usd((d / LITOSHI) * props.price) : undefined}>
      {d > 0 ? '+' : ''}
      {Math.abs(d / LITOSHI) >= 1000
        ? (d / LITOSHI).toLocaleString('en-US', { maximumFractionDigits: 0 })
        : (d / LITOSHI).toLocaleString('en-US', { maximumFractionDigits: 2 })}
    </span>
  );
}

export function Pager(props: { page: number; pages: number; href: (p: number) => string }) {
  const { page, pages } = props;
  if (pages <= 1) return null;
  const nums: number[] = [];
  for (let p = Math.max(1, page - 2); p <= Math.min(pages, page + 2); p++) nums.push(p);
  return (
    <nav class="pager">
      {page > 1 ? <a href={props.href(page - 1)}>← Prev</a> : <span class="muted">← Prev</span>}
      {nums[0] > 1 ? <a href={props.href(1)}>1</a> : null}
      {nums[0] > 2 ? <span class="muted">…</span> : null}
      {nums.map((p) => (p === page ? <strong>{p}</strong> : <a href={props.href(p)}>{p}</a>))}
      {nums[nums.length - 1] < pages - 1 ? <span class="muted">…</span> : null}
      {nums[nums.length - 1] < pages ? <a href={props.href(pages)}>{pages}</a> : null}
      {page < pages ? <a href={props.href(page + 1)}>Next →</a> : <span class="muted">Next →</span>}
    </nav>
  );
}

export function Time(props: { ts?: number | null }) {
  if (!props.ts) return <span class="muted">pending</span>;
  return (
    <time datetime={new Date(props.ts * 1000).toISOString()} title={date(props.ts)} data-ago={props.ts}>
      {ago(props.ts)}
    </time>
  );
}

/**
 * A transaction as a flow: inputs on the left, outputs on the right, labels inline.
 * `self` highlights one address (address pages); `max` collapses long lists.
 */
export function TxFlow(props: { tx: Tx; labels: Map<string, Label[]>; self?: string; tip: number; price: number; max?: number }) {
  const { tx, self } = props;
  const max = props.max ?? 6;
  const cb = isCoinbase(tx);
  const net = self ? netFor(tx, self) : null;
  const conf = tx.status.confirmed && tx.status.block_height ? props.tip - tx.status.block_height + 1 : 0;
  const mweb = mwebHint(tx);
  const ins = tx.vin.slice(0, max);
  const outs = tx.vout.slice(0, max);
  return (
    <article class="tx">
      <header class="tx-h">
        <TxLink txid={tx.txid} />
        <span class="tx-meta">
          {cb ? <span class="chip auto">coinbase</span> : null}
          {mweb ? <span class="chip mweb">{mweb}</span> : null}
          {tx.status.confirmed ? (
            <a class="muted" href={`/block/${tx.status.block_height}`}>
              #{tx.status.block_height}
            </a>
          ) : (
            <span class="chip pending">unconfirmed</span>
          )}
          <Time ts={tx.status.block_time} />
        </span>
        {net !== null ? (
          <span class={`tx-net ${net >= 0 ? 'pos' : 'neg'}`}>
            <Amount lit={net} signed />
          </span>
        ) : (
          <span class="tx-net">
            <Amount lit={txTotalOut(tx)} />
          </span>
        )}
      </header>
      <div class="tx-io">
        <ul class="io">
          {cb ? (
            <li>
              <span class="muted">Newly minted coins + fees</span>
            </li>
          ) : (
            ins.map((i) => (
              <li class={i.prevout?.scriptpubkey_address === self ? 'me' : ''}>
                <Addr address={i.prevout?.scriptpubkey_address} labels={props.labels} self={self} short />
                <Amount lit={i.prevout?.value ?? 0} cls="r" />
              </li>
            ))
          )}
          {tx.vin.length > max ? (
            <li class="muted">
              <a href={`/tx/${tx.txid}`}>+{tx.vin.length - max} more inputs</a>
            </li>
          ) : null}
        </ul>
        <div class="arrow" aria-hidden="true">
          →
        </div>
        <ul class="io">
          {outs.map((o) => (
            <li class={o.scriptpubkey_address === self ? 'me' : ''}>
              {o.scriptpubkey_address ? (
                <Addr address={o.scriptpubkey_address} labels={props.labels} self={self} short />
              ) : (
                <span class="muted">{o.scriptpubkey_type === 'op_return' ? 'OP_RETURN' : o.scriptpubkey_type}</span>
              )}
              <Amount lit={o.value} cls="r" />
            </li>
          ))}
          {tx.vout.length > max ? (
            <li class="muted">
              <a href={`/tx/${tx.txid}`}>+{tx.vout.length - max} more outputs</a>
            </li>
          ) : null}
        </ul>
      </div>
      <footer class="tx-f muted">
        {cb ? null : <>Fee <Amount lit={tx.fee} /> · {(tx.fee / (tx.weight / 4)).toFixed(1)} {C.small}/vB · </>}
        {tx.status.confirmed ? `${conf.toLocaleString("en-US")} confirmation${conf === 1 ? '' : 's'}` : 'in mempool'}
      </footer>
    </article>
  );
}

/** Line chart from [x(unix), y] points: a single-series TimeChart (gradient area, axes, hover). */
/** `zero` keeps 0 on the Y axis (balances), so a tiny change on a big balance is not drawn as a cliff. */
export function LineChart(props: { points: [number, number][]; height?: number; step?: boolean; zero?: boolean; fmt?: (y: number) => string; label?: string; color?: string }) {
  const pts = props.points;
  if (pts.length < 2) return <p class="muted small">Not enough history for a chart yet.</p>;
  const fmt = props.fmt ?? ((y: number) => String(y));
  return (
    <TimeChart
      s={{ x: pts.map((p) => p[0]), ys: { v: pts.map((p) => p[1]) } }}
      lines={[{ key: 'v', name: props.label ?? 'Value', color: props.color ?? 'accent' }]}
      fmt={fmt}
      step={props.step}
      zero={props.zero}
      height={props.height ?? 200}
      label={props.label ?? 'History'}
    />
  );
}

// ======================================================================================
// Design system components (Phase 1). Nothing below reads the active coin (C): every chain
// specific value comes in through props, so the Esplora explorers can reuse them as is.
// ======================================================================================

const ICONS = {
  copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
  exchange: '<path d="M4 9h13l-3-3M20 15H7l3 3"/>',
  bank: '<path d="M4 10l8-5 8 5M6 10v7M10 10v7M14 10v7M18 10v7M4 19h16"/>',
  miner: '<path d="M14.5 5.5c2.5.5 4.5 2.5 5 5M14.5 5.5L4 16l3 3L17.5 8.5M14.5 5.5l3 3"/>',
  whale: '<path d="M3 13c0 3.5 3.5 6 8 6 5 0 8-3 8-7 0-1.5 1.5-3 3-3-1.5-1-3.5-.5-4.5.5C16 7 13 6 10.5 6 6 6 3 9 3 13z"/><circle cx="8" cy="12" r=".6" fill="currentColor"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9.5 12l2 2 3.5-3.5"/>',
  flame: '<path d="M12 21c-3.5 0-6-2.4-6-5.6 0-3.4 2.6-5 3.4-8.4C11.8 8.6 13 10.4 13 12c1-.6 1.6-1.8 1.6-3.2C16.8 10.4 18 13 18 15.4 18 18.6 15.5 21 12 21z"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  moon: '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5 7.5 7.5 0 1 0 19 14.5z"/>',
  pulse: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
  card: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/>',
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M4 7l8 6 8-6"/>',
} as const;
export type IconName = keyof typeof ICONS;

/** Inline stroke icon in currentColor (decorative unless `label` is given). */
export function Icon(props: { name: IconName; size?: number; label?: string }) {
  const s = props.size ?? 14;
  return raw(
    `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ${
      props.label ? `role="img" aria-label="${props.label.replace(/"/g, '&quot;')}"` : 'aria-hidden="true"'
    }>${ICONS[props.name]}</svg>`,
  );
}

/** Label category to chip icon. */
export const CAT_ICON: Record<string, IconName> = {
  exchange: 'exchange',
  custodian: 'bank',
  fund: 'bank',
  miner: 'miner',
  payments: 'card',
  bridge: 'link',
  service: 'cube',
  individual: 'whale',
  hack: 'alert',
  burn: 'flame',
  mweb: 'shield',
};

// ---------- search hero ----------

/**
 * Big search band for home pages. "/" focuses it (public/app.js prefers [data-hero-search] over the
 * header box); example queries are plain links so they work without JS.
 */
export function SearchHero(props: { title: Child; lead?: Child; placeholder: string; hint?: string; examples?: [string, string][]; action?: string; q?: string; children?: Child }) {
  return (
    <section class="search-hero">
      <div class="sh-in">
        <h1 class="sh-title">{props.title}</h1>
        {props.lead ? <p class="sh-lead">{props.lead}</p> : null}
        <form class="sh-form" action={props.action ?? '/search'} method="get" role="search">
          <label class="sr-only" for="hero-q">
            {props.placeholder}
          </label>
          <span class="sh-ic">
            <Icon name="search" size={18} />
          </span>
          <input id="hero-q" name="q" type="search" value={props.q ?? ''} placeholder={props.placeholder} autocomplete="off" spellcheck={false} data-hero-search />
          <kbd class="sh-kbd" title="Press / to search">/</kbd>
          <button class="sh-go" type="submit">
            Search
          </button>
        </form>
        {props.hint || props.examples?.length ? (
          <div class="sh-meta small">
            {props.hint ? <span class="sh-hint">{props.hint}</span> : null}
            {props.examples?.length ? (
              <span class="sh-ex">
                <span class="muted">Try</span>
                {props.examples.map(([label, href]) => (
                  <a href={href}>{label}</a>
                ))}
              </span>
            ) : null}
          </div>
        ) : null}
        {props.children}
      </div>
    </section>
  );
}

/** The same hero band without a search box (coming-soon and landing pages); children go under the lead. */
export function HeroBand(props: { kicker?: Child; title: Child; lead?: Child; children?: Child }) {
  return (
    <section class="search-hero hero-band">
      <div class="sh-in">
        {props.kicker ? <p class="sh-kicker">{props.kicker}</p> : null}
        <h1 class="sh-title">{props.title}</h1>
        {props.lead ? <p class="sh-lead">{props.lead}</p> : null}
        {props.children}
      </div>
    </section>
  );
}

/** Launch-news email form in the hero search style. POSTs to /notify; `website` is a bot trap. */
export function SignupForm(props: { button: string; note?: Child }) {
  return (
    <>
      <form class="sh-form" method="post" action="/notify">
        <label class="sr-only" for="notify-email">
          Email for launch news
        </label>
        <span class="sh-ic">
          <Icon name="mail" size={18} />
        </span>
        <input id="notify-email" type="email" name="email" required placeholder="you@example.com" autocomplete="email" />
        <input type="text" name="website" tabindex={-1} autocomplete="off" class="trap" aria-hidden="true" />
        <button class="sh-go" type="submit">
          {props.button}
        </button>
      </form>
      {props.note ? <div class="sh-meta small">{props.note}</div> : null}
    </>
  );
}

// ---------- sparkline + stat tile ----------

let sparkSeq = 0;

/** Server-rendered sparkline (accent line + soft gradient). Needs 2+ finite values. */
export function Sparkline(props: { values: number[]; width?: number; height?: number; label?: string }) {
  const v = props.values.filter((x) => Number.isFinite(x));
  if (v.length < 2) return null;
  const W = props.width ?? 120, H = props.height ?? 34, pad = 2;
  const lo = Math.min(...v), hi = Math.max(...v);
  const sx = (i: number) => (i / (v.length - 1)) * W;
  const sy = (y: number) => (hi === lo ? H / 2 : pad + (1 - (y - lo) / (hi - lo)) * (H - pad * 2));
  const pts = v.map((y, i) => `${sx(i).toFixed(1)},${sy(y).toFixed(1)}`);
  const id = `spk${++sparkSeq}`;
  return raw(
    `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" ${props.label ? `role="img" aria-label="${props.label.replace(/"/g, '&quot;')}"` : 'aria-hidden="true"'}>` +
      `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".28"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>` +
      `<path d="M0,${H}L${pts.join('L')}L${W},${H}Z" fill="url(#${id})"/>` +
      `<path d="M${pts.join('L')}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`,
  );
}

/** "+1.24%" pill, green up / red down. `invert` for numbers where up is bad (fees, mempool). */
export function ChangePill(props: { pct: number | null | undefined; invert?: boolean; title?: string }) {
  const p = props.pct;
  if (p === null || p === undefined || !Number.isFinite(p)) return null;
  const flat = Math.abs(p) < 0.005;
  const good = props.invert ? p < 0 : p > 0;
  const cls = flat ? 'flat' : good ? 'up' : 'down';
  const txt = `${p > 0 && !flat ? '+' : ''}${Math.abs(p) >= 100 ? p.toFixed(0) : p.toFixed(2)}%`;
  return (
    <span class={`pill ${cls}`} title={props.title ?? 'Change over 24 hours'}>
      {flat ? '' : p > 0 ? '▲ ' : '▼ '}
      {txt}
    </span>
  );
}

/** A headline number: label, big value, 24h change pill, optional 7 day sparkline and a sub line. */
export function StatTile(props: { label: Child; value: Child; sub?: Child; change?: number | null; invert?: boolean; spark?: number[] | null; sparkLabel?: string; href?: string; cls?: string }) {
  const body = (
    <>
      <div class="st-top">
        <span class="st-l">{props.label}</span>
        <ChangePill pct={props.change} invert={props.invert} />
      </div>
      <div class="st-v">{props.value}</div>
      <div class="st-bottom">
        {props.sub ? <div class="st-s">{props.sub}</div> : <span />}
        {props.spark && props.spark.length > 1 ? <Sparkline values={props.spark} label={props.sparkLabel} /> : null}
      </div>
    </>
  );
  return props.href ? (
    <a class={`st ${props.cls ?? ''}`} href={props.href}>
      {body}
    </a>
  ) : (
    <div class={`st ${props.cls ?? ''}`}>{body}</div>
  );
}

// ---------- block rail ----------

export interface RailMined {
  height: number;
  href: string;
  txs: number;
  ts: number;
  fill: number; // 0..1 of the max block size (or of the largest block shown)
  size?: number;
  medianFee?: number | null;
  pool?: string | null;
}
export interface RailPending {
  label: string; // "Next block", "+2"
  txs: number;
  fill: number;
  etaSec: number;
  medianFee?: number | null;
  range?: [number, number] | null;
}

/** Fee rate to one of six heat steps (same thresholds on every chain, in the chain's small unit per vB). */
export function feeStep(rate: number | null | undefined): number {
  if (rate === null || rate === undefined) return 0;
  const edges = [1.5, 3, 6, 12, 30];
  let i = 0;
  while (i < edges.length && rate >= edges[i]) i++;
  return i;
}

const rateTxt = (r: number) => (r >= 100 ? r.toFixed(0) : r >= 10 ? r.toFixed(1) : r.toFixed(r < 1 ? 2 : 1));
const etaTxt = (s: number) => (s < 90 ? '~1 min' : s < 5400 ? `~${Math.round(s / 60)} min` : `~${(s / 3600).toFixed(1)} h`);
const bytesTxt = (b: number) => (b >= 1e6 ? (b / 1e6).toFixed(2) + ' MB' : b >= 1e3 ? (b / 1e3).toFixed(1) + ' kB' : b + ' B');

/**
 * Projected blocks (left, colored by median fee) and mined blocks (right) as cubes, mempool.space style.
 * With `live`, public/app.js swaps the rail when a newer block appears (data-live-blocks).
 * `nextSince`: timestamp of the latest block, for a ticking "next block" cube when no projection exists.
 */
export function BlockRail(props: { pending?: RailPending[]; mined: RailMined[]; feeUnit?: string; blockSeconds: number; live?: boolean; nextSince?: number | null; title?: Child; right?: Child }) {
  const tip = props.mined[0]?.height ?? 0;
  const unit = props.feeUnit ?? '';
  const pending = (props.pending ?? []).slice(0, 4);
  return (
    <section class="rail-card" aria-label="Blocks">
      <div class="rail-h">
        <h2>{props.title ?? 'Blocks'}</h2>
        <div class="rail-r small">
          {props.live ? (
            <span class="live" data-live-status>
              <i></i> Live
            </span>
          ) : null}
          {props.right}
        </div>
      </div>
      <div data-live-blocks={props.live ? '1' : undefined} data-tip={tip} data-interval={props.blockSeconds}>
        <div class="rail" tabindex={0} aria-label="Pending and recent blocks, scroll sideways for more">
          {pending.length ? (
            <div class="rail-side pending">
              {[...pending].reverse().map((b) => (
                <div class={`cube pend fee-${feeStep(b.medianFee)}`} title={b.medianFee !== null && b.medianFee !== undefined ? `Median ${rateTxt(b.medianFee)} ${unit}` : undefined}>
                  <span class="cube-fill" style={`height:${Math.round(Math.min(1, Math.max(0.04, b.fill)) * 100)}%`} />
                  <span class="cube-in">
                    <span class="cube-k">{b.label}</span>
                    {b.medianFee !== null && b.medianFee !== undefined ? (
                      <b class="cube-v">
                        ~{rateTxt(b.medianFee)} <small>{unit}</small>
                      </b>
                    ) : (
                      <b class="cube-v">pending</b>
                    )}
                    {b.range ? (
                      <span class="cube-s">
                        {rateTxt(b.range[0])} - {rateTxt(b.range[1])}
                      </span>
                    ) : null}
                    <span class="cube-s">{b.txs.toLocaleString('en-US')} txs</span>
                    <span class="cube-s cube-eta">in {etaTxt(b.etaSec)}</span>
                  </span>
                </div>
              ))}
            </div>
          ) : props.nextSince ? (
            <div class="rail-side pending">
              <div class="cube next">
                <span class="cube-in">
                  <span class="cube-k">Next block</span>
                  <b class="cube-v" data-since={props.nextSince}>
                    {ago(props.nextSince).replace(' ago', '')}
                  </b>
                  <span class="cube-s">since the last block</span>
                  <span class="cube-s cube-eta">target {etaTxt(props.blockSeconds)}</span>
                  <span class="nb-bar" data-nb={props.nextSince} data-target={props.blockSeconds}>
                    <i></i>
                  </span>
                </span>
              </div>
            </div>
          ) : null}
          {pending.length || props.nextSince ? <span class="rail-div" aria-hidden="true" /> : null}
          <div class="rail-side mined">
            {props.mined.map((b) => (
              <a class="cube mined" href={b.href} data-h={b.height} aria-label={`Block ${b.height.toLocaleString('en-US')}`}>
                <span class="cube-fill" style={`height:${Math.round(Math.min(1, Math.max(0.04, b.fill)) * 100)}%`} />
                <span class="cube-in">
                  <span class="cube-k">#{b.height.toLocaleString('en-US')}</span>
                  {b.medianFee !== null && b.medianFee !== undefined ? (
                    <b class="cube-v">
                      ~{rateTxt(b.medianFee)} <small>{unit}</small>
                    </b>
                  ) : (
                    <b class="cube-v">
                      {b.txs.toLocaleString('en-US')} <small>{b.txs === 1 ? 'tx' : 'txs'}</small>
                    </b>
                  )}
                  {b.medianFee !== null && b.medianFee !== undefined ? <span class="cube-s">{b.txs.toLocaleString('en-US')} {b.txs === 1 ? 'tx' : 'txs'}</span> : b.size ? <span class="cube-s">{bytesTxt(b.size)}</span> : null}
                  {b.pool ? <span class="cube-s cube-pool">{b.pool}</span> : null}
                  <span class="cube-s cube-age">
                    <Time ts={b.ts} />
                  </span>
                </span>
              </a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

// ---------- identicon, QR ----------

function hash32(s: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Deterministic 5x5 mirrored identicon from the address string (a visual checksum, not a logo). */
export function Identicon(props: { seed: string; size?: number }) {
  const s = props.size ?? 56;
  const h1 = hash32(props.seed), h2 = hash32(props.seed, 0x9e3779b9);
  const hue = h1 % 360;
  const fg = `hsl(${hue} 62% 48%)`;
  const bg = `hsl(${(hue + 180) % 360} 40% 92%)`;
  let cells = '';
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      const bit = ((y * 3 + x) < 16 ? h2 >>> (y * 3 + x) : h1 >>> (y * 3 + x - 16)) & 1;
      if (!bit) continue;
      cells += `<rect x="${x + 1}" y="${y + 1}" width="1" height="1"/>`;
      if (x < 2) cells += `<rect x="${5 - x}" y="${y + 1}" width="1" height="1"/>`;
    }
  }
  return raw(
    `<svg class="identicon" width="${s}" height="${s}" viewBox="0 0 7 7" shape-rendering="crispEdges" aria-hidden="true"><rect width="7" height="7" fill="${bg}"/><g fill="${fg}">${cells}</g></svg>`,
  );
}

/** QR button with a popover (no JS: a <details>), holding a payment URI QR and the plain address. */
export function QrPopover(props: { text: string; uri?: string; label?: string }) {
  return (
    <details class="qr-pop">
      <summary class="icon-btn" aria-label={props.label ?? 'Show QR code'} title={props.label ?? 'QR code'}>
        <Icon name="qr" size={16} />
      </summary>
      <div class="qr-panel" role="dialog" aria-label="QR code">
        <div class="qr">{raw(qrSvg(props.uri ?? props.text, 4))}</div>
        <div class="mono small break">{props.text}</div>
      </div>
    </details>
  );
}

// ---------- address header ----------

/**
 * The top of an address page: identicon, full address with copy and QR, label and tag chips, rank
 * badge, balance in coins and USD, and an optional 90 day balance chart.
 */
export function AddressHeader(props: {
  address: string;
  kind?: string; // "P2WPKH (bech32)"
  ticker: string;
  uriScheme?: string; // litecoin
  rank?: number | null;
  rankHref?: string;
  chips?: Child;
  balance: Child; // formatted coin amount
  usd?: Child;
  pending?: Child;
  facts?: [string, Child][];
  chart?: Child;
  chartTitle?: Child;
  chartNote?: Child;
}) {
  const a = props.address;
  return (
    <section class="addr-head">
      <div class="ah-main">
        <Identicon seed={a} size={56} />
        <div class="ah-id">
          <div class="ah-kicker">
            <span>Address</span>
            {props.kind ? <span class="muted">{props.kind}</span> : null}
            {props.rank ? (
              <a class="rank-badge" href={props.rankHref ?? '#'} title="Position in the rich list">
                Rank #{props.rank.toLocaleString('en-US')}
              </a>
            ) : null}
          </div>
          {/* The heading holds the address once; the copy and QR tools (which repeat it) sit beside it. */}
          <div class="ah-addr mono">
            <h1 class="break">{a}</h1>
            <span class="ah-tools">
              <Copy text={a} label="Copy address" />
              <QrPopover text={a} uri={props.uriScheme ? `${props.uriScheme}:${a}` : a} label="Show address QR code" />
            </span>
          </div>
          {props.chips ? <div class="chips">{props.chips}</div> : null}
        </div>
        <div class="ah-bal">
          <div class="st-l">Balance</div>
          <div class="ah-bal-v">{props.balance}</div>
          {props.usd ? <div class="ah-usd">{props.usd}</div> : null}
          {props.pending ? <div class="small muted">{props.pending}</div> : null}
        </div>
      </div>
      {props.facts?.length ? (
        <dl class="ah-facts">
          {props.facts.map(([k, v]) => (
            <div>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {props.chart ? (
        <div class="ah-chart">
          <div class="ah-chart-h">
            <h2>{props.chartTitle ?? 'Balance, last 90 days'}</h2>
            {props.chartNote ? <span class="muted small">{props.chartNote}</span> : null}
          </div>
          {props.chart}
        </div>
      ) : null}
    </section>
  );
}

// ---------- error, skeleton ----------

/** Friendly card for upstream failures: what happened, the status, and a retry link. */
export function RetryCard(props: { status?: number; title?: string; body?: Child; retry: string; home?: string; requestId?: string }) {
  return (
    <section class="retry-card" role="alert">
      <span class="retry-ic">
        <Icon name="refresh" size={22} />
      </span>
      <h1>{props.title ?? 'The data source is not answering'}</h1>
      <p class="muted">{props.body ?? 'The chain data source is busy or timed out. Nothing is wrong with your request; it usually clears within a minute.'}</p>
      <div class="retry-actions">
        <a class="btn" href={props.retry}>
          Try again
        </a>
        <a class="btn ghost" href={props.home ?? '/'}>
          Home
        </a>
      </div>
      {props.status ? <p class="small muted">Status {props.status}{props.status === 500 ? ', server error' : props.status > 500 ? ', upstream error' : ''}</p> : null}
      {props.requestId ? (
        <p class="small muted">
          Request id <code class="mono">{props.requestId}</code>. Include it if you <a href="/contact" data-hub>report the problem</a>.
        </p>
      ) : null}
    </section>
  );
}

/** Most visited pages per site, for 404 pages. Paths are local to that site. */
export const POPULAR: Record<string, [string, string][]> = {
  hub: [['/ltc', 'Litecoin explorer'], ['/doge', 'Dogecoin explorer'], ['/merge-mining', 'Merge mining'], ['/developers', 'API docs'], ['/status', 'Status'], ['/about', 'About']],
  ltc: [['/rich-list', 'Rich list'], ['/blocks', 'Latest blocks'], ['/mempool', 'Mempool and fees'], ['/whales', 'Whale alert'], ['/mweb', 'MWEB'], ['/labels', 'Address labels']],
  doge: [['/rich-list', 'Rich list'], ['/blocks', 'Latest blocks'], ['/mempool', 'Mempool'], ['/whales', 'Whale alert'], ['/labels', 'Address labels'], ['/api', 'API']],
  bells: [['/blocks', 'Latest blocks'], ['/rich-list', 'Rich list'], ['/top-txs', 'Top transactions'], ['/collections', 'Collections'], ['/stats', 'Stats'], ['/api', 'API']],
  pep: [['/blocks', 'Latest blocks'], ['/rich-list', 'Rich list'], ['/top-txs', 'Top transactions'], ['/collections', 'Collections'], ['/stats', 'Stats'], ['/api', 'API']],
  dingo: [['/blocks', 'Latest blocks'], ['/rich-list', 'Rich list'], ['/top-txs', 'Top transactions'], ['/miners', 'Miners'], ['/stats', 'Stats'], ['/api', 'API']],
  litvm: [['/', 'LitVM overview'], ['/about', 'About LitVMScan']],
};

/** 404 card: what happened, a search box for this site, and the most visited pages. */
export function NotFoundCard(props: { site: string; title?: string; body?: Child; placeholder?: string; search?: boolean }) {
  const links = POPULAR[props.site] ?? POPULAR.hub;
  return (
    <section class="retry-card msg-card nf-card">
      <span class="retry-ic">
        <Icon name="search" size={22} />
      </span>
      <p class="nf-code small muted">404</p>
      <h1>{props.title ?? 'Page not found'}</h1>
      <p class="muted">{props.body ?? 'There is no page at this address. It may have moved, or the link has a typo.'}</p>
      {props.search === false ? null : (
        <form class="msg-search" action="/search" method="get" role="search">
          <label class="sr-only" for="nf-q">
            Search
          </label>
          <input id="nf-q" name="q" type="search" placeholder={props.placeholder ?? 'Address, transaction, block or label'} autocomplete="off" spellcheck={false} />
          <button class="btn" type="submit">
            Search
          </button>
        </form>
      )}
      <nav class="nf-links" aria-label="Popular pages">
        {links.map(([href, label]) => (
          <a href={href}>{label}</a>
        ))}
      </nav>
    </section>
  );
}

/** Placeholder lines while a section waits on data. */
export function Skeleton(props: { lines?: number; tall?: boolean }) {
  return (
    <div class={`skel-wrap ${props.tall ? 'tall' : ''}`} aria-busy="true" aria-label="Loading">
      {Array.from({ length: props.lines ?? 3 }, (_, i) => (
        <span class="skel" style={`width:${[92, 76, 84, 60, 70][i % 5]}%`} />
      ))}
    </div>
  );
}
