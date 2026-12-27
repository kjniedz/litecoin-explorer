// Pages for the Esplora-style explorers (Bellscoin, Pepecoin, Dingocoin). Same markup and CSS classes
// as the Litecoin and Dogecoin pages in views/pages.tsx so the family looks like one site.
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import { AddressHeader, BlockRail, Card, Copy, Icon, LineChart, Pager, SearchHero, Stat, StatTile, Time } from '../views/ui';
import { bytes, compactLtc, date, hashrate, ltcParts, num, shortHash, usd } from '../lib/format';
import type { ChainConf, InscConf } from './config';
import { isCoinbase, type InscInfo, type InscItem, type XAddress, type XBlock, type XStats, type XTx } from './source';
import { balanceHistory, BigTxCard, dedupeInscriptions, InscTiles, MinersCard, railX, RICH_PAGE, RichTableX, CollectionCards, type BigTxV, type CollectionV, type DayV, type MinerV, type RichRowV } from './depth';

export function Amt(props: { v: number; t: string; signed?: boolean; unit?: boolean; cls?: string }) {
  const [w, f] = ltcParts(props.v);
  return (
    <span class={`amt ${props.cls ?? ''}`}>
      {props.signed && props.v > 0 ? '+' : ''}
      {w}
      <span class="frac">{f}</span>
      {props.unit === false ? null : <span class="unit"> {props.t}</span>}
    </span>
  );
}

function A(props: { a?: string; self?: string; short?: boolean }) {
  if (!props.a) return <span class="muted">unknown</span>;
  const text = props.short ? shortHash(props.a, 10) : props.a;
  if (props.a === props.self) return <span class="addr self mono">{text}</span>;
  return (
    <a class="addr mono" href={`/address/${props.a}`}>
      {text}
    </a>
  );
}

const outLabel = (o: { type: string; asm?: string }) => (o.type === 'op_return' ? `OP_RETURN ${opReturnText(o.asm)}` : o.type);

