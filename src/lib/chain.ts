// Chain data adapters. Litecoin: litecoinspace.org (Esplora/mempool API). Dogecoin: SoChain v3,
// mapped into the same Esplora shapes so every page renders both. Everything goes through
// cachedFetch so repeat views do not hammer the upstream.
import { C } from './coin';
import { blockbookApi } from './blockbook';
import { tfetch } from './health';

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
    /** Fee rate percentiles of the block's txs (min, 10, 25, 50, 75, 90, max), base units per vB. */
    feePercentiles?: number[];
  };
}

export class NotFound extends Error {}

export interface MempoolTx { txid: string; fee: number; vsize: number; value: number }
export interface Fees { fastestFee: number; halfHourFee: number; hourFee: number; economyFee: number }
export interface TxPage { txs: Tx[]; next: string | null }

/** Chain data source. LTC: litecoinspace.org (Esplora). DOGE: SoChain v3 mapped to Esplora shapes. */
export interface ChainApi {
  blockPageSize: number;
  tipHeight(ctx?: Ctx): Promise<number>;
  address(a: string, ctx?: Ctx): Promise<AddressStats>;
  /** One page of an address's txs, newest first. `cursor` comes from a previous page's `next`. */
  addressTxs(a: string, cursor: string | undefined, ctx?: Ctx): Promise<TxPage>;
  tx(id: string, ctx?: Ctx): Promise<Tx>;
  block(hashOrHeight: string, ctx?: Ctx): Promise<Block>;
  blockHash(height: number, ctx?: Ctx): Promise<string>;
  blockTxs(hash: string, start: number, ctx?: Ctx): Promise<Tx[]>;
  blocks(from?: number, ctx?: Ctx): Promise<Block[]>;
  mempool(ctx?: Ctx): Promise<{ count: number; vsize: number; total_fee: number }>;
  mempoolRecent(ctx?: Ctx): Promise<MempoolTx[]>;
  prices(ctx?: Ctx): Promise<{ time: number; USD: number }>;
  hashrate(ctx?: Ctx): Promise<{ currentHashrate: number; currentDifficulty: number }>;
  fees(ctx?: Ctx): Promise<Fees>;
}

type FetchOpts = { ttl: number; ctx?: Ctx; headers?: Record<string, string>; text?: boolean; timeout?: number };

/** fetch + edge cache. 400/404 become NotFound. */
export async function cachedFetch(url: string, o: FetchOpts): Promise<string> {
  const cache = caches.default;
  const key = new Request('https://cache.internal/' + encodeURIComponent(url));
  const hit = await cache.match(key);
  if (hit) return hit.text();
  const res = await tfetch(url, {
    headers: { accept: o.text ? 'text/plain' : 'application/json', 'user-agent': 'scryptscan/1.0', ...o.headers },
    signal: AbortSignal.timeout(o.timeout ?? 10_000),
  });
  if (res.status === 400 || res.status === 404) throw new NotFound(await res.text());
  if (!res.ok) throw new Error(`upstream ${res.status} for ${url.replace(/key=[^&]+/, 'key=***')}`);
  const text = (await res.text()).trim();
  const put = cache.put(key, new Response(text, { headers: { 'cache-control': `public, max-age=${o.ttl}` } }));
  if (o.ctx) o.ctx.waitUntil(put);
  else await put;
  return text;
}

/**
 * USD spot price with cents from public exchange tickers (Coinbase, then Kraken), cached 60s.
 * Throws when neither answers so callers can fall back to their chain source's own price.
 */
export async function spotUsd(ticker: 'LTC' | 'DOGE', ctx?: Ctx): Promise<number> {
  try {
    const j = JSON.parse(await cachedFetch(`https://api.coinbase.com/v2/prices/${ticker}-USD/spot`, { ttl: 60, ctx, timeout: 4000 })) as { data?: { amount?: string } };
    const v = Number(j.data?.amount);
    if (v > 0) return v;
  } catch {}
  const pair = ticker === 'DOGE' ? 'XDGUSD' : 'LTCUSD';
  const j = JSON.parse(await cachedFetch(`https://api.kraken.com/0/public/Ticker?pair=${pair}`, { ttl: 60, ctx, timeout: 4000 })) as { result?: Record<string, { c?: string[] }> };
  const v = Number(Object.values(j.result ?? {})[0]?.c?.[0]);
  if (v > 0) return v;
  throw new Error(`no spot price for ${ticker}`);
}

// ---------- Litecoin: litecoinspace.org (Esplora) ----------

