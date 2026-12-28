// Dependency-free SVG charts with an HTML axis/legend layer and a hover crosshair (public/app.js).
// One y axis per chart. Series colors come from CSS custom properties (--s1..--s8 categorical,
// --q1..--q9 sequential), so light and dark mode each get their own validated steps.
import type { Series } from '../lib/space';

export interface Line {
  key: string;
  name: string;
  color: string; // css var suffix: 's1' | 'q3' ...
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function tlabel(ts: number, span: number, full = false) {
  const d = new Date(ts * 1000);
  const hm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  const md = `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
  if (full) return span < 3 * 86400 ? `${md} ${hm} UTC` : span < 400 * 86400 ? `${md}, ${d.getUTCFullYear()}` : `${md}, ${d.getUTCFullYear()}`;
  if (span < 3 * 86400) return span < 86400 ? hm : `${md} ${hm}`;
  if (span < 400 * 86400) return md;
  return `${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function niceTicks(lo: number, hi: number, n = 4): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  // A flat series of huge values (lo + 1 == lo in floating point) needs a span it can step through.
  if (hi <= lo) hi = lo + Math.max(1, Math.abs(lo) * 0.01);
  const raw = (hi - lo) / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  if (!(step > 0) || !Number.isFinite(step)) return [];
  const start = Math.ceil(lo / step) * step;
  const out: number[] = [];
  // Multiply rather than accumulate, and cap the count, so float rounding can never loop forever.
  for (let i = 0; i < 50; i++) {
    const v = start + i * step;
    if (v > hi + step * 1e-9) break;
    out.push(+v.toPrecision(12));
  }
  return out;
}

let gradSeq = 0;

/**
 * Time series chart. Single-line charts get a gradient area fill (turn off with area={false});
 * hovering shows a crosshair, a dot on each line and a tooltip (public/app.js).
 */
export function TimeChart(props: { s: Series; lines: Line[]; fmt: (v: number) => string; height?: number; stacked?: boolean; step?: boolean; zero?: boolean; label: string; max?: number; area?: boolean }) {
  const { s, lines } = props;
  const n = s.x.length;
  if (n < 2) return <p class="muted small">No data for this range yet.</p>;
  const W = 1000, H = props.height ?? 220;
  const x0 = s.x[0], x1 = s.x[n - 1], span = x1 - x0 || 1;
  const sx = (x: number) => ((x - x0) / span) * W;

  // stacked: cumulative tops, bottom series first
  const tops: (number | null)[][] = [];
  if (props.stacked) {
    const acc = new Array(n).fill(0);
    for (const l of lines) {
      const v = s.ys[l.key] ?? [];
      tops.push(acc.map((a, i) => (acc[i] = a + (v[i] ?? 0))));
    }
  } else for (const l of lines) tops.push(s.ys[l.key] ?? []);

  let lo = Infinity, hi = -Infinity;
  for (const t of tops) for (const v of t) if (v !== null && Number.isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  if (!Number.isFinite(lo)) return <p class="muted small">No data for this range yet.</p>;
  if (props.zero || props.stacked) lo = Math.min(0, lo);
  if (props.max !== undefined) hi = Math.min(hi, props.max);
  if (!props.zero && !props.stacked) {
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
    lo -= pad;
    hi += pad;
  }
  const ticks = niceTicks(lo, hi);
  if (ticks.length) {
    lo = Math.min(lo, ticks[0]);
    hi = Math.max(hi, ticks[ticks.length - 1]);
  }
  const sy = (v: number) => H - ((Math.min(v, hi) - lo) / (hi - lo || 1)) * H;

  const path = (vals: (number | null)[]) => {
    let d = '', pen = false;
    vals.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) return void (pen = false);
      const X = sx(s.x[i]).toFixed(1), Y = sy(v).toFixed(1);
      if (!pen) d += `M${X},${Y}`;
      else d += props.step ? `H${X}V${Y}` : `L${X},${Y}`;
      pen = true;
    });
    return d;
  };

  const areas = props.stacked
    ? tops.map((t, k) => {
        const below = k ? tops[k - 1] : new Array(n).fill(0);
        const up = t.map((v, i) => `${sx(s.x[i]).toFixed(1)},${sy(v ?? 0).toFixed(1)}`);
        const dn = below.map((v, i) => `${sx(s.x[i]).toFixed(1)},${sy(v ?? 0).toFixed(1)}`).reverse();
        return `M${up.join('L')}L${dn.join('L')}Z`;
      })
    : [];

  // Gradient area under a lone line: closes the line path down to the baseline.
  const area = !props.stacked && lines.length === 1 && props.area !== false;
  const gid = area ? `tcg${++gradSeq}` : '';
  let areaPath = '';
  if (area) {
    // one closed shape per unbroken run of points, down to the bottom of the plot
    const vals = tops[0];
    let run: number[] = [];
    const flush = () => {
      if (run.length > 1) {
        const pts = run.map((i) => [sx(s.x[i]).toFixed(1), sy(vals[i] as number).toFixed(1)]);
        let d = `M${pts[0][0]},${H}L${pts[0][0]},${pts[0][1]}`;
        for (let j = 1; j < pts.length; j++) d += props.step ? `H${pts[j][0]}V${pts[j][1]}` : `L${pts[j][0]},${pts[j][1]}`;
        areaPath += `${d}L${pts[pts.length - 1][0]},${H}Z`;
      }
      run = [];
    };
    vals.forEach((v, i) => (v === null || !Number.isFinite(v) ? flush() : run.push(i)));
    flush();
  }