function opReturnText(asm?: string) {
  if (!asm) return '';
  const hex = asm.split(' ').pop() ?? '';
  if (!/^[0-9a-f]+$/i.test(hex)) return '';
  let s = '';
  for (let i = 0; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  return /^[\x20-\x7e]+$/.test(s) ? `"${s.slice(0, 80)}"` : shortHash(hex, 8);
}

const conf = (h: number | null, tip: number) => (h === null ? 0 : Math.max(1, tip - h + 1));
const totalOut = (tx: XTx) => tx.vout.reduce((s, o) => s + o.value, 0);

/** One transaction as a flow, inputs on the left and outputs on the right (same as TxFlow). */
export function TxRow(props: { tx: XTx; c: ChainConf; tip: number; self?: string; max?: number }) {
  const { tx, c, self } = props;
  const max = props.max ?? 4;
  const cb = isCoinbase(tx);
  const net = self ? (tx.delta ?? null) : null;
  return (
    <article class="tx">
      <header class="tx-h">
        <a class="mono" href={`/tx/${tx.txid}`}>
          {shortHash(tx.txid, 10)}
        </a>
        <span class="tx-meta">
          {cb ? <span class="chip auto">coinbase</span> : null}
          {tx.height !== null ? (
            <a class="muted" href={`/block/${tx.height}`}>
              #{tx.height}
            </a>
          ) : (
            <span class="chip pending">unconfirmed</span>
          )}
          <Time ts={tx.time} />
        </span>
        {net !== null ? (
          <span class={`tx-net ${net >= 0 ? 'pos' : 'neg'}`}>
            <Amt v={net} t={c.ticker} signed />
          </span>
        ) : (
          <span class="tx-net">
            <Amt v={totalOut(tx)} t={c.ticker} />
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
            tx.vin.slice(0, max).map((i) => (
              <li class={self && i.address === self ? 'me' : ''}>
                {i.address ? (
                  <A a={i.address} self={self} short />
                ) : (
                  <a class="muted small mono" href={`/tx/${i.txid}`} title="Previous output">
                    ↩ {shortHash(i.txid, 6)}:{i.vout}
                  </a>
                )}
                {i.value !== undefined ? <Amt v={i.value} t={c.ticker} cls="r" /> : null}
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
          {tx.vout.slice(0, max).map((o) => (
            <li class={self && o.address === self ? 'me' : ''}>
              {o.address ? <A a={o.address} self={self} short /> : <span class="muted">{o.type === 'op_return' ? 'OP_RETURN' : o.type}</span>}
              <Amt v={o.value} t={c.ticker} cls="r" />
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
        {cb || tx.fee === null ? null : (
          <>
            Fee <Amt v={tx.fee} t={c.ticker} /> ·{' '}
          </>
        )}
        {tx.height !== null ? `${num(conf(tx.height, props.tip))} confirmation${conf(tx.height, props.tip) === 1 ? '' : 's'}` : 'in mempool'}
      </footer>
    </article>
  );
}

export function BlocksTable(props: { blocks: XBlock[]; c: ChainConf; compact?: boolean }) {
  // Fees only when some block on the page paid any: most Bellscoin blocks hold just the coinbase.
  const fees = props.blocks.some((b) => (b.fees ?? 0) > 0);
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Height</th>
            <th>Mined</th>
            <th class="r">Txs</th>
            {props.compact ? null : <th class="r hide-s">Size</th>}
            {fees ? <th class="r hide-s">Fees</th> : null}
            {props.compact ? null : <th class="hide-m">Hash</th>}
          </tr>
        </thead>
        <tbody>
          {props.blocks.map((b) => (
            <tr>
              <td>
                <a href={`/block/${b.height}`}>{num(b.height)}</a>
              </td>
              <td>
                <Time ts={b.time} />
              </td>
              <td class="r">{b.txCount <= 1 ? <span class="muted" title="Only the coinbase transaction">1 (coinbase)</span> : num(b.txCount)}</td>
              {props.compact ? null : <td class="r hide-s">{bytes(b.size)}</td>}
              {fees ? <td class="r hide-s">{b.fees ? <Amt v={b.fees} t={props.c.ticker} unit={false} /> : <span class="muted">0</span>}</td> : null}
              {props.compact ? null : (
                <td class="hide-m mono small">
                  <a href={`/block/${b.hash}`}>{shortHash(b.hash, 8)}</a>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const GRID_CSS = `.insc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px}
.insc-grid a{display:block;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--panel);color:var(--ink)}
.insc-grid a:hover{border-color:var(--accent-2);text-decoration:none}
.insc-grid img{display:block;width:100%;aspect-ratio:1;object-fit:contain;background:var(--bg)}
.insc-grid span{display:block;padding:6px 8px;font-size:.8rem}
.insc-view{display:block;max-width:100%;max-height:560px;margin:0 auto;border-radius:10px;background:var(--bg)}
.insc-frame{width:100%;height:520px;border:0;border-radius:10px;background:var(--bg)}
.insc-text{white-space:pre-wrap;word-break:break-word;max-height:520px;overflow:auto;background:var(--bg);padding:12px;border-radius:10px}
@media (max-width:760px){.insc-grid{grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}.insc-grid span{font-size:.72rem;padding:5px 6px}}`;

export function InscGrid(props: { items: InscItem[]; insc: InscConf }) {
  return (
    <>
      {raw(`<style>${GRID_CSS}</style>`)}
      <div class="insc-grid">
        {props.items.map((i) => (
          <a href={`/inscription/${i.id}`} title={`Inscription #${num(i.number)}`}>
            <img src={`${props.insc.content}/preview/${i.id}`} alt={`Inscription ${num(i.number)} (${i.file_type})`} loading="lazy" decoding="async" referrerpolicy="no-referrer" width="160" height="160" />
            <span>
              #{num(i.number)} <span class="muted" style="display:inline;padding:0">{i.file_type}</span>
            </span>
          </a>
        ))}
      </div>
    </>
  );
}

// ---------- home ----------

export function HomePage(props: { c: ChainConf; stats: XStats; blocks: XBlock[]; insc: InscItem[] | null; big: BigTxV[] | null; miners: MinerV[] | null; cols?: CollectionV[]; days?: DayV[]; rich?: RichRowV[]; supply?: number | null }) {
  const { c, stats: s, blocks } = props;
  const latest = blocks[0];
  const span = blocks.length > 1 ? (blocks[0].time - blocks[blocks.length - 1].time) / (blocks.length - 1) : 0;
  const folded = props.insc ? dedupeInscriptions(props.insc, 12) : null;
  // Daily totals: only finished UTC days, so today's partial count never reads as a drop.
  const today = Math.floor(Date.now() / 86_400_000) * 86_400;
  const full = (props.days ?? []).filter((d) => d.t < today && d.txs !== null);
  const lastDay = full[full.length - 1];
  const prevDay = full[full.length - 2];
  const dayChg = lastDay && prevDay && prevDay.txs ? ((lastDay.txs! - prevDay.txs) / prevDay.txs) * 100 : null;
  const examples: [string, string][] = [];
  if (s.height) examples.push([`Block ${num(s.height)}`, `/block/${s.height}`]);
  const ex = props.rich?.[0]?.address ?? c.sample.address;
  examples.push([shortHash(ex, 6), `/address/${ex}`]);
  if (props.big?.[0]) examples.push([`Tx ${shortHash(props.big[0].txid, 4)}`, `/tx/${props.big[0].txid}`]);
  const price = s.priceUsd ? (s.priceUsd < 0.01 ? '$' + s.priceUsd.toPrecision(3) : usd(s.priceUsd)) : null;
  return (
    <>
      <SearchHero
        title={<>{c.name} explorer</>}
        lead={<>Blocks, transactions, address balances{c.insc ? ', inscriptions' : ''} and the largest {c.ticker} moves, with a free JSON API.</>}
        placeholder={`Search ${c.name}: address, transaction${c.insc ? ', block or inscription' : ' or block'}`}
        hint={`${c.name} mainnet${c.hrp ? `, legacy and ${c.hrp}1 addresses` : ''}. Press / to search from anywhere.`}
        examples={examples}
      />
      <div class="tiles">
        {price ? <StatTile label={`${c.ticker} price`} value={price} sub="from the data source" /> : null}
        <StatTile label="Block height" value={<a href={`/block/${s.height}`}>{num(s.height)}</a>} sub={latest ? <>last block <Time ts={latest.time} /></> : undefined} />
        {lastDay ? (
          <StatTile
            label="Daily txs"
            value={num(lastDay.txs!)}
            change={dayChg}
            spark={full.slice(-7).map((d) => d.txs!)}
            sparkLabel="Transactions per day, last 7 days"
            sub={`on ${date(lastDay.t).slice(0, 10)}`}
            href="/stats"
          />
        ) : null}
        <StatTile label="Mempool" value={s.mempoolCount !== null ? `${num(s.mempoolCount)} txs` : 'unknown'} sub={s.mempoolBytes ? `${bytes(s.mempoolBytes)} waiting` : s.mempoolCount === 0 ? 'all confirmed' : undefined} href="/mempool" />
        {s.fees && s.fees.fast !== s.fees.hour ? <StatTile label="Fee rate" value={`${s.fees.fast.toFixed(1)} sat/vB`} sub={`next block, ${s.fees.hour.toFixed(1)} within an hour`} /> : null}
        {s.difficulty ? <StatTile label="Difficulty" value={compactLtc(s.difficulty * 1e8)} sub={s.hashrate ? `hashrate ${hashrate(s.hashrate)}` : undefined} /> : null}
        <StatTile label="Block time" value={span ? `${(span / 60).toFixed(1)} min` : `${c.blockSeconds / 60} min`} sub={`target ${c.blockSeconds / 60} min, last ${blocks.length} blocks`} />
      </div>
      {blocks.length ? (
        <BlockRail title={`${c.name} blocks`} mined={railX(blocks)} nextSince={latest?.time ?? null} blockSeconds={c.blockSeconds} live right={<a href="/blocks">All blocks →</a>} />
      ) : null}
      <div class="grid-2">
        <BigTxCard c={c} rows={props.big} />
        <MinersCard rows={props.miners} />
      </div>
      {props.rich?.length ? (
        <Card title="Richest addresses" right={<a href="/rich-list">Full rich list →</a>}>
          <RichTableX c={c} rows={props.rich} supply={props.supply ?? null} />
        </Card>
      ) : null}
      {folded && c.insc ? (
        <Card
          title="Latest inscriptions"
          right={
            <span class="small">
              <a href="/collections">Collections →</a>
            </span>
          }
        >
          {folded.shown.length ? (
            <>
              <InscTiles items={folded.shown} insc={c.insc} />
              <p class="small muted x-mix">
                Last {num(props.insc!.length)} inscribed: {folded.mix.map(([t, n]) => `${num(n)} ${t}`).join(', ')}. Runs of near-identical text mints are folded into one tile.
              </p>
            </>
          ) : (
            <p class="muted">Inscriptions are not available right now.</p>
          )}
          {props.cols?.length && (folded.shown.length < 6 || !folded.shown.length) ? (
            <>
              <h3 class="x-sub">Popular collections</h3>
              <CollectionCards rows={props.cols.slice(0, 6)} insc={c.insc} />
            </>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}

// ---------- blocks ----------

export function BlocksPage(props: { c: ChainConf; blocks: XBlock[]; from: number | null }) {
  const { c, blocks } = props;
  const last = blocks[blocks.length - 1];
  const empty = blocks.filter((b) => b.txCount <= 1).length;
  return (
    <>
      <div class="page-h">
        <h1>{c.name} blocks</h1>
        <p class="muted">
          A new {c.name} block about every {c.blockSeconds >= 120 ? `${c.blockSeconds / 60} minutes` : 'minute'}, newest first. Waiting transactions are on the <a href="/mempool">mempool</a> page.
        </p>
      </div>
      {props.from === null && blocks.length ? <BlockRail title="Latest blocks" mined={railX(blocks, 12)} nextSince={blocks[0].time} blockSeconds={c.blockSeconds} live /> : null}
      {empty >= blocks.length / 2 && blocks.length ? (
        <p class="small muted">
          {num(empty)} of these {num(blocks.length)} blocks hold only the coinbase transaction (the miner's reward). That is normal for {c.name}: it is merge-mined with Litecoin, so blocks keep coming every minute even when nobody is sending {c.ticker}.
        </p>
      ) : null}
      <Card>
        <BlocksTable blocks={blocks} c={c} />
        <nav class="pager">
          {props.from !== null ? <a href="/blocks">← Latest</a> : null}
          {last && last.height > 0 ? <a href={`/blocks?from=${last.height - 1}`}>Older →</a> : null}
        </nav>
      </Card>
    </>
  );
}

export function BlockPage(props: { c: ChainConf; b: XBlock; txs: XTx[]; tip: number; page: number; pageSize: number }) {
  const { c, b, tip } = props;
  const cf = conf(b.height, tip);
  const ps = props.pageSize;
  const start = (props.page - 1) * ps;
  const cbTx = props.txs.find(isCoinbase);
  const reward = cbTx ? totalOut(cbTx) : null;
  const miner = cbTx?.vout.find((o) => o.address)?.address;
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          {b.height > 0 ? <a href={`/block/${b.height - 1}`}>← #{num(b.height - 1)}</a> : null} Block {cf > 1 ? <a href={`/block/${b.height + 1}`}>#{num(b.height + 1)} →</a> : null}
        </div>
        <h1>Block #{num(b.height)}</h1>
        <p class="mono break small muted">
          {b.hash} <Copy text={b.hash} />
        </p>
      </div>
      <div class="stats">
        <Stat label="Mined" value={<Time ts={b.time} />} sub={date(b.time)} />
        <Stat label="Transactions" value={num(b.txCount)} sub={`${num(cf)} confirmation${cf === 1 ? '' : 's'}`} />
        <Stat label="Size" value={bytes(b.size)} sub={b.weight ? `${num(b.weight)} WU` : undefined} />
        {reward !== null && props.page === 1 ? <Stat label="Reward" value={<Amt v={reward} t={c.ticker} />} sub={b.fees !== undefined ? <>fees <Amt v={b.fees} t={c.ticker} /></> : 'subsidy + fees'} /> : null}
        {miner ? <Stat label="Paid to" value={<a class="mono" href={`/address/${miner}`}>{shortHash(miner, 6)}</a>} sub="coinbase output" /> : null}
      </div>
      <Card title={b.txCount ? `Transactions ${start + 1}-${Math.min(start + ps, b.txCount)} of ${num(b.txCount)}` : 'Transactions'}>
        {props.txs.map((tx) => (
          <TxRow tx={tx} c={c} tip={tip} />
        ))}
        <Pager page={props.page} pages={Math.ceil(b.txCount / ps)} href={(p) => `/block/${b.height}${p > 1 ? `?page=${p}` : ''}`} />
      </Card>
      <details class="card raw">
        <summary>Header</summary>
        <dl class="kv">
          {b.prev ? (
            <>
              <dt>Previous</dt>
              <dd class="mono break">
                <a href={`/block/${b.prev}`}>{b.prev}</a>
              </dd>
            </>
          ) : null}
          {b.merkle ? (
            <>
              <dt>Merkle root</dt>
              <dd class="mono break">{b.merkle}</dd>
            </>
          ) : null}
          <dt>Version</dt>
          <dd>0x{(b.version >>> 0).toString(16)}</dd>
          <dt>Bits</dt>
          <dd>0x{b.bits}</dd>
          <dt>Nonce</dt>
          <dd>{b.nonce}</dd>
          <dt>Difficulty</dt>
          <dd>{num(Math.round(b.difficulty))}</dd>
        </dl>
        <p class="small">
          <a href={`/api/v1/block/${b.hash}`}>Raw JSON</a>
        </p>
      </details>
    </>
  );
}

// ---------- transaction ----------

export function TxPage(props: { c: ChainConf; tx: XTx; tip: number }) {
  const { c, tx } = props;
  const cb = isCoinbase(tx);
  const out = totalOut(tx);
  const totalIn = tx.vin.reduce((s, i) => s + (i.value ?? 0), 0);
  const cf = conf(tx.height, props.tip);
  return (
    <>
      <div class="page-h">
        <div class="kicker">Transaction</div>
        <h1 class="mono break small-h">
          {tx.txid} <Copy text={tx.txid} />
        </h1>
      </div>
      <div class="stats">
        <Stat label="Status" value={tx.height !== null ? `${num(cf)} confirmation${cf === 1 ? '' : 's'}` : 'Unconfirmed'} sub={tx.height !== null ? <a href={`/block/${tx.height}`}>Block #{num(tx.height)}</a> : 'in mempool'} />
        <Stat label="Time" value={<Time ts={tx.time} />} sub={tx.time ? date(tx.time) : undefined} />
        <Stat label="Amount" value={<Amt v={out} t={c.ticker} />} />
        <Stat label="Fee" value={cb ? 'none (coinbase)' : tx.fee !== null ? <Amt v={tx.fee} t={c.ticker} /> : 'unknown'} sub={!cb && tx.fee !== null && tx.vsize ? `${(tx.fee / tx.vsize).toFixed(2)} sat/vB` : undefined} />
        <Stat label="Size" value={`${num(tx.vsize)} vB`} sub={`${num(tx.size)} B`} />
      </div>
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
                    {i.address ? <A a={i.address} /> : <span class="muted">unknown</span>}{' '}
                    <a class="muted small prev" href={`/tx/${i.txid}`} title="Previous output">
                      ↩ {shortHash(i.txid, 6)}:{i.vout}
                    </a>
                  </span>
                  {i.value !== undefined ? <Amt v={i.value} t={c.ticker} cls="r" /> : null}
                </li>
              ))
            )}
          </ul>
          <div class="arrow" aria-hidden="true">
            →
          </div>
          <ul class="io">
            {tx.vout.map((o) => (
              <li>
                <span class="idx muted">{o.n}</span>
                <span class="grow">{o.address ? <A a={o.address} /> : <span class="muted">{outLabel(o)}</span>}</span>
                <Amt v={o.value} t={c.ticker} cls="r" />
              </li>
            ))}
          </ul>
        </div>
        {!cb && tx.fee !== null ? (
          <p class="muted small">
            Total in <Amt v={totalIn} t={c.ticker} /> · total out <Amt v={out} t={c.ticker} /> · fee <Amt v={tx.fee} t={c.ticker} />
          </p>
        ) : null}
      </Card>
      {c.insc && !cb ? (
        <p class="small muted">
          If this transaction created an inscription, it lives at <a class="mono" href={`/inscription/${tx.txid}i0`}>{shortHash(tx.txid, 8)}i0</a>.
        </p>
      ) : null}
      <details class="card raw">
        <summary>Details</summary>
        <dl class="kv">
          <dt>Version</dt>
          <dd>{tx.version}</dd>
          <dt>Locktime</dt>
          <dd>{tx.locktime}</dd>
          <dt>Block hash</dt>
          <dd class="mono break">{tx.blockHash ? <a href={`/block/${tx.blockHash}`}>{tx.blockHash}</a> : 'pending'}</dd>
        </dl>
        <p class="small">
          <a href={`/api/v1/tx/${tx.txid}`}>Raw JSON</a>
        </p>
      </details>
    </>
  );
}

// ---------- address ----------

/** Axis labels for a balance chart (points in base units): full digits when the range is narrow. */
function coinFmt(t: string, pts: [number, number][]) {
  const ys = pts.map((p) => p[1] / 1e8);
  const lo = Math.min(...ys), hi = Math.max(...ys);
  const narrow = hi > 0 && (hi - lo) / hi < 0.02;
  const d = hi - lo >= 100 ? 0 : hi - lo >= 1 ? 2 : 4;
  return narrow ? (y: number) => `${y.toLocaleString('en-US', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d })} ${t}` : (y: number) => (y === 0 ? `0 ${t}` : `${compactLtc(y * 1e8)} ${t}`);
}

export function AddressPage(props: {
  c: ChainConf;
  info: XAddress;
  kind: string | null;
  txs: XTx[];
  next: string | null;
  cursor: string | null;
  total: number | null;
  tip: number;
  insc: { count: number; items: InscItem[] } | null;
  other?: Child;
  rank?: { rank: number; balance: number } | null;
}) {
  const { c, info: st, txs } = props;
  const a = st.address;
  const hist = props.cursor ? [] : balanceHistory(st.balance, txs);
  return (
    <>
      <AddressHeader
        address={a}
        kind={props.kind ? `${c.name} · ${props.kind}` : c.name}
        ticker={c.ticker}
        uriScheme={c.name.toLowerCase()}
        rank={props.rank?.rank ?? null}
        rankHref={props.rank ? `/rich-list?page=${Math.ceil(props.rank.rank / RICH_PAGE)}#r${props.rank.rank}` : undefined}
        chips={
          props.insc && props.insc.count ? (
            <a class="chip" href={`/address/${a}/inscriptions`}>
              {num(props.insc.count)} inscription{props.insc.count === 1 ? '' : 's'}
            </a>
          ) : undefined
        }
        balance={<Amt v={st.balance} t={c.ticker} />}
        pending={st.pending ? <>Unconfirmed <Amt v={st.pending} t={c.ticker} signed /> in {num(st.pendingTxs)} tx{st.pendingTxs === 1 ? '' : 's'}</> : null}
        facts={[
          ['Total received', <Amt v={st.received} t={c.ticker} />],
          ['Total sent', <Amt v={st.sent} t={c.ticker} />],
          ['Transactions', <>{num(st.txCount + st.pendingTxs)}</>],
          ...(st.utxos !== null ? ([['Unspent outputs', <>{num(st.utxos)}</>]] as [string, Child][]) : []),
          ...(props.insc ? ([['Inscriptions held', props.insc.count ? <a href={`/address/${a}/inscriptions`}>{num(props.insc.count)}</a> : <>0</>]] as [string, Child][]) : []),
        ]}
        chart={hist.length > 1 ? <LineChart points={hist.map(([t, v]) => [t, v / 1e8] as [number, number])} step label={`Balance (${c.ticker})`} fmt={coinFmt(c.ticker, hist)} height={190} /> : null}
        chartTitle="Balance history"
        chartNote={props.next ? `last ${hist.length - 1} transactions` : 'all transactions'}
      />
      {props.other}
      {props.insc && props.insc.items.length && c.insc ? (
        <Card title="Inscriptions" right={props.insc.count > props.insc.items.length ? <a href={`/address/${a}/inscriptions`}>All {num(props.insc.count)} →</a> : undefined}>
          <InscGrid items={props.insc.items} insc={c.insc} />
        </Card>
      ) : null}
      <Card title="Transactions" right={<span class="muted small">{props.cursor ? 'older page' : 'newest first'} · net change for this address</span>}>
        {txs.length ? txs.map((tx) => <TxRow tx={tx} c={c} tip={props.tip} self={a} />) : <p class="muted">No transactions.</p>}
        <nav class="pager">
          {props.cursor ? <a href={`/address/${a}`}>← Newest</a> : null}
          {props.next ? <a href={`/address/${a}?after=${encodeURIComponent(props.next)}`}>Older →</a> : null}
        </nav>
      </Card>
    </>
  );
}

export function AddressInscPage(props: { c: ChainConf; insc: InscConf; address: string; items: InscItem[]; count: number; page: number; pages: number }) {
  const a = props.address;
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          <a href={`/address/${a}`}>{shortHash(a, 10)}</a> · inscriptions
        </div>
        <h1>{num(props.count)} inscriptions</h1>
        <p class="muted mono break small">{a}</p>
      </div>
      <Card>
        {props.items.length ? <InscGrid items={props.items} insc={props.insc} /> : <p class="muted">This address holds no inscriptions.</p>}
        <Pager page={props.page} pages={props.pages} href={(p) => `/address/${a}/inscriptions${p > 1 ? `?page=${p}` : ''}`} />
      </Card>
    </>
  );
}

// ---------- inscription ----------

export function InscriptionPage(props: { c: ChainConf; insc: InscConf; i: InscInfo; text: string | null }) {
  const { insc, i } = props;
  const content = `${insc.content}/content/${i.id}`;
  const preview = `${insc.content}/preview/${i.id}`;
  const mime = (i.mime || '').toLowerCase();
  const genesis = i.id.replace(/i\d+$/, '');
  let view: Child;
  if (props.text !== null) {
    let t = props.text;
    if (mime.includes('json')) {
      try {
        t = JSON.stringify(JSON.parse(t), null, 2);
      } catch {
        // not valid JSON: show as sent
      }
    }
    view = <pre class="insc-text mono small">{t}</pre>;
  } else if (mime.startsWith('image/') && !mime.includes('svg')) {
    view = <img class="insc-view" src={content} alt={`Inscription ${num(i.number)}`} loading="lazy" referrerpolicy="no-referrer" />;
  } else if (mime.startsWith('video/')) {
    view = <video class="insc-view" src={content} controls preload="metadata" />;
  } else if (mime.startsWith('audio/')) {
    view = <audio src={content} controls preload="none" style="width:100%" />;
  } else if (mime.includes('html') || mime.includes('svg')) {
    // Untrusted markup: only ever inside a sandboxed, cross-origin frame (no same-origin, no forms, no popups).
    view = <iframe class="insc-frame" src={content} sandbox="allow-scripts" loading="lazy" referrerpolicy="no-referrer" title={`Inscription ${num(i.number)}`}></iframe>;
  } else {
    view = <img class="insc-view" src={preview} alt={`Preview of inscription ${num(i.number)}`} loading="lazy" referrerpolicy="no-referrer" />;
  }
  return (
    <>
      {raw(`<style>${GRID_CSS}</style>`)}
      <div class="page-h">
        <div class="kicker">Inscription · {i.file_type}</div>
        <h1>Inscription #{num(i.number)}</h1>
        <p class="mono break small muted">
          {i.id} <Copy text={i.id} />
        </p>
      </div>
      <div class="grid-2">
        <Card title="Content" right={<a href={content} rel="noopener nofollow" target="_blank">Open raw →</a>}>
          {view}
        </Card>
        <Card title="Details">
          <dl class="kv">
            <dt>Type</dt>
            <dd class="mono">{i.mime || i.file_type}</dd>
            <dt>Size</dt>
            <dd>{bytes(i.file_size ?? 0)}</dd>
            <dt>Created</dt>
            <dd>
              <Time ts={i.created} /> <span class="muted small">{date(i.created)}</span>
            </dd>
            {i.creation_block ? (
              <>
                <dt>Block</dt>
                <dd>
                  <a href={`/block/${i.creation_block}`}>#{num(i.creation_block)}</a>
                </dd>
              </>
            ) : null}
            <dt>Genesis tx</dt>
            <dd class="mono break">
              <a href={`/tx/${genesis}`}>{shortHash(genesis, 10)}</a>
            </dd>
            {i.genesis_fee ? (
              <>
                <dt>Genesis fee</dt>
                <dd>
                  <Amt v={i.genesis_fee} t={props.c.ticker} />
                </dd>
              </>
            ) : null}
            {i.protocol ? (
              <>
                <dt>Protocol</dt>
                <dd>
                  {i.protocol.name} {i.protocol.valid ? <span class="chip">valid</span> : <span class="chip">not valid</span>}
                </dd>
              </>
            ) : null}
            {i.collection?.name ? (
              <>
                <dt>Collection</dt>
                <dd>{i.collection.name}</dd>
              </>
            ) : null}
          </dl>
          <p class="small muted">Content is served from Nintondo's content host. Interactive inscriptions run in a sandboxed frame.</p>
        </Card>
      </div>
    </>
  );
}

// ---------- misc ----------

export function Message(props: { title: string; body: Child }) {
  return (
    <section class="retry-card msg-card">
      <span class="retry-ic">
        <Icon name="search" size={22} />
      </span>
      <h1>{props.title}</h1>
      <p class="muted">{props.body}</p>
      <form class="msg-search" action="/search" method="get" role="search">
        <label class="sr-only" for="msg-q">
          Search again
        </label>
        <input id="msg-q" name="q" type="search" placeholder="Address, transaction or block" autocomplete="off" spellcheck={false} />
        <button class="btn" type="submit">
          Search
        </button>
      </form>
      <div class="retry-actions">
        <a class="btn ghost" href="/">
          Home
        </a>
        <a class="btn ghost" href="/blocks">
          Latest blocks
        </a>
      </div>
    </section>
  );
}

export function ApiDocs(props: { c: ChainConf; origin: string }) {
  const { c } = props;
  const eps: [string, string][] = [
    ['/api/v1/stats', 'Tip height, mempool size and fee estimates when the source has them.'],
    ['/api/v1/blocks?from={height}', 'Up to 20 blocks, newest first, starting at a height (default: the tip).'],
    ['/api/v1/block/{height or hash}?page=1', 'One block with 25 of its transactions per page.'],
    ['/api/v1/tx/{txid}', 'A transaction with inputs, outputs, fee and confirmations.'],
    ['/api/v1/address/{address}', 'Balance, total received and sent, transaction count.'],
    ['/api/v1/address/{address}/txs?after={cursor}', 'Transaction history, newest first, 25 per page. Pass next from the previous page as after.'],
    ...(c.insc ? ([['/api/v1/address/{address}/inscriptions?page=1', 'Inscriptions held by an address, 24 per page.'], ['/api/v1/inscription/{id}', 'Inscription metadata.']] as [string, string][]) : []),
    ['/api/v1/richlist?page=1', `Rich list, 100 addresses per page, with the total, when it was updated and the distribution summary.${c.id === 'bells' ? ' Empty for Bellscoin until a full holder index exists.' : ''}`],
    ['/api/v1/top-txs?range=24h', 'Largest transactions by total output, range 24h or 7d.'],
    ['/api/v1/miners?range=7d', 'Coinbase payout addresses by blocks found, range 7d or 30d, with share in percent.'],
    ['/api/v1/stats/daily?days=30', 'Daily transactions, volume, blocks, difficulty and hashrate, up to 365 days (UTC).'],
    ...(c.insc ? ([['/api/v1/collections', 'Inscription collections with supply and owner counts.']] as [string, string][]) : []),
  ];
  const sample = (p: string) =>
    p
      .replace('{address}', c.sample.address)
      .replace('{height or hash}', '1')
      .replace(/\?from=\{height\}/, '')
      .replace(/\?after=\{cursor\}/, '')
      .replace(/\{[^}]+\}/, '');
  return (
    <div class="narrow">
      <div class="page-h">
        <h1>{c.name} API</h1>
        <p class="muted">
          Free JSON API for {c.name} ({c.ticker}). No key needed, CORS enabled. Amounts are integers in the smallest unit (1 {c.ticker} = 100,000,000). Responses are cached for a few seconds (tip, mempool, addresses) up to a day
          (confirmed transactions). Please cache on your side too and keep it gentle.
        </p>
      </div>
      <Card>
        <table class="tbl">
          <tbody>
            {eps.map(([p, d]) => (
              <tr>
                <td class="mono small">{/\{(txid|id)\}/.test(p) ? p : <a href={sample(p)}>{p}</a>}</td>
                <td>{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p class="small muted">
          Every endpoint answers GET with <span class="mono">Access-Control-Allow-Origin: *</span>. List endpoints are cached for up to a minute. Base URL: <span class="mono">{props.origin}</span>. Data comes from {c.sources}. Need Litecoin or Dogecoin data too? See the{' '}
          <a href="/developers" data-root>
            ScryptScan developer docs
          </a>
          .
        </p>
      </Card>
    </div>
  );
}

export function AboutText(props: { c: ChainConf }) {
  const { c } = props;
  return (
    <>
      <h2>Where the data comes from</h2>
      <p>
        {c.name} data is read live from{' '}
        {props.c.credits.map(([n, u], i) => (
          <>
            {i ? ' and ' : ''}
            <a href={u} rel="noopener">
              {n}
            </a>
          </>
        ))}
        {c.kind === 'esplora' ? ', which run public Esplora APIs' : ', which publishes a public explorer API'}. Thank you to them for keeping it open. Answers are cached briefly at the edge so this site does not add load. If something looks wrong,
        check it against a node or another explorer.
      </p>
      {c.insc ? <p>Inscriptions, their previews and their content come from Nintondo's inscription index and content host. Inscription content is user made and not reviewed by this site.</p> : null}
      <p>
        The rich list, largest transactions, miner shares and daily stats come from this site's own indexer, which reads new blocks from the same sources every few minutes and stores the results.{' '}
        {c.id === 'bells'
          ? 'A complete Bellscoin holder list needs a dedicated node with an address index, which is planned; until then the rich list page explains the gap instead of showing a partial ranking.'
          : c.id === 'dingo'
            ? 'The Dingocoin rich list and distribution are read from the Dingocoin Explorer.'
            : 'The holder index is built by replaying the chain from the first block.'}
      </p>
      <p>
        There is a free <a href="/api">{c.ticker} JSON API</a> with the same data.
      </p>
    </>
  );
}