const ej = <T>(path: string, ttl: number, ctx?: Ctx) => cachedFetch(BASE + path, { ttl, ctx }).then((t) => JSON.parse(t) as T);
const et = (path: string, ttl: number, ctx?: Ctx) => cachedFetch(BASE + path, { ttl, ctx, text: true });

export const esplora: ChainApi = {
  blockPageSize: 25,
  tipHeight: (ctx) => et('/blocks/tip/height', 15, ctx).then(Number),
  address: (a, ctx) => ej<AddressStats>(`/address/${a}`, 20, ctx),
  addressTxs: async (a, cursor, ctx) => {
    const txs = cursor ? await ej<Tx[]>(`/address/${a}/txs/chain/${cursor}`, 300, ctx) : await ej<Tx[]>(`/address/${a}/txs`, 20, ctx);
    const conf = txs.filter((t) => t.status.confirmed);
    // Esplora pages are 25 confirmed txs (+ up to 50 mempool on the first page).
    return { txs, next: conf.length >= 25 ? conf[conf.length - 1].txid : null };
  },
  tx: (id, ctx) => ej<Tx>(`/tx/${id}`, 30, ctx),
  block: async (id, ctx) => ej<Block>(`/v1/block/${/^\d+$/.test(id) ? await esplora.blockHash(Number(id), ctx) : id}`, 600, ctx),
  blockHash: (height, ctx) => et(`/block-height/${height}`, 600, ctx),
  blockTxs: (hash, start, ctx) => ej<Tx[]>(`/block/${hash}/txs/${start}`, 3600, ctx),
  blocks: (from, ctx) => ej<Block[]>(from === undefined ? '/v1/blocks' : `/v1/blocks/${from}`, from === undefined ? 15 : 600, ctx),
  mempool: (ctx) => ej('/mempool', 15, ctx),
  mempoolRecent: (ctx) => ej<MempoolTx[]>('/mempool/recent', 10, ctx),
  // litecoinspace rounds its price to whole dollars: take a spot price with cents first.
  prices: (ctx) => spotUsd('LTC', ctx).then((USD) => ({ time: Math.floor(Date.now() / 1000), USD }), () => ej<{ time: number; USD: number }>('/v1/prices', 60, ctx)),
  hashrate: (ctx) => ej('/v1/mining/hashrate/3d', 600, ctx),
  fees: (ctx) => ej<Fees>('/v1/fees/recommended', 30, ctx),
};

// ---------- Dogecoin: SoChain v3 ----------

const SO = 'https://sochain.com/api/v3';
let soKey: string | undefined;
export function setSoChainKey(k: string | undefined) {
  soKey = k;
}
async function sj<T>(path: string, ttl: number, ctx?: Ctx): Promise<T> {
  let text: string;
  try {
    text = await cachedFetch(SO + path, { ttl, ctx, headers: soKey ? { 'API-KEY': soKey } : {} });
  } catch (e) {
    // Free plan allows 2 requests in flight; a 429 with Retry-After: 1 clears after a beat.
    if (!String(e).includes('upstream 429')) throw e;
    await new Promise((r) => setTimeout(r, 1100));
    text = await cachedFetch(SO + path, { ttl, ctx, headers: soKey ? { 'API-KEY': soKey } : {} });
  }
  const j = JSON.parse(text) as { status: string; data: T };
  if (j.status !== 'success') throw new Error(`sochain ${path}: ${text.slice(0, 200)}`);
  return j.data;
}
const koinu = (v: string | number | null | undefined): number => {
  if (v === null || v === undefined) return 0;
  const s = String(v);
  const neg = s.startsWith('-');
  const [w, f = ''] = s.replace('-', '').split('.');
  const n = Number(w) * 1e8 + Number(f.padEnd(8, '0').slice(0, 8));
  return neg ? -n : n;
};
const TYPE: Record<string, string> = {
  pubkeyhash: 'p2pkh',
  scripthash: 'p2sh',
  pubkey: 'p2pk',
  nulldata: 'op_return',
  multisig: 'multisig',
  witness_v0_keyhash: 'v0_p2wpkh',
  witness_v0_scripthash: 'v0_p2wsh',
  witness_v1_taproot: 'v1_p2tr',
  nonstandard: 'nonstandard',
};

