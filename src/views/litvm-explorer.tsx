// LitVMScan explorer pages over the live LitVM network's public Blockscout API (src/lib/litvm.ts):
// /blocks, /block/:n, /tx/:hash, /address/:addr and /search. They run against the LiteForge testnet now
// (labelled and noindex) and switch to mainnet with the LITVM_MAINNET_* variables, so the explorer is
// ready on launch day.
import type { Child } from 'hono/jsx';
import { bs, BsNotFound, isAddr, isHeight, isTxHash, short, units, type BsAddress, type BsBlock, type BsCounters, type BsPage, type BsTokenBalance, type BsTransfer, type BsTx, type LitvmNet } from '../lib/litvm';
import type { Site } from '../lib/sites';
import { Card, Copy, NotFoundCard, StatTile } from './ui';
import { renderSite, type SiteDeps } from './soon';

const GAS = 'zkLTC';
const n = (v: string | number | null | undefined) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '-' : Number(v).toLocaleString('en-US'));
const when = (iso: string | null | undefined) => (iso ? iso.replace('T', ' ').slice(0, 19) + ' UTC' : '-');

function NetBanner(props: { net: LitvmNet }) {
  if (props.net.mainnet) return null;
  return (
    <p class="notice small">
      <strong>{props.net.name}.</strong> These pages read the LitVM testnet so the explorer is ready for mainnet. Testnet coins have no value.
    </p>
  );
}

function A(props: { a: { hash: string; name?: string | null; is_contract?: boolean } | null | undefined; full?: boolean }) {
  const a = props.a;
  if (!a?.hash) return <span class="muted">-</span>;
  return (
    <a class="mono" href={`/address/${a.hash}`} title={a.hash}>
      {a.name ? a.name : props.full ? a.hash : short(a.hash, 6)}
    </a>
  );
}

