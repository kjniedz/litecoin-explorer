import type { Label } from '../lib/types';
import { bytes, compactLtc, date, LITOSHI, num, pct, shortHash } from '../lib/format';
import type { MwebBlockDetail, MwebBlockRow, MwebBucket, MwebKernelDetail, MwebMempoolTx, MwebOutputDetail, MwebSpend, MwebSupply } from '../lib/mweb';
import type { Flow } from '../lib/mwebflow';
import { Addr, Amount, Card, Copy, LineChart, Stat, Time, TxLink, Usd } from './ui';

const KernelLink = (p: { id: string | null | undefined; n?: number }) =>
  p.id ? (
    <a class="mono" href={`/mweb/kernel/${p.id}`}>
      {shortHash(p.id, p.n ?? 8)}
    </a>
  ) : (
    <span class="muted">-</span>
  );
const OutputLink = (p: { id: string; n?: number }) => (
  <a class="mono" href={`/mweb/output/${p.id}`}>
    {shortHash(p.id, p.n ?? 8)}
  </a>
);

const Privacy = () => (
  <p class="note small">
    MWEB amounts, senders and receivers are confidential. What is public: the total held in MWEB, peg-ins from regular addresses, peg-outs to regular addresses, fees, and
    the cryptographic commitments (kernels, outputs) that prove nothing was created from thin air.
  </p>
);

/** Two-sided daily bars: peg-ins up, peg-outs down. */
export function PegChart(props: { buckets: MwebBucket[] }) {
  const bs = props.buckets;
  if (bs.length < 2) return <p class="muted small">Not enough history yet.</p>;
  const W = 800, H = 180, mid = H / 2;
  const max = Math.max(...bs.map((b) => Math.max(b.pegin_amount, b.pegout_amount)), 1);
  const bw = W / bs.length;
  return (
    <figure class="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Peg-ins and peg-outs per day">
        {bs.map((b, i) => {
          const hi = (b.pegin_amount / max) * (mid - 4);
          const ho = (b.pegout_amount / max) * (mid - 4);
          const x = (i * bw + bw * 0.15).toFixed(1);
          const w = Math.max(1, bw * 0.7).toFixed(1);
          return (
            <>
              <rect x={x} y={(mid - hi).toFixed(1)} width={w} height={hi.toFixed(1)} class="bar-in">
                <title>
                  {date(b.t).slice(0, 10)}: {compactLtc(b.pegin_amount)} in, {compactLtc(b.pegout_amount)} out
                </title>
              </rect>
              <rect x={x} y={mid.toFixed(1)} width={w} height={ho.toFixed(1)} class="bar-out" />
            </>
          );
        })}
        <line x1="0" x2={W} y1={mid} y2={mid} class="chart-mid" />
      </svg>
      <figcaption class="chart-axis muted small">
        <span>{new Date(bs[0].t * 1000).toISOString().slice(0, 10)}</span>
        <span>
          <span class="key key-in" /> peg-ins (into MWEB) · <span class="key key-out" /> peg-outs · peak day {compactLtc(max)}
        </span>
        <span>{new Date(bs[bs.length - 1].t * 1000).toISOString().slice(0, 10)}</span>
      </figcaption>
    </figure>
  );
}