interface SoTx {
  hash: string;
  size: number;
  vsize?: number;
  weight?: number;
  version: number;
  locktime: number;
  block_hash: string | null;
  block_height: number | null;
  time: number | null;
  fee: string;
  inputs: { index: number; value: string; address: string | null; previous_output: { hash: string; index: number } | null; sequence: number }[];
  outputs: { index: number; value: string; address: string | null; type: string; script?: { hex: string; asm: string } }[];
}
function mapTx(t: SoTx): Tx {
  return {
    txid: t.hash,
    version: t.version,
    locktime: t.locktime,
    size: t.size,
    weight: t.weight ?? t.size * 4,
    fee: koinu(t.fee),
    vin: t.inputs.map((i) => ({
      txid: i.previous_output?.hash ?? '',
      vout: i.previous_output?.index ?? 0,
      is_coinbase: !i.previous_output,
      sequence: i.sequence,
      prevout: i.previous_output ? { scriptpubkey_type: '', scriptpubkey_address: i.address ?? undefined, value: koinu(i.value) } : null,
    })),
    vout: t.outputs.map((o) => ({
      scriptpubkey: o.script?.hex ?? '',
      scriptpubkey_asm: o.script?.asm ?? '',
      scriptpubkey_type: TYPE[o.type] ?? o.type,
      scriptpubkey_address: o.type === 'nulldata' ? undefined : o.address ?? undefined,
      value: koinu(o.value),
    })),
    status: t.block_height
      ? { confirmed: true, block_height: t.block_height, block_hash: t.block_hash ?? undefined, block_time: t.time ?? undefined }
      : { confirmed: false },
  };
}
interface SoBlock {
  height: number;
  time: number;
  num_txs: number;
  version: number;
  nonce: number | string;
  size: number;
  weight: number;
  hash: string;
  previous_block_hash: string;
  difficulty: string;
  merkleroot: string;
  reward: string;
  fees: string;
  median_fee_rate?: number;
  value_out: string;
  bits: string;
  median_time: number;
  txs: string[];
}
function mapBlock(b: SoBlock, miner?: string): Block {
  return {
    id: b.hash,
    height: b.height,
    version: b.version,
    timestamp: b.time,
    tx_count: b.num_txs,
    size: b.size,
    weight: b.weight,
    merkle_root: b.merkleroot,
    previousblockhash: b.previous_block_hash,
    mediantime: b.median_time,
    nonce: typeof b.nonce === 'string' ? parseInt(b.nonce, 16) || 0 : b.nonce,
    bits: parseInt(b.bits, 16),
    difficulty: Number(b.difficulty),
    extras: {
      reward: koinu(b.reward) + koinu(b.fees),
      totalFees: koinu(b.fees),
      medianFee: b.median_fee_rate,
      totalOutputAmt: koinu(b.value_out),
      coinbaseAddress: miner,
    },
  };
}
interface SoNet {
  block_count: number;
  best_block_hash: string;
  hashrate: string;
  mempool: { mempool_txs: number; mempool_size: number; blocks: { median_fee_rate: number; min_fee_rate: number; min_fee_rate_possible: number }[] };
}
const soNet = (ctx?: Ctx) => sj<SoNet>(`/network_info/${'DOGE'}`, 30, ctx);
const soBlockRaw = (id: string, ctx?: Ctx) => sj<SoBlock>(`/block/DOGE/${id}`, /^\d+$/.test(id) ? 120 : 3600, ctx);
/** Fetch full txs two at a time (SoChain's in-flight limit on the free plan). */
async function soTxs(hashes: string[], ctx?: Ctx): Promise<Tx[]> {
  const out: Tx[] = new Array(hashes.length);
  let next = 0;
  const worker = async () => {
    while (next < hashes.length) {
      const i = next++;
      out[i] = await sochain.tx(hashes[i], ctx);
    }
  };
  await Promise.all([worker(), worker()]);
  return out;
}

