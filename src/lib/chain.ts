// Chain data adapter. Primary source: litecoinspace.org (Esplora/mempool API for Litecoin).
// Everything goes through cachedJson so repeat views do not hammer the upstream.

export type Ctx = { waitUntil(p: Promise<unknown>): void };
const BASE = 'https://litecoinspace.org/api';

export interface Prevout {
  scriptpubkey_type: string;
  scriptpubkey_address?: string;
  value: number;
}
export interface Vin {
  txid: string;
  vout: number;
  prevout: Prevout | null;
  is_coinbase: boolean;
  sequence: number;
  is_pegin?: boolean;
}
export interface Vout {
  scriptpubkey: string;
  scriptpubkey_type: string;
  scriptpubkey_address?: string;
  scriptpubkey_asm?: string;
  value: number;
}
export interface Tx {
  txid: string;
  version: number;
  locktime: number;
  vin: Vin[];
  vout: Vout[];
  size: number;
  weight: number;
  fee: number;
  status: { confirmed: boolean; block_height?: number; block_hash?: string; block_time?: number };
}
export interface AddressStats {
  address: string;
  chain_stats: { funded_txo_count: number; funded_txo_sum: number; spent_txo_count: number; spent_txo_sum: number; tx_count: number };
  mempool_stats: { funded_txo_count: number; funded_txo_sum: number; spent_txo_count: number; spent_txo_sum: number; tx_count: number };
}
export interface Block {
  id: string;
  height: number;
  version: number;
  timestamp: number;
  tx_count: number;
  size: number;
  weight: number;
  merkle_root: string;
  previousblockhash: string;
  mediantime: number;
  nonce: number;
  bits: number;
  difficulty: number;
  extras?: {
    reward?: number;
    totalFees?: number;
    medianFee?: number;
    avgFeeRate?: number;
    totalOutputAmt?: number;
    coinbaseAddress?: string;
    pool?: { id: number; name: string; slug: string };
  };
}

export class NotFound extends Error {}

async function cachedJson<T>(path: string, ttl: number, ctx?: Ctx): Promise<T> {
  const url = BASE + path;
  const cache = caches.default;
  const key = new Request('https://cache.internal/ltc' + path);
  const hit = await cache.match(key);
  if (hit) return (await hit.json()) as T;
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'litecoin-explorer/1.0' } });
  if (res.status === 400 || res.status === 404) throw new NotFound(await res.text());
  if (!res.ok) throw new Error(`upstream ${res.status} for ${path}`);
  const text = await res.text();
  const out = new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` } });
  const put = cache.put(key, out);
  if (ctx) ctx.waitUntil(put);
  else await put;
  return JSON.parse(text) as T;
}

async function cachedText(path: string, ttl: number, ctx?: Ctx): Promise<string> {
  const cache = caches.default;
  const key = new Request('https://cache.internal/ltc-text' + path);
  const hit = await cache.match(key);
  if (hit) return hit.text();
  const res = await fetch(BASE + path, { headers: { 'user-agent': 'litecoin-explorer/1.0' } });
  if (res.status === 400 || res.status === 404) throw new NotFound(await res.text());
  if (!res.ok) throw new Error(`upstream ${res.status} for ${path}`);
  const text = (await res.text()).trim();
  const put = cache.put(key, new Response(text, { headers: { 'cache-control': `public, max-age=${ttl}` } }));
  if (ctx) ctx.waitUntil(put);
  else await put;
  return text;
}

export const chain = {
  tipHeight: (ctx?: Ctx) => cachedText('/blocks/tip/height', 15, ctx).then(Number),
  address: (a: string, ctx?: Ctx) => cachedJson<AddressStats>(`/address/${a}`, 20, ctx),
  addressTxs: (a: string, ctx?: Ctx) => cachedJson<Tx[]>(`/address/${a}/txs`, 20, ctx),
  addressTxsAfter: (a: string, lastTxid: string, ctx?: Ctx) =>
    cachedJson<Tx[]>(`/address/${a}/txs/chain/${lastTxid}`, 300, ctx),
  tx: async (id: string, ctx?: Ctx) => {
    const t = await cachedJson<Tx>(`/tx/${id}`, 30, ctx);
    return t;
  },
  // Confirmed txs never change; cache for a day.
  txConfirmed: (id: string, ctx?: Ctx) => cachedJson<Tx>(`/tx/${id}`, 86400, ctx),
  block: (hash: string, ctx?: Ctx) => cachedJson<Block>(`/v1/block/${hash}`, 600, ctx),
  blockTxs: (hash: string, start: number, ctx?: Ctx) =>
    cachedJson<Tx[]>(`/block/${hash}/txs/${start}`, 3600, ctx),
  blockHash: (height: number, ctx?: Ctx) => cachedText(`/block-height/${height}`, 600, ctx),
  blocks: (from?: number, ctx?: Ctx) =>
    cachedJson<Block[]>(from === undefined ? '/v1/blocks' : `/v1/blocks/${from}`, from === undefined ? 15 : 600, ctx),
  mempool: (ctx?: Ctx) =>
    cachedJson<{ count: number; vsize: number; total_fee: number }>('/mempool', 15, ctx),
  mempoolRecent: (ctx?: Ctx) =>
    cachedJson<{ txid: string; fee: number; vsize: number; value: number }[]>('/mempool/recent', 10, ctx),
  prices: (ctx?: Ctx) => cachedJson<{ time: number; USD: number }>('/v1/prices', 60, ctx),
  hashrate: (ctx?: Ctx) =>
    cachedJson<{ currentHashrate: number; currentDifficulty: number }>('/v1/mining/hashrate/3d', 600, ctx),
  fees: (ctx?: Ctx) =>
    cachedJson<{ fastestFee: number; halfHourFee: number; hourFee: number; economyFee: number }>('/v1/fees/recommended', 30, ctx),
};

/** Net effect of a tx on one address, in litoshis. */
export function netFor(tx: Tx, address: string): number {
  let n = 0;
  for (const i of tx.vin) if (i.prevout?.scriptpubkey_address === address) n -= i.prevout.value;
  for (const o of tx.vout) if (o.scriptpubkey_address === address) n += o.value;
  return n;
}

export function txTotalOut(tx: Tx): number {
  return tx.vout.reduce((s, o) => s + o.value, 0);
}

export function isCoinbase(tx: Tx): boolean {
  return tx.vin.length > 0 && tx.vin[0].is_coinbase;
}

/** MWEB activity shows up as peg-in outputs / HogEx txs with non-standard script types. */
export function mwebHint(tx: Tx): string | null {
  const types = new Set(tx.vout.map((o) => o.scriptpubkey_type));
  if ([...types].some((t) => t.includes('mweb') || t === 'witness_mweb_pegin')) return 'MWEB peg-in';
  if (tx.vin.some((i) => i.is_pegin)) return 'MWEB';
  // HogEx (integrating tx) is the last tx of a block and spends the previous HogAddr.
  if (tx.vout.some((o) => o.scriptpubkey_type === 'witness_mweb_hogaddr')) return 'MWEB HogEx';
  return null;
}