function TxRows(props: { txs: BsTx[]; self?: string }) {
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Transaction</th>
            <th>Method</th>
            <th>From</th>
            <th>To</th>
            <th class="r">Value ({GAS})</th>
          </tr>
        </thead>
        <tbody>
          {props.txs.map((t) => (
            <tr>
              <td>
                <a class="mono" href={`/tx/${t.hash}`}>
                  {short(t.hash, 6)}
                </a>
                {t.status === 'error' ? <span class="warn small"> failed</span> : null}
              </td>
              <td class="small">{t.method ?? (t.created_contract ? 'create' : 'transfer')}</td>
              <td>{props.self && t.from.hash.toLowerCase() === props.self.toLowerCase() ? <span class="muted small">this address</span> : <A a={t.from} />}</td>
              <td>{t.to ? props.self && t.to.hash.toLowerCase() === props.self.toLowerCase() ? <span class="muted small">this address</span> : <A a={t.to} /> : <A a={t.created_contract} />}</td>
              <td class="num r">{units(t.value, 18, 6)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Transfers(props: { list: BsTransfer[] }) {
  return (
    <div class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>Token</th>
            <th>From</th>
            <th>To</th>
            <th class="r">Amount</th>
          </tr>
        </thead>
        <tbody>
          {props.list.map((t) => {
            const dec = Number(t.total?.decimals ?? t.token.decimals ?? 0);
            const amount = t.total?.value != null ? units(t.total.value, Number.isFinite(dec) ? dec : 0, 6) : t.total?.token_id ? `#${short(t.total.token_id, 6)}` : '-';
            return (
              <tr>
                <td>
                  <a href={`/address/${t.token.address_hash ?? t.token.address}`}>{t.token.symbol || t.token.name || 'token'}</a> <span class="muted small">{t.token_type ?? t.token.type}</span>
                </td>
                <td>
                  <A a={t.from} />
                </td>
                <td>
                  <A a={t.to} />
                </td>
                <td class="num r">{amount}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function BlocksPage(props: { net: LitvmNet; blocks: BsBlock[] }) {
  return (
    <>
      <NetBanner net={props.net} />
      <h1>Latest LitVM blocks</h1>
      <Card>
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Block</th>
                <th class="r">Transactions</th>
                <th class="r">Gas used</th>
                <th class="r">Time (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {props.blocks.map((b) => (
                <tr>
                  <td>
                    <a href={`/block/${b.height}`}>{n(b.height)}</a>
                  </td>
                  <td class="num r">{n(b.transactions_count)}</td>
                  <td class="num r">{n(b.gas_used)}</td>
                  <td class="r small nowrap">{when(b.timestamp).slice(11)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function BlockPage(props: { net: LitvmNet; b: BsBlock; txs: BsTx[] }) {
  const { b } = props;
  return (
    <>
      <NetBanner net={props.net} />
      <h1>Block {n(b.height)}</h1>
      <Card>
        <dl class="kv lv-kv">
          <dt>Hash</dt>
          <dd class="mono break">
            {b.hash} <Copy text={b.hash} />
          </dd>
          <dt>Time</dt>
          <dd>{when(b.timestamp)}</dd>
          <dt>Transactions</dt>
          <dd>{n(b.transactions_count)}</dd>
          <dt>Gas used</dt>
          <dd>
            {n(b.gas_used)} of {n(b.gas_limit)}
          </dd>
          {b.base_fee_per_gas ? (
            <>
              <dt>Base fee</dt>
              <dd>{units(b.base_fee_per_gas, 9, 4)} gwei</dd>
            </>
          ) : null}
          <dt>Parent</dt>
          <dd>{b.height > 0 ? <a href={`/block/${b.height - 1}`}>{n(b.height - 1)}</a> : '-'}</dd>
        </dl>
        <p class="small">
          {b.height > 0 ? <a href={`/block/${b.height - 1}`}>← Previous block</a> : null} <a href={`/block/${b.height + 1}`}>Next block →</a>
        </p>
      </Card>
      {props.txs.length ? (
        <Card title="Transactions">
          <TxRows txs={props.txs} />
        </Card>
      ) : null}
    </>
  );
}

function TxPage(props: { net: LitvmNet; t: BsTx }) {
  const { t } = props;
  const failed = t.status === 'error' || (t.result && t.result !== 'success' && t.result !== 'pending');
  return (
    <>
      <NetBanner net={props.net} />
      <h1>Transaction</h1>
      <Card>
        <dl class="kv lv-kv">
          <dt>Hash</dt>
          <dd class="mono break">
            {t.hash} <Copy text={t.hash} />
          </dd>
          <dt>Status</dt>
          <dd>{t.block_number == null ? 'Pending' : failed ? <span class="warn">Failed{typeof t.result === 'string' ? `: ${t.result}` : ''}</span> : <span class="ok">Success</span>}</dd>
          <dt>Block</dt>
          <dd>{t.block_number != null ? <a href={`/block/${t.block_number}`}>{n(t.block_number)}</a> : '-'}</dd>
          <dt>Time</dt>
          <dd>{when(t.timestamp)}</dd>
          <dt>From</dt>
          <dd>
            <A a={t.from} full />
          </dd>
          <dt>{t.to ? 'To' : 'Created'}</dt>
          <dd>
            <A a={t.to ?? t.created_contract} full />
          </dd>
          {t.method ? (
            <>
              <dt>Method</dt>
              <dd class="mono">{t.method}</dd>
            </>
          ) : null}
          <dt>Value</dt>
          <dd>
            {units(t.value, 18, 8)} {GAS}
          </dd>
          <dt>Fee</dt>
          <dd>
            {t.fee ? `${units(t.fee.value, 18, 10)} ${GAS}` : '-'}
            {t.gas_price ? <span class="muted small"> at {units(t.gas_price, 9, 4)} gwei</span> : null}
          </dd>
          <dt>Gas</dt>
          <dd>
            {n(t.gas_used)} used of {n(t.gas_limit)}
          </dd>
          {t.nonce != null ? (
            <>
              <dt>Nonce</dt>
              <dd>{n(t.nonce)}</dd>
            </>
          ) : null}
        </dl>
      </Card>
      {t.token_transfers?.length ? (
        <Card title="Token transfers">
          <Transfers list={t.token_transfers} />
        </Card>
      ) : null}
    </>
  );
}

function AddressPage(props: { net: LitvmNet; a: BsAddress; counters: BsCounters | null; txs: BsTx[]; tokens: BsTokenBalance[] }) {
  const { a, counters } = props;
  return (
    <>
      <NetBanner net={props.net} />
      <h1>{a.token ? `${a.token.name ?? 'Token'}${a.token.symbol ? ` (${a.token.symbol})` : ''}` : a.is_contract ? 'Contract' : 'Address'}</h1>
      <p class="mono break">
        {a.hash} <Copy text={a.hash} />
      </p>
      <div class="tiles">
        <StatTile label="Balance" value={`${units(a.coin_balance, 18, 6)} ${GAS}`} />
        <StatTile label="Transactions" value={n(counters?.transactions_count)} />
        <StatTile label="Token transfers" value={n(counters?.token_transfers_count)} />
      </div>
      {a.token ? (
        <Card title="Token">
          <dl class="kv lv-kv">
            <dt>Type</dt>
            <dd>{a.token.type ?? '-'}</dd>
            <dt>Holders</dt>
            <dd>{n(a.token.holders_count)}</dd>
            {a.token.total_supply ? (
              <>
                <dt>Total supply</dt>
                <dd>{units(a.token.total_supply, Number(a.token.decimals ?? 0) || 0, 2)}</dd>
              </>
            ) : null}
          </dl>
        </Card>
      ) : null}
      {a.is_contract ? (
        <Card title="Contract">
          <dl class="kv lv-kv">
            <dt>Verified source</dt>
            <dd>{a.is_verified ? <span class="ok">Yes</span> : 'No'}</dd>
            {a.creator_address_hash ? (
              <>
                <dt>Creator</dt>
                <dd>
                  <A a={{ hash: a.creator_address_hash }} full />
                </dd>
              </>
            ) : null}
            {a.creation_transaction_hash ? (
              <>
                <dt>Created in</dt>
                <dd>
                  <a class="mono" href={`/tx/${a.creation_transaction_hash}`}>
                    {short(a.creation_transaction_hash, 8)}
                  </a>
                </dd>
              </>
            ) : null}
          </dl>
        </Card>
      ) : null}
      {props.tokens.length ? (
        <Card title="Token balances">
          <div class="table-wrap">
            <table class="tbl">
              <tbody>
                {props.tokens.slice(0, 25).map((t) => (
                  <tr>
                    <td>
                      <a href={`/address/${t.token.address_hash ?? t.token.address}`}>{t.token.name || t.token.symbol || 'token'}</a> <span class="muted small">{t.token.type}</span>
                    </td>
                    <td class="num r">
                      {units(t.value, Number(t.token.decimals ?? 0) || 0, 4)} {t.token.symbol ?? ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
      <Card title="Latest transactions">{props.txs.length ? <TxRows txs={props.txs} self={a.hash} /> : <p class="muted">No transactions yet.</p>}</Card>
    </>
  );
}

const opt = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/** Explorer routes on litvmscan.com; null for any other path. */
export async function litvmExplorer(site: Site, req: Request, ctx: ExecutionContext, deps: SiteDeps, net: LitvmNet): Promise<Response | null> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const noindex = !net.mainnet;
  const render = (path: string, title: string, body: Child, description: string, status = 200) =>
    renderSite(site, deps, path, title, body, { description, noindex, crumbs: [['Home', '/'], [title, path]] }, status);
  const notFound = (what: string) =>
    renderSite(site, deps, p, 'Not found', <NotFoundCard site={site.id} title={`${what} not found`} body={`${site.name} could not find this ${what.toLowerCase()} on the ${net.name}.`} placeholder="Address, transaction or block" />, { noindex: true }, 404);
  const busy = () => {
    const r = renderSite(site, deps, p, 'Explorer busy', <NotFoundCard site={site.id} title="The LitVM explorer is not answering" body="The network's public API did not respond. Try again in a minute." placeholder="Address, transaction or block" />, { noindex: true }, 503);
    r.headers.set('retry-after', '60');
    r.headers.set('cache-control', 'no-store');
    return r;
  };
  try {
    if (p === '/blocks') {
      const page = await bs<BsPage<BsBlock>>(net, '/blocks?type=block', 10, ctx);
      return render('/blocks', 'Latest blocks', <BlocksPage net={net} blocks={page.items.slice(0, 50)} />, `Latest blocks on the ${net.name}: height, transactions, gas used and time.`);
    }
    if (p === '/search') {
      const q = (url.searchParams.get('q') ?? '').trim();
      if (isTxHash(q)) {
        const tx = await opt(bs<BsTx>(net, `/transactions/${q}`, 30, ctx));
        return Response.redirect(new URL(tx ? `/tx/${q}` : `/block/${q}`, url).toString(), 302);
      }
      if (isAddr(q)) return Response.redirect(new URL(`/address/${q}`, url).toString(), 302);
      if (isHeight(q)) return Response.redirect(new URL(`/block/${q}`, url).toString(), 302);
      if (q.length >= 2) {
        const hits = await opt(bs<BsPage<{ type: string; address_hash?: string; transaction_hash?: string; block_number?: number; name?: string | null; symbol?: string | null }>>(net, `/search?q=${encodeURIComponent(q)}`, 60, ctx));
        const h = hits?.items?.[0];
        if (h?.address_hash) return Response.redirect(new URL(`/address/${h.address_hash}`, url).toString(), 302);
        if (h?.transaction_hash) return Response.redirect(new URL(`/tx/${h.transaction_hash}`, url).toString(), 302);
        if (h?.block_number != null) return Response.redirect(new URL(`/block/${h.block_number}`, url).toString(), 302);
      }
      return renderSite(site, deps, '/search', 'No results', <NotFoundCard site={site.id} title="Nothing found" body={`No address, transaction, block or token on the ${net.name} matches that search.`} placeholder="Address, transaction or block" />, { noindex: true, q }, 404);
    }
    let m = p.match(/^\/block\/(\d{1,12}|0x[0-9a-fA-F]{64})$/);
    if (m) {
      const id = m[1];
      const b = await bs<BsBlock>(net, `/blocks/${id}`, isHeight(id) ? 3600 : 3600, ctx).catch((e) => {
        if (e instanceof BsNotFound) return null;
        throw e;
      });
      if (!b) return notFound('Block');
      const txs = await opt(bs<BsPage<BsTx>>(net, `/blocks/${b.height}/transactions`, 3600, ctx));
      return render(`/block/${b.height}`, `Block ${n(b.height)}`, <BlockPage net={net} b={b} txs={txs?.items ?? []} />, `LitVM block ${n(b.height)}: ${n(b.transactions_count)} transactions, gas used and time.`);
    }
    m = p.match(/^\/tx\/(0x[0-9a-fA-F]{64})$/);
    if (m) {
      const t = await bs<BsTx>(net, `/transactions/${m[1]}`, 30, ctx).catch((e) => {
        if (e instanceof BsNotFound) return null;
        throw e;
      });
      if (!t) return notFound('Transaction');
      return render(`/tx/${t.hash}`, `Transaction ${short(t.hash, 6)}`, <TxPage net={net} t={t} />, `LitVM transaction ${t.hash}: status, value, fee and token transfers.`);
    }
    m = p.match(/^\/address\/(0x[0-9a-fA-F]{40})$/);
    if (m) {
      const a = await bs<BsAddress>(net, `/addresses/${m[1]}`, 30, ctx).catch((e) => {
        if (e instanceof BsNotFound) return null;
        throw e;
      });
      if (!a) return notFound('Address');
      const [counters, txs, tokens] = await Promise.all([
        opt(bs<BsCounters>(net, `/addresses/${a.hash}/counters`, 60, ctx)),
        opt(bs<BsPage<BsTx>>(net, `/addresses/${a.hash}/transactions`, 30, ctx)),
        opt(bs<BsTokenBalance[]>(net, `/addresses/${a.hash}/token-balances`, 60, ctx)),
      ]);
      return render(
        `/address/${a.hash}`,
        a.token ? `${a.token.symbol ?? a.token.name ?? 'Token'} token` : `Address ${short(a.hash, 6)}`,
        <AddressPage net={net} a={a} counters={counters} txs={txs?.items?.slice(0, 25) ?? []} tokens={Array.isArray(tokens) ? tokens : []} />,
        `LitVM address ${a.hash}: ${GAS} balance, transactions and token balances.`,
      );
    }
  } catch (e) {
    console.warn('litvm explorer', p, String(e).slice(0, 160));
    return busy();
  }
  return null;
}