export const sochain: ChainApi = {
  blockPageSize: 10,
  tipHeight: (ctx) => soNet(ctx).then((n) => n.block_count),
  address: async (a, ctx) => {
    const s = await sj<{ txs_total: number; confirmed_balance: string; unconfirmed_balance: string; confirmed_received: string; txs_received: number; txs_sent: number }>(
      `/address_summary/DOGE/${a}`,
      30,
      ctx,
    );
    const rec = koinu(s.confirmed_received);
    const bal = koinu(s.confirmed_balance);
    const unc = koinu(s.unconfirmed_balance);
    return {
      address: a,
      chain_stats: { funded_txo_count: s.txs_received, funded_txo_sum: rec, spent_txo_count: s.txs_sent, spent_txo_sum: rec - bal, tx_count: s.txs_total },
      mempool_stats: { funded_txo_count: 0, funded_txo_sum: Math.max(0, unc), spent_txo_count: 0, spent_txo_sum: Math.max(0, -unc), tx_count: unc ? 1 : 0 },
    };
  },
  addressTxs: async (a, cursor, ctx) => {
    const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 1;
    const d = await sj<{ transactions: { hash: string; block: number | null }[] }>(`/transactions/DOGE/${a}/${page}`, page === 1 ? 30 : 600, ctx);
    const txs = await soTxs(d.transactions.map((t) => t.hash), ctx);
    return { txs, next: d.transactions.length >= 10 ? String(page + 1) : null };
  },
  tx: async (id, ctx) => {
    return mapTx(await sj<SoTx>(`/transaction/DOGE/${id}`, 30, ctx));
  },
  block: async (id, ctx) => mapBlock(await soBlockRaw(id, ctx)),
  blockHash: async (height, ctx) => (await soBlockRaw(String(height), ctx)).hash,
  blockTxs: async (hash, start, ctx) => {
    const b = await soBlockRaw(hash, ctx);
    return soTxs(b.txs.slice(start, start + 10), ctx);
  },
  blocks: async (from, ctx) => {
    const tip = await soNet(ctx).then((n) => n.block_count);
    const top = from === undefined ? tip : Math.min(from, tip);
    if (from === undefined) {
      // One call for the newest 10 (with miner), no hashes needed: the table links by height.
      const d = await sj<{ blocks: { height: number; time: number; num_txs: number; size: number; weight: number; difficulty: string; miner: string; reward_and_fees: string }[] }>(
        '/latest_blocks_summary/DOGE',
        20,
        ctx,
      );
      return d.blocks.map((b) => ({
        id: '',
        height: b.height,
        version: 0,
        timestamp: b.time,
        tx_count: b.num_txs,
        size: b.size,
        weight: b.weight,
        merkle_root: '',
        previousblockhash: '',
        mediantime: b.time,
        nonce: 0,
        bits: 0,
        difficulty: Number(b.difficulty),
        extras: { reward: koinu(b.reward_and_fees), coinbaseAddress: b.miner },
      }));
    }
    const hs = Array.from({ length: 10 }, (_, i) => top - i).filter((h) => h >= 0);
    const out: Block[] = [];
    for (let i = 0; i < hs.length; i += 2) out.push(...(await Promise.all(hs.slice(i, i + 2).map((h) => sochain.block(String(h), ctx)))));
    return out;
  },
  mempool: async (ctx) => {
    const n = await soNet(ctx);
    return { count: n.mempool.mempool_txs, vsize: n.mempool.mempool_size, total_fee: 0 };
  },
  mempoolRecent: async () => [],
  prices: async (ctx) => {
    const p = await sj<{ value: string; as_of: number }>('/price/DOGE', 120, ctx);
    return { time: p.as_of, USD: Number(p.value) };
  },
  hashrate: async (ctx) => {
    const [n, b] = await Promise.all([soNet(ctx), sochain.blocks(undefined, ctx)]);
    return { currentHashrate: Number(n.hashrate), currentDifficulty: b[0]?.difficulty ?? 0 };
  },
  fees: async (ctx) => {
    const n = await soNet(ctx);
    const b = n.mempool.blocks;
    const med = (i: number) => b[i]?.median_fee_rate || b[i]?.min_fee_rate_possible || 0;
    return { fastestFee: med(0), halfHourFee: med(0), hourFee: med(1) || med(0), economyFee: b[0]?.min_fee_rate_possible ?? med(0) };
  },
};

// ---------- Dogecoin fallback: Blockchair ----------

