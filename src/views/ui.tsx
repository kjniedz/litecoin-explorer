import type { Child } from 'hono/jsx';
import { C } from '../lib/coin';
import type { Label } from '../lib/types';
import { CATEGORIES } from '../lib/types';
import { ltcParts, usd, shortHash, ago, date, LITOSHI } from '../lib/format';
import type { Tx } from '../lib/chain';
import { netFor, isCoinbase, mwebHint, txTotalOut } from '../lib/chain';

export function Amount(props: { lit: number; unit?: boolean; signed?: boolean; cls?: string }) {
  const [w, f] = ltcParts(props.lit);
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

export function Usd(props: { lit: number; price: number }) {
  if (!props.price) return null;
  return <span class="usd">{usd((props.lit / LITOSHI) * props.price)}</span>;
}

export function LabelChip(props: { label: Label; link?: boolean }) {
  const l = props.label;
  const cls = `chip cat-${l.category} ${l.status === 'verified' ? 'verified' : ''} src-${l.source}`;
  const title = `${CATEGORIES[l.category] ?? l.category} · ${l.status === 'verified' ? 'verified' : l.source}${l.source === 'community' ? ` · score ${l.score}` : ''}`;
  const inner = (
    <>
      {l.status === 'verified' ? <span class="tick" aria-label="verified">✓</span> : null}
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
  return (
    <span class="chip auto" title={props.title ?? 'Automatic tag from on-chain activity'}>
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

export function Copy(props: { text: string }) {
  return (
    <button class="copy" type="button" data-copy={props.text} aria-label="Copy">
      ⧉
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

export function Stat(props: { label: string; value: Child; sub?: Child }) {
  return (
    <div class="stat">
      <div class="stat-l">{props.label}</div>
      <div class="stat-v">{props.value}</div>
      {props.sub ? <div class="stat-s">{props.sub}</div> : null}
    </div>
  );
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
        {tx.status.confirmed ? `${conf.toLocaleString('en-US')} confirmations` : 'in mempool'}
      </footer>
    </article>
  );
}

/** Tiny dependency-free SVG line chart. points: [x(unix), y]. */
export function LineChart(props: { points: [number, number][]; height?: number; step?: boolean; fmt?: (y: number) => string }) {
  const pts = props.points;
  if (pts.length < 2) return <p class="muted small">Not enough history for a chart yet.</p>;
  const W = 800;
  const H = props.height ?? 180;
  const pad = 4;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const sx = (x: number) => pad + ((x - x0) / (x1 - x0 || 1)) * (W - pad * 2);
  const sy = (y: number) => H - pad - ((y - y0) / (y1 - y0 || 1)) * (H - pad * 2);
  const d = pts
    .map((p, i) => {
      const x = sx(p[0]).toFixed(1), y = sy(p[1]).toFixed(1);
      if (!i) return `M${x},${y}`;
      // step: hold the previous balance until the next tx, then jump
      return props.step ? `H${x}V${y}` : `L${x},${y}`;
    })
    .join('');
  const area = `${d}L${sx(x1).toFixed(1)},${H}L${sx(x0).toFixed(1)},${H}Z`;
  const fmt = props.fmt ?? ((y: number) => String(y));
  return (
    <figure class="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Balance history">
        <path d={area} class="chart-area" />
        <path d={d} class="chart-line" vector-effect="non-scaling-stroke" />
      </svg>
      <figcaption class="chart-axis muted small">
        <span>{new Date(x0 * 1000).toISOString().slice(0, 10)}</span>
        <span>
          low {fmt(y0)} · high {fmt(y1)}
        </span>
        <span>{new Date(x1 * 1000).toISOString().slice(0, 10)}</span>
      </figcaption>
    </figure>
  );
}
