import type pg from 'pg';
import { satsToCoins, type CoinConfig } from './config.ts';
import { Blockbook } from './blockbook.ts';
import { sch, getTip } from './db.ts';
import { keyKind, OP_RETURN } from './parse.ts';
import { RANKED } from './analytics.ts';

export interface AddressCheck {
  address: string;
  ok: boolean;
  ours: { balance: string; received: string; sent: string; tx_count: number } | null;
  blockbook: { balance: string; received: string; sent: string; tx_count: number } | null;
  note?: string;
}

/**
 * Compare one address with Blockbook /api/v2/address/{addr}?details=basic (confirmed values).
 * Our tip must equal Blockbook's for an exact match. Known benign differences: an address that also
 * received P2PK outputs (we merge P2PK into the P2PKH row, Blockbook indexes them separately).
 */
export async function verifyAddress(pool: pg.Pool, coin: CoinConfig, address: string, bb = new Blockbook(coin.blockbook)): Promise<AddressCheck> {
  const r = await pool.query(`SELECT balance::text, received::text, sent::text, tx_count FROM ${sch(coin)}.balances WHERE address = $1`, [address]);
  const ours = r.rowCount ? { balance: r.rows[0].balance, received: r.rows[0].received, sent: r.rows[0].sent, tx_count: r.rows[0].tx_count } : null;
  if (keyKind(address) !== 0) return { address, ok: true, ours, blockbook: null, note: 'pseudo address, not comparable with Blockbook' };
  const a = await bb.address(address);
  const theirs = { balance: a.balance, received: a.totalReceived, sent: a.totalSent, tx_count: a.txs };
  const mine = ours ?? { balance: '0', received: '0', sent: '0', tx_count: 0 };
  const ok = mine.balance === theirs.balance && mine.received === theirs.received && mine.sent === theirs.sent && mine.tx_count === theirs.tx_count;
  return { address, ok, ours, blockbook: theirs };
}

export async function verifyTop(pool: pg.Pool, coin: CoinConfig, n: number, bb = new Blockbook(coin.blockbook)): Promise<AddressCheck[]> {
  const r = await pool.query(`SELECT address FROM ${sch(coin)}.balances WHERE ${RANKED} AND kind = 0 ORDER BY balance DESC, address LIMIT $1`, [n]);
  const out: AddressCheck[] = [];
  for (const row of r.rows) out.push(await verifyAddress(pool, coin, row.address, bb));
  return out;
}

async function rpc(coin: CoinConfig, method: string, params: unknown[] = []): Promise<any> {
  if (!coin.rpc) throw new Error(`${coin.id}: no rpc configured`);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (coin.rpc.user !== undefined) headers.authorization = 'Basic ' + Buffer.from(`${coin.rpc.user}:${coin.rpc.password ?? ''}`).toString('base64');
  const res = await fetch(coin.rpc.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '1.0', id: 'indexer', method, params }), signal: AbortSignal.timeout(30 * 60_000) });
  const body = (await res.json()) as { result: any; error: any };
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

/** Parse an RPC decimal amount (JSON number like 12345.6789) into base units without float math. */
export function rpcAmountToSats(v: number | string, decimals: number): bigint {
  const s = typeof v === 'number' ? v.toFixed(decimals) : v;
  const [w, f = ''] = s.split('.');
  return BigInt(w) * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

/**
 * Supply check.
 *  1. Internal: sum(balances) must equal blocks.supply at our tip (running sum of every block's
 *     outputs minus inputs). This catches any bookkeeping bug and needs no node access.
 *  2. External (needs rpc in config): node gettxoutsetinfo.total_amount is the UTXO set total.
 *     Expected relation: ours_total - op_return_burned - genesis_coinbase == total_amount, because
 *     the UTXO set excludes provably unspendable outputs (OP_RETURN) and the genesis coinbase,
 *     which Bitcoin-derived nodes never add to the UTXO set. Heights must match; if the node moved
 *     on during the call the difference is reported and the check should be rerun.
 */
export async function verifySupply(pool: pg.Pool, coin: CoinConfig, bb = new Blockbook(coin.blockbook)) {
  const s = sch(coin);
  const tip = await getTip(pool, coin);
  if (!tip) throw new Error('nothing indexed');
  const sum = await pool.query(`SELECT coalesce(sum(balance), 0)::text AS total FROM ${s}.balances`);
  const total = BigInt(sum.rows[0].total);
  const opr = await pool.query(`SELECT balance::text FROM ${s}.balances WHERE address = $1`, [OP_RETURN]);
  const opReturn = opr.rowCount ? BigInt(opr.rows[0].balance) : 0n;
  const internalOk = total === tip.supply;

  let genesis = 0n;
  try {
    const g = await bb.block(0);
    for (const tx of g.txs) for (const o of tx.vout) genesis += BigInt(o.value ?? '0');
  } catch {
    /* blockbook unreachable: genesis unknown */
  }

  const result: Record<string, unknown> = {
    coin: coin.id,
    height: tip.height,
    internal: { ok: internalOk, sum_of_balances: satsToCoins(total, coin.decimals), running_supply: satsToCoins(tip.supply, coin.decimals) },
    op_return_burned: satsToCoins(opReturn, coin.decimals),
    genesis_coinbase: satsToCoins(genesis, coin.decimals),
    expected_utxo_total: satsToCoins(total - opReturn - genesis, coin.decimals),
  };
  if (coin.rpc) {
    const info = await rpc(coin, 'gettxoutsetinfo');
    const nodeTotal = rpcAmountToSats(info.total_amount, coin.decimals);
    const diff = total - opReturn - genesis - nodeTotal;
    result.node = { height: info.height, total_amount: satsToCoins(nodeTotal, coin.decimals), txouts: info.txouts };
    result.external = { ok: diff === 0n && info.height === tip.height, diff: satsToCoins(diff, coin.decimals), same_height: info.height === tip.height };
  } else {
    result.external = { ok: null, note: 'no rpc configured; set coins[].rpc to compare with gettxoutsetinfo' };
  }
  return result;
}