const BC = 'https://api.blockchair.com/dogecoin';
let bcKey: string | undefined;
export function setBlockchairKey(k: string | undefined) {
  bcKey = k;
}
async function bj<T>(path: string, ttl: number, ctx?: Ctx): Promise<T> {
  const sep = path.includes('?') ? '&' : '?';
  const text = await cachedFetch(BC + path + (bcKey ? `${sep}key=${bcKey}` : ''), { ttl, ctx });
  const j = JSON.parse(text) as { data: T };
  if (!j.data) throw new NotFound(path);
  return j.data;
}
const bcTime = (s: string) => Math.floor(Date.parse(s.replace(' ', 'T') + 'Z') / 1000);
interface BcIo { index: number; transaction_hash: string; value: number; recipient: string; type: string; script_hex: string; spending_sequence?: number }
interface BcTx {
  transaction: { block_id: number; hash: string; time: string; size: number; weight?: number; version: number; lock_time: number; is_coinbase: boolean; fee: number };
  inputs: BcIo[];
  outputs: BcIo[];
}
function mapBcTx(t: BcTx, blockHash?: string): Tx {
  const x = t.transaction;
  const conf = x.block_id > 0;
  return {
    txid: x.hash,
    version: x.version,
    locktime: x.lock_time,
    size: x.size,
    weight: x.weight ?? x.size * 4,
    fee: x.fee,
    vin: x.is_coinbase
      ? [{ txid: '', vout: 0, is_coinbase: true, sequence: 0xffffffff, prevout: null }]
      : t.inputs.map((i) => ({
          txid: i.transaction_hash,
          vout: i.index,
          is_coinbase: false,
          sequence: i.spending_sequence ?? 0xffffffff,
          prevout: { scriptpubkey_type: TYPE[i.type] ?? i.type, scriptpubkey_address: i.recipient || undefined, value: i.value },
        })),
    vout: t.outputs.map((o) => ({
      scriptpubkey: o.script_hex,
      scriptpubkey_type: TYPE[o.type] ?? o.type,
      scriptpubkey_address: o.type === 'nulldata' || !o.recipient || o.recipient.startsWith('d-') ? undefined : o.recipient,
      value: o.value,
    })),
    status: conf ? { confirmed: true, block_height: x.block_id, block_hash: blockHash, block_time: bcTime(x.time) } : { confirmed: false },
  };
}
async function bcTxs(hashes: string[], ctx?: Ctx): Promise<Tx[]> {
  if (!hashes.length) return [];
  const d = await bj<Record<string, BcTx>>(`/dashboards/transactions/${hashes.join(',')}`, 60, ctx);
  return hashes.filter((h) => d[h]).map((h) => mapBcTx(d[h]));
}
interface BcBlock {
  id: number;
  hash: string;
  time: string;
  median_time: string;
  size: number;
  version: number;
  merkle_root: string;
  nonce: number;
  bits: number;
  difficulty: number;
  transaction_count: number;
  output_total: number;
  fee_total: number;
  reward: number;
  guessed_miner?: string;
}
function mapBcBlock(b: BcBlock, prev = ''): Block {
  return {
    id: b.hash,
    height: b.id,
    version: b.version,
    timestamp: bcTime(b.time),
    tx_count: b.transaction_count,
    size: b.size,
    weight: b.size * 4,
    merkle_root: b.merkle_root,
    previousblockhash: prev,
    mediantime: bcTime(b.median_time),
    nonce: b.nonce,
    bits: b.bits,
    difficulty: b.difficulty,
    extras: { reward: b.reward, totalFees: b.fee_total, totalOutputAmt: b.output_total },
  };
}
const bcStats = (ctx?: Ctx) =>
  bj<{ best_block_height: number; market_price_usd: number; hashrate_24h: string; difficulty: number; mempool_transactions: number; mempool_size: number; suggested_transaction_fee_per_byte_sat: number }>(
    '/stats',
    60,
    ctx,
  );

