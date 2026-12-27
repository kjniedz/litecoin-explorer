// Phase 2 pages for Bellscoin, Pepecoin and Dingocoin: rich list, largest transactions, miners,
// collections, daily stats and the mempool, plus the small pieces the home and address pages share
// (identicon, QR code, block rail, balance history). Data comes from the indexer in src/alts (D1) and
// every page has an empty state for the time before the indexer has rows.
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import qrcode from 'qrcode-generator';
import { Card, Pager, Stat, Time } from '../views/ui';
import { ShareBars, TimeChart, RangeTabs } from '../views/charts';
import { bytes, compactLtc, date, hashrate, num, pct, shortHash } from '../lib/format';
import type { ChainConf, InscConf } from './config';
import type { InscItem, LiveCollection, XBlock, XMempool, XTx } from './source';
import { Amt, GRID_CSS } from './views';

// Shapes as the pages use them. The data layer's rows are mapped onto these in index.tsx so a small
// drift in its field types does not reach the markup.
export interface RichRowV { rank: number; address: string; balance: number; txCount: number | null }
export interface DistV { tiers: { n: number; bal: number }[]; bands: { min: number; max: number | null; n: number; bal: number }[] }
export interface BigTxV { txid: string; height: number; time: number; value: number; fee: number | null; top: string | null }
export interface MinerV { address: string; blocks: number; pct: number }
export interface DayV { t: number; txs: number | null; volume: number | null; difficulty: number | null; hashrate: number | null; blocks: number | null }
export interface CollectionV { slug: string; name: string; supply: number | null; owners: number | null; icon: string | null }
export interface Progress { height: number; tip: number; pct: number }

export const RICH_PAGE = 100;