export function MwebBlocksTable(props: { rows: MwebBlockRow[] }) {
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Block</th>
            <th class="hide-s">Mined</th>
            <th class="r">Kernels</th>
            <th class="r">Peg-ins</th>
            <th class="r">Peg-outs</th>
            <th class="r hide-m">In / out</th>
            <th class="r hide-m">Fees</th>
            <th class="r">MWEB supply</th>
            <th class="r">Change</th>
            <th class="r hide-m">Size</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((b) => (
            <tr class={b.kernel_count ? '' : 'dim'}>
              <td>
                <a href={`/block/${b.block_height}#mweb`}>{num(b.block_height)}</a>
              </td>
              <td class="hide-s">
                <Time ts={b.block_time_unix} />
              </td>
              <td class="r">{num(b.kernel_count)}</td>
              <td class="r">
                {b.pegin_count ? (
                  <>
                    {b.pegin_count} · <Amount lit={b.pegin_amount} unit={false} />
                  </>
                ) : (
                  <span class="muted">0</span>
                )}
              </td>
              <td class="r">
                {b.pegout_count ? (
                  <>
                    {b.pegout_count} · <Amount lit={b.pegout_amount} unit={false} />
                  </>
                ) : (
                  <span class="muted">0</span>
                )}
              </td>
              <td class="r hide-m">
                {b.mweb_input_count} / {b.mweb_output_count}
              </td>
              <td class="r hide-m">{b.fees_total ? <Amount lit={b.fees_total} unit={false} /> : <span class="muted">0</span>}</td>
              <td class="r">{compactLtc(b.supply_litoshi)}</td>
              <td class="r">
                {b.delta_litoshi ? <Amount lit={b.delta_litoshi} unit={false} signed cls={b.delta_litoshi > 0 ? 'pos' : 'neg'} /> : <span class="muted">0</span>}
              </td>
              <td class="r hide-m">{bytes(b.mweb_section_size)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FlowTable(props: { flows: Flow[]; labels: Map<string, Label[]>; self?: string }) {
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Peg</th>
            <th>Address</th>
            <th class="r">Amount</th>
            <th class="hide-s">When</th>
            <th class="hide-m">Tx</th>
            <th class="hide-m">Kernel</th>
          </tr>
        </thead>
        <tbody>
          {props.flows.map((f) => (
            <tr>
              <td>{f.kind === 'in' ? <span class="chip peg-in">into MWEB</span> : <span class="chip peg-out">out of MWEB</span>}</td>
              <td class="a">
                <Addr address={f.address ?? undefined} labels={props.labels} self={props.self} short />
              </td>
              <td class="r">
                <Amount lit={f.value} unit={false} />
              </td>
              <td class="hide-s">
                <Time ts={f.time} />
              </td>
              <td class="hide-m">
                <TxLink txid={f.txid} />
              </td>
              <td class="hide-m">
                <KernelLink id={f.kernel} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Counterparties(props: { rows: { address: string; n: number; v: number; last: number }[]; labels: Map<string, Label[]> }) {
  if (!props.rows.length) return <p class="muted small">Nothing indexed for this window yet.</p>;
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Address</th>
            <th class="r">Pegs</th>
            <th class="r">Total</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r) => (
            <tr>
              <td class="a">
                <Addr address={r.address} labels={props.labels} short />
              </td>
              <td class="r">{num(r.n)}</td>
              <td class="r">
                <Amount lit={r.v} unit={false} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MwebPage(props: {
  supply: MwebSupply | null;
  circulating: number;
  price: number;
  day: { kernel_count: number; pegin_count: number; pegout_count: number; pegin_amount: number; pegout_amount: number; fees_total: number; delta_litoshi: number; mweb_input_count: number; mweb_output_count: number } | null;
  rank: number | null;
  history: MwebBucket[];
  daily: MwebBucket[];
  blocks: MwebBlockRow[];
  asOf: number;
  tip: number;
  pending: MwebMempoolTx[];
  topIn: { address: string; n: number; v: number; last: number }[];
  topOut: { address: string; n: number; v: number; last: number }[];
  largest: Flow[];
  labels: Map<string, Label[]>;
  coverage: { from: number | null; to: number | null; n: number };
}) {
  const s = props.supply;
  const d = props.day;
  const lag = props.tip && props.asOf ? props.tip - props.asOf : 0;
  return (
    <>
      <div class="page-h">
        <div class="kicker">MimbleWimble Extension Block</div>
        <h1>MWEB explorer</h1>
        <p class="muted">
          MWEB is Litecoin's opt-in privacy layer, live since May 2022. Coins peg in from regular addresses, move privately inside the extension block, and peg out to regular
          addresses. This page tracks everything about MWEB that is public, and ties peg-ins and peg-outs to the address registry.
        </p>
      </div>
      {lag > 3 ? (
        <p class="note small">
          The MWEB indexer is {num(lag)} blocks behind the chain tip (indexed to #{num(props.asOf)}). Recent numbers may be incomplete.
        </p>
      ) : null}
      <div class="stats">
        <Stat
          label="Held in MWEB"
          value={s ? `${compactLtc(s.currentLitoshi)} LTC` : 'unknown'}
          sub={
            s ? (
              <>
                {props.circulating ? `${pct((s.currentLitoshi / props.circulating) * 100, 2)} of supply` : null}
                {props.price ? <> · <Usd lit={s.currentLitoshi} price={props.price} /></> : null}
              </>
            ) : undefined
          }
        />
        <Stat
          label="24h change"
          value={d ? <Amount lit={d.delta_litoshi} signed cls={d.delta_litoshi >= 0 ? 'pos' : 'neg'} /> : 'unknown'}
          sub={d && props.price ? <>net peg flow · <Usd lit={Math.abs(d.delta_litoshi)} price={props.price} /></> : 'net peg flow'}
        />
        <Stat label="Peg-ins 24h" value={d ? num(d.pegin_count) : '-'} sub={d ? `${compactLtc(d.pegin_amount)} LTC into MWEB` : undefined} />
        <Stat label="Peg-outs 24h" value={d ? num(d.pegout_count) : '-'} sub={d ? `${compactLtc(d.pegout_amount)} LTC out of MWEB` : undefined} />
        <Stat label="Kernels 24h" value={d ? num(d.kernel_count) : '-'} sub={d ? `${num(d.mweb_input_count)} inputs · ${num(d.mweb_output_count)} outputs` : undefined} />
        <Stat
          label="Rich list position"
          value={props.rank ? `#${num(props.rank)}` : '-'}
          sub={
            <>
              if MWEB were one address · <a href="/rich-list">rich list</a>
            </>
          }
        />
      </div>
      <Privacy />
      <Card title="Coins held in MWEB" right={<span class="muted small">weekly, since activation</span>}>
        <LineChart points={props.history.map((b) => [b.t, b.supply_end_litoshi / LITOSHI] as [number, number])} fmt={(y) => compactLtc(y * LITOSHI) + ' LTC'} />
      </Card>
      <Card title="Peg-ins and peg-outs" right={<span class="muted small">daily, last 90 days</span>}>
        <PegChart buckets={props.daily} />
      </Card>
      <div class="grid-2">
        <Card title="Biggest peg-in sources" right={<span class="muted small">30 days</span>}>
          <Counterparties rows={props.topIn} labels={props.labels} />
        </Card>
        <Card title="Biggest peg-out recipients" right={<span class="muted small">30 days</span>}>
          <Counterparties rows={props.topOut} labels={props.labels} />
        </Card>
      </div>
      <p class="muted small">
        Peg-in sources are the largest input of the transaction that paid into MWEB. Peg-out recipients are the addresses MWEB paid out to.{' '}
        {props.coverage.from ? (
          <>
            Indexed {num(props.coverage.n)} pegs from {date(props.coverage.from).slice(0, 10)}; older history fills in over the next few days.
          </>
        ) : (
          'The peg index is building; check back in a few minutes.'
        )}{' '}
        Know who an address belongs to? <a href="/labels/new">Label it</a>.
      </p>
      {props.largest.length ? (
        <Card title="Largest pegs" right={<span class="muted small">7 days</span>}>
          <FlowTable flows={props.largest} labels={props.labels} />
        </Card>
      ) : null}
      <Card title="Latest MWEB blocks" right={<a href="/mweb/blocks">All MWEB blocks →</a>}>
        <MwebBlocksTable rows={props.blocks} />
      </Card>
      <Card title="Pending MWEB transactions" right={<span class="muted small">{props.pending.length ? `${props.pending.length} waiting` : 'none right now'}</span>}>
        {props.pending.length ? (
          <ul class="list">
            {props.pending.slice(0, 20).map((p) => (
              <li>
                <span class="mono small">{shortHash(p.MempoolTxID, 12)}</span>
                <span class="muted small">fee {p.Fee.toLocaleString('en-US')} lit</span>
                <span class="muted small">
                  <Time ts={Math.floor(Date.parse(p.ObservedAt) / 1000)} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p class="muted small">No MWEB transactions are waiting for a block.</p>
        )}
      </Card>
    </>
  );
}

export function MwebBlocksPage(props: { rows: MwebBlockRow[]; before: number | null; asOf: number }) {
  const last = props.rows[props.rows.length - 1]?.block_height;
  const first = props.rows[0]?.block_height;
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          <a href="/mweb">MWEB</a>
        </div>
        <h1>MWEB blocks</h1>
        <p class="muted">Every Litecoin block since activation carries an extension block. Faded rows had no MWEB transactions.</p>
      </div>
      <Card>
        <MwebBlocksTable rows={props.rows} />
        <nav class="pager">
          {props.before ? <a href={`/mweb/blocks?before=${first + 101}`}>← Newer</a> : <span class="muted">← Newer</span>}
          {props.before ? <a href="/mweb/blocks">Latest</a> : null}
          {last ? <a href={`/mweb/blocks?before=${last}`}>Older →</a> : <span class="muted">Older →</span>}
        </nav>
      </Card>
    </>
  );
}

/** The MWEB part of a canonical block page. */
export function MwebBlockSection(props: { d: MwebBlockDetail; labels: Map<string, Label[]> }) {
  const raw = props.d.mweb;
  if (!props.d.mwebPresent || !raw) return null;
  // The upstream omits empty lists on some blocks: default them so the page never 500s.
  const m = { ...raw, kernels: raw.kernels ?? [], inputs: raw.inputs ?? [], outputs: raw.outputs ?? [] };
  const pegins = props.d.canonicalPegins ?? [];
  const pegouts = props.d.hogEx?.pegoutOutputs ?? [];
  return (
    <section class="card" id="mweb">
      <div class="card-h">
        <h2>
          MWEB extension block <span class="chip mweb">private</span>
        </h2>
        <div class="card-r">
          <a href="/mweb">MWEB explorer →</a>
        </div>
      </div>
      <div class="stats">
        <Stat label="Kernels" value={num(m.kernelCount)} sub={`${num(m.inputCount)} inputs · ${num(m.outputCount)} outputs`} />
        <Stat label="Peg-ins" value={num(pegins.length)} sub={<Amount lit={m.totalPeginAmount} />} />
        <Stat label="Peg-outs" value={num(m.pegoutCount)} sub={<Amount lit={m.totalPegoutAmount} />} />
        <Stat label="MWEB supply" value={`${compactLtc(m.supply.currentLitoshi)} LTC`} sub={<Amount lit={m.supplyChange} signed cls={m.supplyChange >= 0 ? 'pos' : 'neg'} />} />
        <Stat label="Fees" value={<Amount lit={m.totalFees} />} sub={`${num(m.weight)} of ${num(m.weightCap)} weight`} />
      </div>
      {pegins.length ? (
        <>
          <h3>Peg-ins</h3>
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Paid in by tx</th>
                  <th class="r">Amount</th>
                  <th>Kernel</th>
                </tr>
              </thead>
              <tbody>
                {pegins.map((p) => (
                  <tr>
                    <td>
                      <TxLink txid={p.sourceTxHash} />
                      <span class="muted small">:{p.sourceVoutIndex}</span>
                    </td>
                    <td class="r">
                      <Amount lit={p.value} />
                    </td>
                    <td>
                      <KernelLink id={p.kernelId} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
      {pegouts.length ? (
        <>
          <h3>
            Peg-outs <span class="muted small">paid by HogEx {props.d.hogEx ? <TxLink txid={props.d.hogEx.txHash} /> : null}</span>
          </h3>
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>To address</th>
                  <th class="r">Amount</th>
                </tr>
              </thead>
              <tbody>
                {pegouts.map((o) => (
                  <tr>
                    <td class="a">
                      <Addr address={o.addresses?.[0]} labels={props.labels} />
                    </td>
                    <td class="r">
                      <Amount lit={o.value} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
      {m.kernels.length || m.outputs.length || m.inputs.length ? (
        <details class="raw">
          <summary>
            Kernels, inputs and outputs ({m.kernels.length} / {m.inputs.length} / {m.outputs.length})
          </summary>
          <h3>Kernels</h3>
          <ul class="list">
            {m.kernels.map((k) => (
              <li>
                <KernelLink id={k.kernelId} n={12} />
                <span class="muted small">{k.featureFlags.filter((f) => f !== 'STEALTH_EXCESS').join(', ').toLowerCase()}</span>
                {k.fee ? (
                  <span class="muted small">
                    fee <Amount lit={k.fee} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {m.inputs.length ? (
            <>
              <h3>Inputs (spent outputs)</h3>
              <ul class="list">
                {m.inputs.map((i) => (
                  <li>
                    <OutputLink id={i.outputId} n={12} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {m.outputs.length ? (
            <>
              <h3>Outputs</h3>
              <ul class="list">
                {m.outputs.map((o) => (
                  <li>
                    <OutputLink id={o.outputId} n={12} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </details>
      ) : null}
    </section>
  );
}

export function MwebKernelPage(props: { k: MwebKernelDetail; labels: Map<string, Label[]> }) {
  const t1 = props.k.tier1;
  const k = t1?.kernel;
  const t3 = props.k.tier3;
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          <a href="/mweb">MWEB</a> kernel
        </div>
        <h1 class="mono break small-h">
          {props.k.kernelId} <Copy text={props.k.kernelId} />
        </h1>
        <p class="muted small">A kernel is the public proof of one MWEB transaction: its fee, any peg-in or peg-out, and a signature. Amounts moved privately stay hidden.</p>
      </div>
      <div class="stats">
        <Stat label="Block" value={t1 ? <a href={`/block/${t1.blockHeight}#mweb`}>#{num(t1.blockHeight)}</a> : t3?.status ?? 'unknown'} sub={t1 ? <Time ts={t1.blockTime} /> : undefined} />
        <Stat label="Type" value={k ? k.featureFlags.filter((f) => f !== 'STEALTH_EXCESS' && f !== 'FEE').join(', ').toLowerCase() || 'private transfer' : '-'} />
        <Stat label="Fee" value={k?.fee ? <Amount lit={k.fee} /> : '0'} />
        {k?.pegin ? <Stat label="Peg-in" value={<Amount lit={k.pegin} />} sub="into MWEB" /> : null}
        {k ? <Stat label="Supply change" value={<Amount lit={k.supplyChange} signed cls={k.supplyChange >= 0 ? 'pos' : 'neg'} />} /> : null}
      </div>
      {k?.pegouts?.length ? (
        <Card title="Peg-outs">
          <div class="table-wrap">
            <table class="tbl">
              <tbody>
                {k.pegouts.map((o) => (
                  <tr>
                    <td class="a">
                      <Addr address={o.addresses?.[0]} labels={props.labels} />
                    </td>
                    <td class="r">
                      <Amount lit={o.value} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
      {t3?.outputIds?.length || t3?.spentOutputIds?.length ? (
        <div class="grid-2">
          <Card title="Spent outputs">
            <ul class="list">
              {(t3.spentOutputIds ?? []).map((id) => (
                <li>
                  <OutputLink id={id} n={14} />
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Created outputs">
            <ul class="list">
              {(t3.outputIds ?? []).map((id) => (
                <li>
                  <OutputLink id={id} n={14} />
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}
      {k ? (
        <details class="card raw">
          <summary>Cryptographic fields</summary>
          <dl class="kv">
            <dt>Excess</dt>
            <dd class="mono break">{k.excessHex}</dd>
            {k.stealthExcessHex ? (
              <>
                <dt>Stealth excess</dt>
                <dd class="mono break">{k.stealthExcessHex}</dd>
              </>
            ) : null}
            <dt>Signature</dt>
            <dd class="mono break">{k.signatureHex}</dd>
            <dt>Features</dt>
            <dd>{k.featureFlags.join(', ')}</dd>
          </dl>
        </details>
      ) : null}
    </>
  );
}

export function MwebOutputPage(props: { o: MwebOutputDetail; spend: MwebSpend | null }) {
  const o = props.o.output;
  return (
    <>
      <div class="page-h">
        <div class="kicker">
          <a href="/mweb">MWEB</a> output
        </div>
        <h1 class="mono break small-h">
          {o.outputId} <Copy text={o.outputId} />
        </h1>
        <p class="muted small">An MWEB output holds a hidden amount for a stealth address. Only its owner can see the value; the range proof shows it is not negative.</p>
      </div>
      <div class="stats">
        <Stat label="Created" value={props.o.blockHeight ? <a href={`/block/${props.o.blockHeight}#mweb`}>#{num(props.o.blockHeight)}</a> : 'unknown'} sub={props.o.blockTime ? <Time ts={props.o.blockTime} /> : undefined} />
        <Stat
          label="Status"
          value={props.spend ? 'Spent' : props.o.spentAtHeight ? 'Spent' : 'Unspent'}
          sub={props.spend ? <a href={`/block/${props.spend.blockHeight}#mweb`}>in block #{num(props.spend.blockHeight)}</a> : undefined}
        />
        <Stat label="Leaf index" value={num(o.leafIndex)} sub="position in the output MMR" />
        <Stat label="Range proof" value={o.hasRangeProof ? 'present' : 'none'} />
      </div>
      <details class="card raw" open>
        <summary>Fields</summary>
        <dl class="kv">
          <dt>Commitment</dt>
          <dd class="mono break">{o.commitmentHex}</dd>
          <dt>Sender key</dt>
          <dd class="mono break">{o.senderPubKeyHex}</dd>
          <dt>Receiver key</dt>
          <dd class="mono break">{o.receiverPubKeyHex}</dd>
          {o.message?.keyExchangePubKeyHex ? (
            <>
              <dt>Key exchange</dt>
              <dd class="mono break">{o.message.keyExchangePubKeyHex}</dd>
            </>
          ) : null}
          {o.message?.viewTag !== undefined ? (
            <>
              <dt>View tag</dt>
              <dd>{o.message.viewTag}</dd>
            </>
          ) : null}
          {o.rangeProofHashHex ? (
            <>
              <dt>Range proof hash</dt>
              <dd class="mono break">{o.rangeProofHashHex}</dd>
            </>
          ) : null}
          {props.spend ? (
            <>
              <dt>Spent by input</dt>
              <dd class="mono break">{props.spend.input.inputHash}</dd>
            </>
          ) : null}
        </dl>
      </details>
    </>
  );
}

/** MWEB activity for an address or an entity's addresses. */
export function MwebFlowsCard(props: {
  flows: Flow[];
  totals: { in_n: number; in_v: number; out_n: number; out_v: number };
  labels: Map<string, Label[]>;
  self?: string;
  title?: string;
}) {
  const t = props.totals;
  if (!t.in_n && !t.out_n) return null;
  return (
    <Card title={props.title ?? 'MWEB activity'} right={<a href="/mweb">What is MWEB?</a>}>
      <p class="small">
        {t.in_n ? (
          <>
            Pegged <strong><Amount lit={t.in_v} /></strong> into MWEB in {num(t.in_n)} {t.in_n === 1 ? 'peg' : 'pegs'}.{' '}
          </>
        ) : null}
        {t.out_n ? (
          <>
            Received <strong><Amount lit={t.out_v} /></strong> from MWEB in {num(t.out_n)} {t.out_n === 1 ? 'peg-out' : 'peg-outs'}.
          </>
        ) : null}{' '}
        <span class="muted">Since our MWEB index began.</span>
      </p>
      <FlowTable flows={props.flows} labels={props.labels} self={props.self} />
    </Card>
  );
}