export const blockchair: ChainApi = {
  blockPageSize: 10,
  tipHeight: (ctx) => bcStats(ctx).then((s) => s.best_block_height),
  address: async (a, ctx) => {
    const d = await bj<Record<string, { address: { balance: number; received: number; spent: number; output_count: number; unspent_output_count: number; transaction_count: number | null } }>>(`/dashboards/address/${a}?limit=0`, 30, ctx);
    const x = d[a]?.address;
    // Blockchair rejects a malformed address (400, NotFound); a valid one that was never used comes back zeroed.
    if (!x) throw new NotFound(a);
    return {
      address: a,
      // Blockchair leaves transaction_count null on very busy addresses; the route fills it from the rich list.
      chain_stats: { funded_txo_count: x.output_count, funded_txo_sum: x.received, spent_txo_count: x.output_count - x.unspent_output_count, spent_txo_sum: x.spent, tx_count: x.transaction_count ?? 0 },
      mempool_stats: { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 },
    };
  },
  addressTxs: async (a, cursor, ctx) => {
    const page = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 1;
    const d = await bj<Record<string, { transactions: string[] }>>(`/dashboards/address/${a}?limit=10&offset=${(page - 1) * 10}`, page === 1 ? 30 : 600, ctx);
    const hashes = d[a]?.transactions ?? [];
    return { txs: await bcTxs(hashes, ctx), next: hashes.length >= 10 ? String(page + 1) : null };
  },
  tx: async (id, ctx) => {
    const d = await bj<Record<string, BcTx>>(`/dashboards/transaction/${id}`, 30, ctx);
    if (!d[id]) throw new NotFound(id);
    return mapBcTx(d[id]);
  },
  block: async (id, ctx) => {
    const d = await bj<Record<string, { block: BcBlock } | null>>(`/dashboards/block/${id}?limit=0`, /^\d+$/.test(id) ? 120 : 3600, ctx);
    const b = Object.values(d)[0]?.block;
    if (!b) throw new NotFound(id);
    return mapBcBlock(b);
  },
  blockHash: async (height, ctx) => (await blockchair.block(String(height), ctx)).id,
  blockTxs: async (hash, start, ctx) => {
    const d = await bj<Record<string, { transactions: string[] } | null>>(`/dashboards/block/${hash}?limit=10&offset=${start}`, 3600, ctx);
    return bcTxs(Object.values(d)[0]?.transactions ?? [], ctx);
  },
  blocks: async (from, ctx) => {
    const q = from === undefined ? '' : `&q=id(..${from})`;
    const rows = await bj<BcBlock[]>(`/blocks?limit=10${q}`, from === undefined ? 20 : 600, ctx);
    return rows.map((b) => mapBcBlock(b));
  },
  mempool: async (ctx) => {
    const s = await bcStats(ctx);
    return { count: s.mempool_transactions, vsize: s.mempool_size, total_fee: 0 };
  },
  mempoolRecent: async () => [],
  prices: async (ctx) => ({ time: Math.floor(Date.now() / 1000), USD: (await bcStats(ctx)).market_price_usd }),
  hashrate: async (ctx) => {
    const s = await bcStats(ctx);
    return { currentHashrate: Number(s.hashrate_24h), currentDifficulty: s.difficulty };
  },
  fees: async (ctx) => {
    const f = Math.round((await bcStats(ctx)).suggested_transaction_fee_per_byte_sat / 1);
    return { fastestFee: f, halfHourFee: f, hourFee: f, economyFee: f };
  },
};

// ---------- Dogecoin: Nintondo Esplora (primary) ----------

const NIN = 'https://doge-mainnet-api.nintondo.io';
const nj = <T>(path: string, ttl: number, ctx?: Ctx) => cachedFetch(NIN + path, { ttl, ctx, timeout: 6000 }).then((t) => JSON.parse(t) as T);
const nt = (path: string, ttl: number, ctx?: Ctx) => cachedFetch(NIN + path, { ttl, ctx, text: true, timeout: 6000 });

/** Dogecoin block subsidy in koinu, or null for the random-reward era (blocks 1 to 144,999). */
export function dogeSubsidy(height: number): number | null {
  if (height >= 600_000) return 10_000 * 1e8;
  if (height < 145_000) return null;
  // Fixed from 145,000: 250,000 DOGE, halving every 100,000 blocks from 200,000 until 600,000.
  return Math.floor(250_000 / 2 ** Math.max(0, Math.floor((height - 100_000) / 100_000))) * 1e8;
}

interface NinBlock {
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
  total_value?: number;
  total_fees?: number;
  fee_percentile?: number[];
}
function mapNinBlock(b: NinBlock): Block {
  const sub = dogeSubsidy(b.height);
  return {
    id: b.id,
    height: b.height,
    version: b.version,
    timestamp: b.timestamp,
    tx_count: b.tx_count,
    size: b.size,
    weight: b.weight,
    merkle_root: b.merkle_root,
    previousblockhash: b.previousblockhash,
    mediantime: b.mediantime,
    nonce: b.nonce,
    bits: b.bits,
    difficulty: b.difficulty,
    extras: {
      reward: sub === null ? undefined : sub + (b.total_fees ?? 0),
      totalFees: b.total_fees,
      // Percentiles cover the block's fee-paying txs; a coinbase-only block has none.
      medianFee: b.tx_count > 1 && b.fee_percentile ? Math.round(b.fee_percentile[3]) : undefined,
      totalOutputAmt: b.total_value,
      feePercentiles: b.tx_count > 1 ? b.fee_percentile : undefined,
    },
  };
}

/** Recent Dogecoin blocks (newest first, about 20) from Nintondo, for fee estimates and charts. */
export async function dogeRecentBlocks(ctx?: Ctx): Promise<Block[]> {
  const first = await nj<NinBlock[]>('/blocks', 30, ctx);
  const tip = first[0]?.height ?? 0;
  const second = tip > 10 ? await nj<NinBlock[]>(`/blocks/${tip - first.length}`, 600, ctx).catch(() => [] as NinBlock[]) : [];
  return [...first, ...second].map(mapNinBlock);
}