// ---------- small shared pieces ----------

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** A 5x5 mirrored identicon from the address, so the same address always looks the same. */
export function Identicon(props: { seed: string; size?: number }) {
  const size = props.size ?? 40;
  let h = fnv(props.seed);
  const h2 = fnv(props.seed + '#');
  const hue = h2 % 360;
  const cells: string[] = [];
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      const on = h & 1;
      h = h >>> 1 || fnv(props.seed + y + x);
      if (!on) continue;
      cells.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`);
      if (x < 2) cells.push(`<rect x="${4 - x}" y="${y}" width="1" height="1"/>`);
    }
  }
  return raw(
    `<svg class="idn" width="${size}" height="${size}" viewBox="-0.5 -0.5 6 6" aria-hidden="true" focusable="false"><rect x="-0.5" y="-0.5" width="6" height="6" rx="1" fill="hsl(${hue} 45% 92%)"/><g fill="hsl(${hue} 55% 42%)">${cells.join('')}</g></svg>`,
  );
}

export function QrCode(props: { text: string; label: string }) {
  const q = qrcode(0, 'M');
  q.addData(props.text);
  q.make();
  return (
    <details class="x-qr">
      <summary>QR code</summary>
      <div class="qr" role="img" aria-label={props.label}>
        {raw(q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }))}
      </div>
    </details>
  );
}

/** Address link with its identicon. */
export function AddrCell(props: { a: string | null; short?: number }) {
  if (!props.a) return <span class="muted">unknown</span>;
  return (
    <a class="x-addr mono" href={`/address/${props.a}`} title={props.a}>
      <Identicon seed={props.a} size={18} />
      <span>{props.short ? shortHash(props.a, props.short) : props.a}</span>
    </a>
  );
}

export function Empty(props: { title: string; children?: Child }) {
  return (
    <div class="x-empty">
      <p>
        <b>{props.title}</b>
      </p>
      {props.children ? <p class="muted small">{props.children}</p> : null}
    </div>
  );
}

const INDEXING = 'The indexer adds this every few minutes from the live chain. Check back shortly.';

/** The block rail: the latest blocks as tiles, size fill like the Litecoin /blocks page. */
export function BlockRail(props: { blocks: XBlock[] }) {
  const max = Math.max(1, ...props.blocks.map((b) => b.size || 0));
  return (
    <div class="blk-strip" aria-label="Latest blocks">
      {props.blocks.slice(0, 10).map((b) => (
        <a class="blk" href={`/block/${b.height}`}>
          <span class="blk-fill" style={`height:${Math.round(((b.size || 0) / max) * 100)}%`}></span>
          <b>#{num(b.height)}</b>
          <span>{b.txCount <= 1 ? 'coinbase only' : `${num(b.txCount)} txs`}</span>
          <span>{bytes(b.size)}</span>
          <span>
            <Time ts={b.time} />
          </span>
        </a>
      ))}
    </div>
  );
}

/** Running balance over the transactions on the first page of history (newest first, with deltas). */
export function balanceHistory(balance: number, txs: XTx[]): [number, number][] {
  const conf = txs.filter((t) => t.height !== null && t.time && t.delta !== undefined);
  if (conf.length < 3) return [];
  const pts: [number, number][] = [];
  let bal = balance;
  for (const t of conf) {
    pts.push([t.time!, bal]);
    bal -= t.delta!;
  }
  // the balance just before the oldest shown tx, one second earlier
  pts.push([conf[conf.length - 1].time! - 1, Math.max(0, bal)]);
  return pts.reverse();
}

export function BalanceChart(props: { pts: [number, number][]; c: ChainConf; more: boolean }) {
  const s = { x: props.pts.map((p) => p[0]), ys: { b: props.pts.map((p) => p[1] / 1e8) } };
  return (
    <Card title="Balance history" right={<span class="muted small">{props.more ? `last ${props.pts.length - 1} transactions` : 'all transactions'}</span>}>
      <TimeChart s={s} lines={[{ key: 'b', name: `Balance (${props.c.ticker})`, color: 's1' }]} fmt={fmtCoins} step zero label={`Balance in ${props.c.ticker}`} height={170} />
    </Card>
  );
}

const fmtCoins = (v: number) => (v === 0 ? '0' : compactLtc(v * 1e8));

// ---------- home cards ----------

export function BigTxCard(props: { c: ChainConf; rows: BigTxV[] | null; limit?: number }) {
  const rows = props.rows ?? [];
  return (
    <Card title="Largest transactions, 24h" right={<a href="/top-txs">All →</a>}>
      {rows.length ? (
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Transaction</th>
                <th class="hide-s">To</th>
                <th class="r">Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, props.limit ?? 6).map((t) => (
                <tr>
                  <td>
                    <a class="mono" href={`/tx/${t.txid}`}>
                      {shortHash(t.txid, 6)}
                    </a>{' '}
                    <span class="muted small">
                      <Time ts={t.time} />
                    </span>
                  </td>
                  <td class="hide-s">
                    <AddrCell a={t.top} short={6} />
                  </td>
                  <td class="r">
                    <Amt v={t.value} t={props.c.ticker} unit={false} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="No large transactions recorded yet.">{INDEXING}</Empty>
      )}
    </Card>
  );
}

export function MinersCard(props: { rows: MinerV[] | null; limit?: number }) {
  const rows = props.rows ?? [];
  return (
    <Card title="Top miners, 7d" right={<a href="/miners">All →</a>}>
      {rows.length ? (
        <ShareBars rows={rows.slice(0, props.limit ?? 6).map((m, i) => ({ name: <AddrCell a={m.address} short={6} />, pct: m.pct, right: `${m.pct.toFixed(1)}%`, color: `s${(i % 7) + 1}` }))} />
      ) : (
        <Empty title="No miner data yet.">{INDEXING}</Empty>
      )}
    </Card>
  );
}

/**
 * Latest inscriptions with near-duplicates folded: text and JSON mints come in long runs of almost
 * identical tiles, so each text type shows once with a count, and a collection shows at most twice.
 */
export function dedupeInscriptions(items: InscItem[], max = 12): { shown: (InscItem & { more?: number })[]; mix: [string, number][] } {
  const mixMap = new Map<string, number>();
  for (const i of items) mixMap.set(i.file_type, (mixMap.get(i.file_type) ?? 0) + 1);
  const textual = (t: string) => /^(JSON|TXT|TEXT|MD|HTML|JS|CSS)$/i.test(t);
  const shown: (InscItem & { more?: number })[] = [];
  const byType = new Map<string, InscItem & { more?: number }>();
  const perCol = new Map<string, number>();
  // images first so the grid is not a wall of text tiles
  const ordered = [...items.filter((i) => !textual(i.file_type)), ...items.filter((i) => textual(i.file_type))];
  for (const i of ordered) {
    if (textual(i.file_type)) {
      const first = byType.get(i.file_type.toUpperCase());
      if (first) {
        first.more = (first.more ?? 0) + 1;
        continue;
      }
    }
    const col = i.collection?.slug;
    if (col) {
      const n = perCol.get(col) ?? 0;
      if (n >= 2) continue;
      perCol.set(col, n + 1);
    }
    if (shown.length >= max) continue;
    const tile = { ...i };
    shown.push(tile);
    if (textual(i.file_type)) byType.set(i.file_type.toUpperCase(), tile);
  }
  return { shown, mix: [...mixMap.entries()].sort((a, b) => b[1] - a[1]) };
}

export function InscTiles(props: { items: (InscItem & { more?: number })[]; insc: InscConf }) {
  return (
    <>
    {raw(`<style>${GRID_CSS}</style>`)}
    <div class="insc-grid">
      {props.items.map((i) => {
        const col = i.collection?.name;
        return (
          <a href={`/inscription/${i.id}`} title={`Inscription #${num(i.number)}${col ? `, ${col}` : ''}`}>
            <img src={`${props.insc.content}/preview/${i.id}`} alt={`Inscription ${num(i.number)} (${i.file_type})`} loading="lazy" decoding="async" referrerpolicy="no-referrer" width="160" height="160" />
            <span>
              #{num(i.number)}{' '}
              <span class="muted" style="display:inline;padding:0">
                {i.file_type}
                {i.more ? ` +${num(i.more)} similar` : ''}
              </span>
              {col ? <span class="x-col">{col}</span> : null}
            </span>
          </a>
        );
      })}
    </div>
    </>
  );
}