  // tooltip payload: positions, time labels, formatted values (top series first), and for line
  // charts each point's height as a fraction of the plot so the hover dot sits on the line
  const order = props.stacked ? [...lines.keys()].reverse() : [...lines.keys()];
  const tip = {
    p: s.x.map((x) => +((x - x0) / span).toFixed(4)),
    t: s.x.map((x) => tlabel(x, span, true)),
    s: order.map((k) => ({
      n: lines[k].name,
      c: lines[k].color,
      v: (s.ys[lines[k].key] ?? []).map((v) => (v === null || v === undefined ? '-' : props.fmt(v))),
      y: props.stacked ? undefined : (tops[k] ?? []).map((v) => (v === null || v === undefined || !Number.isFinite(v) ? null : +(sy(v) / H).toFixed(4))),
    })),
  };
  const xt = [0, 0.25, 0.5, 0.75, 1];
  // y axis gutter sized to the longest tick label (about 6.4px per character at the axis font size)
  const yw = Math.round(Math.min(150, Math.max(40, Math.max(...ticks.map((t) => props.fmt(t).length)) * 6.4 + 10)));
  return (
    <figure class="tc" data-tc={JSON.stringify(tip)} aria-label={props.label} style={`--yw:${yw}px`}>
      {lines.length > 1 ? (
        <div class="tc-legend small">
          {order.map((k) => (
            <span>
              <i class="key" style={`background:var(--${lines[k].color})`} />
              {lines[k].name}
            </span>
          ))}
        </div>
      ) : null}
      <div class="tc-plot" style={`height:${H}px`}>
        {ticks.map((t) => (
          <span class="tc-y small" style={`top:${((sy(t) / H) * 100).toFixed(2)}%`}>
            {props.fmt(t)}
          </span>
        ))}
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={props.label}>
          {area ? (
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" style={`stop-color:var(--${lines[0].color});stop-opacity:.32`} />
                <stop offset="1" style={`stop-color:var(--${lines[0].color});stop-opacity:0`} />
              </linearGradient>
            </defs>
          ) : null}
          {ticks.map((t) => (
            <line x1="0" x2={W} y1={sy(t).toFixed(1)} y2={sy(t).toFixed(1)} class="tc-grid" vector-effect="non-scaling-stroke" />
          ))}
          {props.stacked
            ? areas.map((d, k) => <path d={d} style={`fill:var(--${lines[k].color})`} class="tc-band" />)
            : null}
          {area ? <path d={areaPath} fill={`url(#${gid})`} class="tc-area" /> : null}
          {props.stacked
            ? null
            : tops.map((t, k) => <path d={path(t)} style={`stroke:var(--${lines[k].color})`} class="tc-line" vector-effect="non-scaling-stroke" />)}
        </svg>
      </div>
      <div class="tc-x small muted">
        {xt.map((f) => (
          <span style={`left:${f * 100}%`}>{tlabel(x0 + f * span, span)}</span>
        ))}
      </div>
    </figure>
  );
}

/** Horizontal share bars (pool share, fee bands). Values already in percent. */
export function ShareBars(props: { rows: { name: any; pct: number; right?: any; color?: string }[] }) {
  const max = Math.max(...props.rows.map((r) => r.pct), 0.0001);
  return (
    <ul class="sbars">
      {props.rows.map((r) => (
        <li>
          <span class="sb-name">{r.name}</span>
          <span class="sb-bar">
            <i style={`width:${((r.pct / max) * 100).toFixed(1)}%;background:var(--${r.color ?? 's1'})`} />
          </span>
          <span class="sb-v">{r.right ?? `${r.pct.toFixed(1)}%`}</span>
        </li>
      ))}
    </ul>
  );
}

/** Vertical bars for a small categorical distribution (fee rate bands in a block). */
export function Histogram(props: { bins: { label: string; value: number; title: string }[]; color?: string }) {
  const max = Math.max(...props.bins.map((b) => b.value), 1);
  return (
    <div class="hist">
      {props.bins.map((b) => (
        <div class="hist-col" title={b.title}>
          <div class="hist-bar">
            <i style={`height:${((b.value / max) * 100).toFixed(1)}%;background:var(--${props.color ?? 's1'})`} />
          </div>
          <span class="small muted">{b.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Range tabs as plain links (work without JS). */
export function RangeTabs(props: { ranges: readonly string[]; on: string; href: (r: string) => string; names: Record<string, string> }) {
  return (
    <nav class="tabs small">
      {props.ranges.map((r) => (
        <a href={props.href(r)} class={r === props.on ? 'on' : ''}>
          {props.names[r] ?? r}
        </a>
      ))}
    </nav>
  );
}