/**
 * Fee tiers from what recent blocks actually paid. Two populations share Dogecoin blocks: bulk
 * senders at about 1,000 koinu/vB (0.01 DOGE per kB) and ordinary wallets at tens of thousands, and
 * blocks are rarely full, so both confirm. Low, Economy and High are percentiles of every recent
 * fee-paying tx (each block's percentile points weighted by its tx count); Standard is the median
 * of each block's own median, what the middle tx of a typical block paid, so a few bulk blocks with
 * a thousand txs each do not set the "normal" rate.
 */
export function feesFromBlocks(blocks: Block[]): Fees | null {
  const bs = blocks.filter((b) => b.extras?.feePercentiles && b.extras.feePercentiles.length >= 7 && b.tx_count > 1);
  if (bs.length < 3) return null;
  const pts: [number, number][] = [];
  for (const b of bs) for (const i of [1, 2, 3, 4, 5]) pts.push([b.extras!.feePercentiles![i], (b.tx_count - 1) / 5]);
  pts.sort((x, y) => x[0] - y[0]);
  const total = pts.reduce((s, p) => s + p[1], 0);
  const q = (f: number) => {
    let acc = 0;
    for (const [v, w] of pts) if ((acc += w) >= f * total) return v;
    return pts[pts.length - 1][0];
  };
  const meds = bs.map((b) => b.extras!.feePercentiles![3]).sort((x, y) => x - y);
  const vals = [q(0.1), q(0.5), meds[Math.floor(meds.length / 2)], q(0.9)].map((v) => Math.max(1, Math.round(v))).sort((x, y) => x - y);
  return { economyFee: vals[0], hourFee: vals[1], halfHourFee: vals[2], fastestFee: vals[3] };
}

export const nintondo: ChainApi = {
  blockPageSize: 25,
  tipHeight: (ctx) => nt('/blocks/tip/height', 15, ctx).then(Number),
  address: (a, ctx) => nj<AddressStats>(`/address/${a}`, 20, ctx),
  addressTxs: async (a, cursor, ctx) => {
    // Older links page by number (SoChain, Blockchair): let the fallback answer those.
    if (cursor && !/^[0-9a-f]{64}$/.test(cursor)) throw new Error('numeric cursor');
    const txs = cursor ? await nj<Tx[]>(`/address/${a}/txs/chain/${cursor}`, 300, ctx) : await nj<Tx[]>(`/address/${a}/txs`, 20, ctx);
    const conf = txs.filter((t) => t.status.confirmed);
    return { txs, next: conf.length >= 25 ? conf[conf.length - 1].txid : null };
  },
  tx: (id, ctx) => nj<Tx>(`/tx/${id}`, 30, ctx),
  block: async (id, ctx) => mapNinBlock(await nj<NinBlock>(`/block/${/^\d+$/.test(id) ? await nintondo.blockHash(Number(id), ctx) : id}`, 600, ctx)),
  blockHash: (height, ctx) => nt(`/block-height/${height}`, 600, ctx),
  blockTxs: (hash, start, ctx) => nj<Tx[]>(`/block/${hash}/txs/${start}`, 3600, ctx),
  blocks: async (from, ctx) => (await nj<NinBlock[]>(from === undefined ? '/blocks' : `/blocks/${from}`, from === undefined ? 15 : 600, ctx)).map(mapNinBlock),
  mempool: (ctx) => nj<{ count: number; vsize: number; total_fee: number }>('/mempool', 15, ctx).then((m) => ({ count: m.count, vsize: m.vsize, total_fee: m.total_fee })),
  mempoolRecent: (ctx) => nj<MempoolTx[]>('/mempool/recent', 10, ctx),
  prices: async (ctx) => ({ time: Math.floor(Date.now() / 1000), USD: await spotUsd('DOGE', ctx) }),
  hashrate: async () => {
    throw new Error('nintondo has no hashrate');
  },
  fees: async (ctx) => {
    const f = feesFromBlocks(await dogeRecentBlocks(ctx));
    if (!f) throw new Error('not enough recent fee data');
    return f;
  },
};