// ---------- rich list ----------

function DistCards(props: { c: ChainConf; dist: DistV; supply: number | null }) {
  const { dist, supply } = props;
  return (
    <div class="grid-2">
      {dist.tiers.length ? (
        <Card title="Concentration">
          <table class="tbl dist">
            <thead>
              <tr>
                <th>Addresses</th>
                <th class="r">Hold</th>
                {supply ? <th class="r">% of supply</th> : null}
              </tr>
            </thead>
            <tbody>
              {dist.tiers.map((t) => (
                <tr>
                  <td>Top {num(t.n)}</td>
                  <td class="r">
                    {compactLtc(t.bal)} {props.c.ticker}
                  </td>
                  {supply ? <td class="r">{pct((t.bal / supply) * 100, 2)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {dist.bands.length ? (
        <Card title="By balance">
          <table class="tbl dist">
            <thead>
              <tr>
                <th>Balance ({props.c.ticker})</th>
                <th class="r">Addresses</th>
                <th class="r">Hold</th>
              </tr>
            </thead>
            <tbody>
              {dist.bands.map((b) => (
                <tr>
                  <td>
                    {compactLtc(b.min)}
                    {b.max === null ? '+' : ` to ${compactLtc(b.max)}`}
                  </td>
                  <td class="r">{num(b.n)}</td>
                  <td class="r">
                    {compactLtc(b.bal)}
                    {supply ? <span class="muted small"> ({pct((b.bal / supply) * 100, 1)})</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}

export function RichTableX(props: { c: ChainConf; rows: RichRowV[]; supply: number | null }) {
  const top = props.rows[0]?.balance || 1;
  return (
    <div class="table-wrap">
      <table class="tbl rich">
        <thead>
          <tr>
            <th class="n">#</th>
            <th>Address</th>
            <th class="r">Balance ({props.c.ticker})</th>
            {props.supply ? <th class="r hide-s">% supply</th> : null}
            <th class="r hide-m">Txs</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r) => (
            <tr id={`r${r.rank}`}>
              <td class="n">{r.rank}</td>
              <td class="a">
                <AddrCell a={r.address} />
              </td>
              <td class="r">
                <Amt v={r.balance} t={props.c.ticker} unit={false} />
              </td>
              {props.supply ? (
                <td class="r hide-s">
                  <span class="share">
                    {pct((r.balance / props.supply) * 100, 3)}
                    <i style={`width:${Math.min(100, (r.balance / top) * 100).toFixed(1)}%`} />
                  </span>
                </td>
              ) : null}
              <td class="r hide-m">{r.txCount === null ? <span class="muted">-</span> : num(r.txCount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RichListPage(props: {
  c: ChainConf;
  rows: RichRowV[];
  total: number;
  page: number;
  updated: number | null;
  meta: { source: string; supply: number | null; dist: DistV | null; at: number } | null;
  progress: Progress | null;
}) {
  const { c, rows, page } = props;
  const pages = Math.max(1, Math.ceil(props.total / RICH_PAGE));
  const supply = props.meta?.supply ?? null;
  const syncing = props.progress && props.progress.pct < 99.9;
  return (
    <>
      <div class="page-h">
        <h1>{c.name} rich list</h1>
        <p class="muted">
          {rows.length ? (
            <>
              The {num(props.total)} largest {c.name} addresses by balance.
              {props.updated || props.meta?.at ? (
                <>
                  {' '}
                  Updated <Time ts={props.updated ?? props.meta!.at} />
                  {props.meta?.source ? <> from {props.meta.source}</> : null}.
                </>
              ) : null}{' '}
              <a href="/rich-list.csv">Download CSV</a>
            </>
          ) : (
            <>Addresses ranked by how many {c.ticker} they hold.</>
          )}
        </p>
      </div>
      {c.id === 'bells' ? (
        <div class="notice x-note">
          <p>
            <b>Why there is no full Bellscoin holder list yet.</b> Ranking every address needs an index of every unspent output on the chain. The public Bellscoin APIs this site reads answer one address at a time, so a complete, honest rich list needs a
            dedicated Bellscoin node with an address index. That server is planned. Until then, see who moves and who mines the most:
          </p>
          <p>
            <a class="btn" href="/top-txs">
              Largest transactions
            </a>{' '}
            <a class="btn ghost" href="/miners">
              Top miners
            </a>
          </p>
        </div>
      ) : null}
      {syncing && !rows.length ? (
        <Card title="Building the holder index">
          <p>
            The {c.name} holder index is being built by replaying the chain from the first block. The list appears here once it reaches the tip.
          </p>
          <div class="x-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(props.progress!.pct)} aria-label="Index progress">
            <i style={`width:${Math.min(100, Math.max(0.5, props.progress!.pct)).toFixed(1)}%`} />
          </div>
          <p class="muted small">
            Block {num(props.progress!.height)} of {num(props.progress!.tip)} ({props.progress!.pct.toFixed(1)}%).
          </p>
        </Card>
      ) : null}
      {props.meta?.dist && page === 1 && !(syncing && !rows.length) && (props.meta.dist.tiers.length || props.meta.dist.bands.length) ? <DistCards c={c} dist={props.meta.dist} supply={supply} /> : null}
      {rows.length ? (
        <Card>
          <RichTableX c={c} rows={rows} supply={supply} />
          <Pager page={page} pages={pages} href={(p) => `/rich-list${p > 1 ? `?page=${p}` : ''}`} />
        </Card>
      ) : c.id !== 'bells' && !syncing ? (
        <Card>
          <Empty title="The rich list is not ready yet.">{INDEXING}</Empty>
        </Card>
      ) : null}
    </>
  );
}

// ---------- largest transactions ----------

export const TX_RANGES = ['24h', '7d'] as const;
export type TxRange = (typeof TX_RANGES)[number];

export function TopTxsPage(props: { c: ChainConf; range: TxRange; rows: BigTxV[] }) {
  const { c, rows } = props;
  return (
    <>
      <div class="page-h">
        <h1>Largest {c.name} transactions</h1>
        <p class="muted">The biggest {c.ticker} transfers by total output in the last {props.range === '24h' ? '24 hours' : '7 days'}. Coinbase payouts are left out.</p>
      </div>
      <div class="tabs-row">
        <RangeTabs ranges={TX_RANGES} on={props.range} href={(r) => (r === '24h' ? '/top-txs' : `/top-txs?range=${r}`)} names={{ '24h': 'Last 24 hours', '7d': 'Last 7 days' }} />
      </div>
      <Card>
        {rows.length ? (
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th class="n">#</th>
                  <th>Transaction</th>
                  <th class="hide-s">Block</th>
                  <th class="hide-m">Largest output to</th>
                  <th class="r">Value ({c.ticker})</th>
                  <th class="r hide-s">Fee</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t, i) => (
                  <tr>
                    <td class="n">{i + 1}</td>
                    <td>
                      <a class="mono" href={`/tx/${t.txid}`}>
                        {shortHash(t.txid, 8)}
                      </a>
                      <div class="muted small">
                        <Time ts={t.time} />
                      </div>
                    </td>
                    <td class="hide-s">
                      <a href={`/block/${t.height}`}>{num(t.height)}</a>
                    </td>
                    <td class="hide-m">
                      <AddrCell a={t.top} short={8} />
                    </td>
                    <td class="r">
                      <Amt v={t.value} t={c.ticker} unit={false} />
                    </td>
                    <td class="r hide-s">{t.fee === null ? <span class="muted">-</span> : <Amt v={t.fee} t={c.ticker} unit={false} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={`No transactions recorded for the last ${props.range === '24h' ? '24 hours' : '7 days'} yet.`}>{INDEXING}</Empty>
        )}
      </Card>
    </>
  );
}

// ---------- miners ----------

export const MINER_RANGES = ['7d', '30d'] as const;
export type MinerRange = (typeof MINER_RANGES)[number];

export function MinersPage(props: { c: ChainConf; range: MinerRange; rows: MinerV[] }) {
  const { c, rows } = props;
  const total = rows.reduce((s, m) => s + m.blocks, 0);
  return (
    <>
      <div class="page-h">
        <h1>{c.name} miners</h1>
        <p class="muted">
          Who found {c.name} blocks in the last {props.range === '7d' ? '7 days' : '30 days'}, by the address paid in each coinbase. {c.name} is merge-mined with Litecoin, so most blocks come from Litecoin pools paying out to one address each.
        </p>
      </div>
      <div class="tabs-row">
        <RangeTabs ranges={MINER_RANGES} on={props.range} href={(r) => (r === '7d' ? '/miners' : `/miners?range=${r}`)} names={{ '7d': 'Last 7 days', '30d': 'Last 30 days' }} />
      </div>
      {rows.length ? (
        <>
          <div class="stats">
            <Stat label="Blocks" value={num(total)} sub={`in ${props.range}`} />
            <Stat label="Payout addresses" value={num(rows.length)} />
            <Stat label="Largest share" value={`${rows[0].pct.toFixed(1)}%`} sub={<AddrCell a={rows[0].address} short={6} />} />
          </div>
          <Card title="Share of blocks">
            <ShareBars rows={rows.slice(0, 12).map((m, i) => ({ name: <AddrCell a={m.address} short={6} />, pct: m.pct, right: `${m.pct.toFixed(1)}%`, color: `s${(i % 7) + 1}` }))} />
          </Card>
          <Card title="All payout addresses">
            <div class="table-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th class="n">#</th>
                    <th>Address</th>
                    <th class="r">Blocks</th>
                    <th class="r">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m, i) => (
                    <tr>
                      <td class="n">{i + 1}</td>
                      <td class="a">
                        <AddrCell a={m.address} />
                      </td>
                      <td class="r">{num(m.blocks)}</td>
                      <td class="r">{m.pct.toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : (
        <Card>
          <Empty title="No miner data for this range yet.">{INDEXING}</Empty>
        </Card>
      )}
    </>
  );
}

// ---------- stats ----------

export const STAT_RANGES = ['30d', '90d', '1y'] as const;
export type StatRange = (typeof STAT_RANGES)[number];
export const STAT_DAYS: Record<StatRange, number> = { '30d': 30, '90d': 90, '1y': 365 };

export function StatsPage(props: { c: ChainConf; range: StatRange; days: DayV[] }) {
  const { c, days } = props;
  const x = days.map((d) => d.t);
  const chart = (key: keyof DayV, name: string, fmt: (v: number) => string, color: string, opts: { zero?: boolean; scale?: number } = {}) => {
    const ys = days.map((d) => {
      const v = d[key];
      return typeof v === 'number' && Number.isFinite(v) ? v / (opts.scale ?? 1) : null;
    });
    if (!ys.some((v) => v !== null)) return null;
    return (
      <Card title={name}>
        <TimeChart s={{ x, ys: { v: ys } }} lines={[{ key: 'v', name, color }]} fmt={fmt} zero={opts.zero} label={`${c.name} ${name.toLowerCase()} per day`} height={180} />
      </Card>
    );
  };
  const last = days[days.length - 1];
  const sum = (k: 'txs' | 'blocks' | 'volume') => days.reduce((s, d) => s + (d[k] ?? 0), 0);
  const charts = [
    chart('txs', 'Transactions per day', (v) => compactNum(v), 's1', { zero: true }),
    chart('volume', `Volume per day (${c.ticker})`, fmtCoins, 's2', { zero: true, scale: 1e8 }),
    chart('blocks', 'Blocks per day', (v) => compactNum(v), 's3', { zero: true }),
    chart('difficulty', 'Difficulty', (v) => compactNum(v), 's4'),
    chart('hashrate', 'Hashrate', (v) => hashrate(v), 's7'),
  ].filter(Boolean);
  return (
    <>
      <div class="page-h">
        <h1>{c.name} network stats</h1>
        <p class="muted">Daily totals from every block: transactions, coins moved, blocks found, difficulty and estimated hashrate. Days are UTC.</p>
      </div>
      <div class="tabs-row">
        <RangeTabs ranges={STAT_RANGES} on={props.range} href={(r) => (r === '30d' ? '/stats' : `/stats?range=${r}`)} names={{ '30d': '30 days', '90d': '90 days', '1y': '1 year' }} />
      </div>
      {days.length ? (
        <>
          <div class="stats">
            <Stat label="Transactions" value={num(sum('txs'))} sub={`in ${props.range}`} />
            <Stat label="Volume" value={`${compactLtc(sum('volume'))} ${c.ticker}`} sub={`in ${props.range}`} />
            <Stat label="Blocks" value={num(sum('blocks'))} sub={`${(sum('blocks') / Math.max(1, days.length)).toFixed(0)} a day`} />
            {last?.hashrate ? <Stat label="Hashrate" value={hashrate(last.hashrate)} sub={`on ${date(last.t).slice(0, 10)}`} /> : null}
          </div>
          {days.length < 2 ? <p class="muted">Charts appear once there are two days of data.</p> : <div class="grid-2 x-charts">{charts}</div>}
        </>
      ) : (
        <Card>
          <Empty title="No daily stats yet.">The indexer writes one row per UTC day from the live chain. The first charts appear after it has a couple of days.</Empty>
        </Card>
      )}
    </>
  );
}

function compactNum(v: number) {
  const a = Math.abs(v);
  if (a >= 1e12) return (v / 1e12).toFixed(2) + 'T';
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(1) + 'K';
  return a >= 100 ? Math.round(v).toLocaleString('en-US') : +v.toFixed(2) + '';
}

// ---------- collections ----------

function colIcon(icon: string | null, insc: InscConf): string | null {
  if (!icon) return null;
  if (/^https:\/\//.test(icon)) return icon;
  if (/^[0-9a-f]{64}i\d{1,6}$/.test(icon)) return `${insc.content}/preview/${icon}`;
  return null;
}

export function CollectionCards(props: { rows: CollectionV[]; insc: InscConf }) {
  return (
    <div class="x-cols">
      {props.rows.map((r) => {
        const icon = colIcon(r.icon, props.insc);
        return (
          <a class="x-colcard" href={`/collection/${encodeURIComponent(r.slug)}`}>
            {icon ? <img src={icon} alt="" width="56" height="56" loading="lazy" decoding="async" referrerpolicy="no-referrer" /> : <Identicon seed={r.slug} size={56} />}
            <span>
              <b>{r.name}</b>
              <span class="muted small">
                {r.supply !== null ? `${num(r.supply)} items` : 'collection'}
                {r.owners !== null ? ` · ${num(r.owners)} owners` : ''}
              </span>
            </span>
          </a>
        );
      })}
    </div>
  );
}

export function CollectionsPage(props: { c: ChainConf; insc: InscConf; rows: CollectionV[]; live: boolean }) {
  const { c, rows } = props;
  return (
    <>
      <div class="page-h">
        <h1>{c.name} collections</h1>
        <p class="muted">
          Inscription collections on {c.name}, largest owner count first. {props.live ? "From Nintondo's collection registry." : null}
        </p>
      </div>
      {rows.length ? (
        <CollectionCards rows={rows} insc={props.insc} />
      ) : (
        <Card>
          <Empty title="No collections listed yet.">The collection registry did not answer. Please try again in a minute.</Empty>
        </Card>
      )}
    </>
  );
}

export function CollectionPage(props: { c: ChainConf; insc: InscConf; col: CollectionV | LiveCollection | null; slug: string; items: InscItem[]; count: number; page: number; pages: number }) {
  const { col } = props;
  const name = col?.name ?? props.slug;
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          <a href="/collections">Collections</a>
        </div>
        <h1>{name}</h1>
        <p class="muted">
          {num(props.count)} inscriptions
          {col?.owners !== null && col?.owners !== undefined ? ` held by ${num(col.owners)} owners` : ''}
          {col?.supply ? ` · supply ${num(col.supply)}` : ''}.
        </p>
      </div>
      <Card>
        {props.items.length ? <InscTiles items={props.items} insc={props.insc} /> : <Empty title="No inscriptions found in this collection." />}
        <Pager page={props.page} pages={Math.min(props.pages, 400)} href={(p) => `/collection/${encodeURIComponent(props.slug)}${p > 1 ? `?page=${p}` : ''}`} />
      </Card>
    </>
  );
}

// ---------- mempool ----------

export function MempoolPage(props: { c: ChainConf; mp: XMempool }) {
  const { c, mp } = props;
  const fees = mp.fees;
  return (
    <>
      <div class="page-h">
        <h1>{c.name} mempool</h1>
        <p class="muted">Transactions broadcast to the network and waiting for a block. A new {c.name} block comes about every minute, so the mempool is usually small.</p>
      </div>
      <div class="stats">
        <Stat label="Pending txs" value={mp.count === null ? 'unknown' : num(mp.count)} sub={mp.count === 0 ? 'everything is in a block' : undefined} />
        <Stat label="Size" value={mp.bytes === null ? 'unknown' : bytes(mp.bytes)} sub="virtual size" />
        {mp.totalFee ? <Stat label="Fees waiting" value={<Amt v={mp.totalFee} t={c.ticker} />} /> : null}
        {fees && fees.fast !== fees.hour ? <Stat label="Next block fee" value={`${fees.fast.toFixed(1)} sat/vB`} sub={`within an hour ${fees.hour.toFixed(1)} sat/vB`} /> : fees ? <Stat label="Fee rate" value={`${fees.fast.toFixed(1)} sat/vB`} sub="any confirmation target" /> : null}
      </div>
      <Card title="Recently broadcast" right={<span class="muted small">newest first, may already be confirmed</span>}>
        {mp.recent.length ? (
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Transaction</th>
                  <th class="r">Value ({c.ticker})</th>
                  <th class="r hide-s">Fee</th>
                  <th class="r hide-s">Fee rate</th>
                </tr>
              </thead>
              <tbody>
                {mp.recent.map((t) => (
                  <tr>
                    <td>
                      <a class="mono" href={`/tx/${t.txid}`}>
                        {shortHash(t.txid, 10)}
                      </a>
                    </td>
                    <td class="r">
                      <Amt v={t.value} t={c.ticker} unit={false} />
                    </td>
                    <td class="r hide-s">
                      <Amt v={t.fee} t={c.ticker} unit={false} />
                    </td>
                    <td class="r hide-s">{t.vsize ? (t.fee / t.vsize).toFixed(1) : '0'} sat/vB</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No recent transactions to show.">{c.kind === 'dingo' ? 'The Dingocoin data source publishes the mempool size only. Search a txid to look one up.' : 'Nothing has been broadcast in the last few minutes.'}</Empty>
        )}
      </Card>
    </>
  );
}