/** Broadcast a raw transaction. Litecoin: litecoinspace.org. Dogecoin: Nintondo. Returns the txid or the node's error text. */
export async function broadcastTx(coin: 'ltc' | 'doge', hex: string): Promise<{ ok: true; txid: string } | { ok: false; error: string }> {
  const url = coin === 'ltc' ? 'https://litecoinspace.org/api/tx' : `${NIN}/tx`;
  const r = await fetch(url, { method: 'POST', body: hex, headers: { 'content-type': 'text/plain', 'user-agent': 'scryptscan/1.0' }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!r) return { ok: false, error: 'The network relay did not answer.' };
  const text = (await r.text()).trim();
  if (r.ok && /^[0-9a-f]{64}$/.test(text)) return { ok: true, txid: text };
  return { ok: false, error: text.slice(0, 300) || `HTTP ${r.status}` };
}

/** Try `a`, fall back to `b` on upstream errors (not on NotFound). */
function withFallback(a: ChainApi, b: ChainApi): ChainApi {
  const out = { blockPageSize: a.blockPageSize } as ChainApi;
  for (const k of Object.keys(a) as (keyof ChainApi)[]) {
    if (k === 'blockPageSize') continue;
    (out as any)[k] = async (...args: unknown[]) => {
      try {
        return await (a as any)[k](...args);
      } catch (e) {
        if (e instanceof NotFound) throw e;
        console.warn(`chain ${String(k)} primary failed, using fallback:`, String(e).slice(0, 160));
        return (b as any)[k](...args);
      }
    };
  }
  return out;
}
const dogeSoFirst = withFallback(sochain, blockchair);
const dogeBcFirst = withFallback(blockchair, sochain);
/**
 * Dogecoin default: Nintondo's Esplora first (one fast call per page, full prevouts), then SoChain or
 * Blockchair. Hashrate stays on SoChain / Blockchair (24h averages); prices try exchange tickers first.
 */
function dogeNinFirst(base: ChainApi): ChainApi {
  const n = withFallback(nintondo, base);
  return { ...n, blockPageSize: nintondo.blockPageSize, hashrate: base.hashrate, prices: (ctx) => nintondo.prices(ctx).catch(() => base.prices(ctx)) };
}
const dogeNinSo = dogeNinFirst(dogeSoFirst);
const dogeNinBc = dogeNinFirst(dogeBcFirst);

// ---------- our own nodes (Blockbook) ----------

let own: Record<string, ChainApi> = {};
let ownKey = '';
/** Configure our Blockbook instances: { ltc: url, doge: url }. Unset coins keep third-party sources. */
export function setBlockbooks(urls: Record<string, string | undefined>, headers: Record<string, string>) {
  const key = JSON.stringify([urls, Object.keys(headers)]);
  if (key === ownKey) return;
  ownKey = key;
  own = {};
  for (const [id, url] of Object.entries(urls)) {
    if (!url) continue;
    const bb = blockbookApi({ base: url, headers, blockSeconds: id === 'doge' ? 60 : 150, pageSize: id === 'ltc' ? 25 : 10 });
    if (id === 'ltc') {
      // Addresses, txs and tips from our node; blocks, mempool, fees, prices and hashrate stay on
      // litecoinspace (pool tags, fee stats and projected blocks have no Blockbook equivalent yet).
      const pri = withFallback(bb, esplora);
      own.ltc = { ...esplora, blockPageSize: esplora.blockPageSize, tipHeight: pri.tipHeight, address: pri.address, addressTxs: pri.addressTxs, tx: pri.tx };
    } else if (id === 'doge') {
      own.doge = withFallback(bb, soKey ? dogeSoFirst : dogeBcFirst);
    } else {
      own[id] = bb;
    }
  }
}

/** Active chain API for the current coin: our node first when configured, then third parties. */
export const chain: ChainApi = new Proxy({} as ChainApi, {
  // With a SoChain key, SoChain first (its quota is then ours alone); otherwise Blockchair first.
  get: (_t, k) => ((own[C.id] ?? (C.id === 'doge' ? (soKey ? dogeNinSo : dogeNinBc) : esplora)) as any)[k],
});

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
  // Peg-in outputs are witness v9 (0x59 0x20 <kernel id>); the HogEx pays the HogAddr, witness v8 (0x58 0x20 <hash>).
  if (tx.vout.some((o) => o.scriptpubkey?.length === 68 && o.scriptpubkey.startsWith('5820'))) return 'MWEB HogEx';
  if (tx.vout.some((o) => o.scriptpubkey?.length === 68 && o.scriptpubkey.startsWith('5920'))) return 'MWEB peg-in';
  if (tx.vin.some((i) => i.is_pegin)) return 'MWEB';
  return null;
}
