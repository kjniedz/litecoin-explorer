// Our own nodes: Trezor Blockbook (API v2) behind a Cloudflare Tunnel, mapped into the same
// Esplora shapes as every other adapter. Field names follow Blockbook's openapi.yaml.
// Enabled per coin by the BLOCKBOOK_<COIN> var (base URL); requests carry the Cloudflare Access
// service token (CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET) so only this Worker gets through.
import { cachedFetch, type AddressStats, type Block, type ChainApi, type Ctx, type Tx } from './chain';

interface BbVin { txid?: string; vout?: number; sequence?: number; n: number; addresses?: string[] | null; isAddress: boolean; value?: string; hex?: string; coinbase?: string }
interface BbVout { value?: string; n: number; hex?: string; addresses?: string[] | null; isAddress: boolean; type?: string }
export interface BbTx {
  txid: string;
  version?: number;
  lockTime?: number;
  vin: BbVin[];
  vout: BbVout[];
  blockHash?: string;
  blockHeight: number; // -1 unconfirmed
  confirmations: number;
  blockTime: number;
  size?: number;
  vsize?: number;
  value?: string;
  valueIn?: string;
  fees?: string;
}
interface BbBlock {
  page?: number;
  totalPages?: number;
  hash: string;
  previousBlockHash?: string;
  height: number;
  size?: number;
  time?: number;
  version?: string | number;
  merkleRoot?: string;
  nonce?: string;
  bits?: string;
  difficulty?: string;
  txCount: number;
  txs?: BbTx[];
}
interface BbAddress { address: string; balance?: string; totalReceived?: string; totalSent?: string; unconfirmedBalance?: string; unconfirmedTxs: number; txs: number; page?: number; totalPages?: number; transactions?: BbTx[] }
interface BbStatus {
  blockbook: { bestHeight: number; inSync?: boolean; mempoolSize?: number; decimals?: number };
  backend: { blocks: number; difficulty?: string };
}

const n = (s: string | undefined) => (s ? Number(s) : 0);

/** Script type names as Esplora reports them, from the output script hex. */
export function scriptType(hex: string | undefined): string {
  if (!hex) return 'unknown';
  if (/^76a914[0-9a-f]{40}88ac$/.test(hex)) return 'p2pkh';
  if (/^a914[0-9a-f]{40}87$/.test(hex)) return 'p2sh';
  if (/^0014[0-9a-f]{40}$/.test(hex)) return 'v0_p2wpkh';
  if (/^0020[0-9a-f]{64}$/.test(hex)) return 'v0_p2wsh';
  if (/^5120[0-9a-f]{64}$/.test(hex)) return 'v1_p2tr';
  if (hex.startsWith('6a')) return 'op_return';
  if (/^(21[0-9a-f]{66}|41[0-9a-f]{130})ac$/.test(hex)) return 'p2pk';
  if (/^5[89]20[0-9a-f]{64}$/.test(hex)) return 'mweb'; // Litecoin HogAddr (v8) / peg-in (v9)
  if (/^5[1-9a-f].*ae$/.test(hex)) return 'multisig';
  return 'unknown';
}

export function mapBbTx(t: BbTx): Tx {
  const conf = t.blockHeight > 0;
  const vsize = t.vsize ?? t.size ?? 0;
  return {
    txid: t.txid,
    version: t.version ?? 1,
    locktime: t.lockTime ?? 0,
    vin: t.vin.map((i) => ({
      txid: i.txid ?? '0'.repeat(64),
      vout: i.vout ?? 0,
      is_coinbase: !!i.coinbase || (!i.txid && !i.isAddress && n(i.value) === 0),
      sequence: i.sequence ?? 0xffffffff,
      prevout: i.coinbase || !i.txid ? null : { scriptpubkey_type: '', scriptpubkey_address: i.isAddress ? i.addresses?.[0] : undefined, value: n(i.value) },
    })),
    vout: t.vout.map((o) => ({
      scriptpubkey: o.hex ?? '',
      scriptpubkey_type: scriptType(o.hex),
      scriptpubkey_address: o.isAddress ? (o.addresses?.[0] ?? undefined) : undefined,
      value: n(o.value),
    })),
    size: t.size ?? vsize,
    weight: vsize * 4,
    fee: n(t.fees),
    status: conf ? { confirmed: true, block_height: t.blockHeight, block_hash: t.blockHash, block_time: t.blockTime } : { confirmed: false },
  };
}

function mapBbBlock(b: BbBlock): Block {
  return {
    id: b.hash,
    height: b.height,
    version: typeof b.version === 'string' ? Number(b.version) : (b.version ?? 0),
    timestamp: b.time ?? 0,
    tx_count: b.txCount,
    size: b.size ?? 0,
    weight: (b.size ?? 0) * 4, // Blockbook has no block weight; exact for non-segwit blocks only
    merkle_root: b.merkleRoot ?? '',
    previousblockhash: b.previousBlockHash ?? '',
    mediantime: b.time ?? 0,
    nonce: Number(b.nonce ?? 0),
    bits: parseInt(b.bits ?? '0', 16),
    difficulty: Number(b.difficulty ?? 0),
  };
}

export interface BlockbookOpts {
  base: string; // https://ltc-bb.example.com
  headers: Record<string, string>;
  blockSeconds: number;
  pageSize?: number;
}

export function blockbookApi(o: BlockbookOpts): ChainApi {
  const base = o.base.replace(/\/$/, '');
  const ps = o.pageSize ?? 25;
  const j = <T>(path: string, ttl: number, ctx?: Ctx) => cachedFetch(base + path, { ttl, ctx, headers: o.headers, timeout: 8000 }).then((t) => JSON.parse(t) as T);
  const status = (ctx?: Ctx) => j<BbStatus>('/api/', 10, ctx);
  const block = (id: string, page: number, ctx?: Ctx) => j<BbBlock>(`/api/v2/block/${id}?page=${page}&pageSize=${ps}`, /^\d+$/.test(id) ? 60 : 600, ctx);
  const api: ChainApi = {
    blockPageSize: ps,
    tipHeight: async (ctx) => (await status(ctx)).blockbook.bestHeight,
    address: async (a, ctx) => {
      const d = await j<BbAddress>(`/api/v2/address/${a}?details=basic`, 20, ctx);
      const unconf = n(d.unconfirmedBalance);
      const s: AddressStats = {
        address: d.address,
        chain_stats: { funded_txo_count: 0, funded_txo_sum: n(d.totalReceived), spent_txo_count: 0, spent_txo_sum: n(d.totalSent), tx_count: d.txs },
        mempool_stats: { funded_txo_count: 0, funded_txo_sum: Math.max(0, unconf), spent_txo_count: 0, spent_txo_sum: Math.max(0, -unconf), tx_count: d.unconfirmedTxs },
      };
      return s;
    },
    addressTxs: async (a, cursor, ctx) => {
      const page = Math.max(1, Number(cursor) || 1);
      const d = await j<BbAddress>(`/api/v2/address/${a}?details=txs&page=${page}&pageSize=${ps}`, page === 1 ? 20 : 300, ctx);
      return { txs: (d.transactions ?? []).map(mapBbTx), next: d.totalPages && page < d.totalPages ? String(page + 1) : null };
    },
    tx: async (id, ctx) => mapBbTx(await j<BbTx>(`/api/v2/tx/${id}`, 30, ctx)),
    block: async (id, ctx) => mapBbBlock(await block(id, 1, ctx)),
    blockHash: async (height, ctx) => (await j<{ blockHash: string }>(`/api/v2/block-index/${height}`, 600, ctx)).blockHash,
    blockTxs: async (hash, start, ctx) => ((await block(hash, Math.floor(start / ps) + 1, ctx)).txs ?? []).map(mapBbTx),
    blocks: async (from, ctx) => {
      const top = from ?? (await status(ctx)).blockbook.bestHeight;
      const hs = Array.from({ length: 10 }, (_, i) => top - i).filter((h) => h >= 0);
      return Promise.all(hs.map(async (h) => mapBbBlock(await j<BbBlock>(`/api/v2/block/${h}?page=1&pageSize=1`, from === undefined ? 30 : 600, ctx))));
    },
    mempool: async (ctx) => ({ count: (await status(ctx)).blockbook.mempoolSize ?? 0, vsize: 0, total_fee: 0 }),
    mempoolRecent: async () => [],
    prices: async (ctx) => {
      const t = await j<{ ts?: number; rates: Record<string, number> }>('/api/v2/tickers/?currency=usd', 60, ctx);
      const usd = t.rates.usd;
      if (!usd || usd < 0) throw new Error('blockbook: no usd rate');
      return { time: t.ts ?? Math.floor(Date.now() / 1000), USD: usd };
    },
    hashrate: async (ctx) => {
      // Standard estimate from difficulty: hashes per block / block interval.
      const d = Number((await status(ctx)).backend.difficulty ?? 0);
      if (!d) throw new Error('blockbook: no difficulty');
      return { currentHashrate: (d * 2 ** 32) / o.blockSeconds, currentDifficulty: d };
    },
    fees: async (ctx) => {
      // estimatefee returns coins per kB; convert to base units per vbyte.
      const rate = async (blocks: number) => {
        const r = await j<{ result: string }>(`/api/v2/estimatefee/${blocks}`, 60, ctx);
        const v = Number(r.result);
        return v > 0 ? Math.max(1, Math.round((v * 1e8) / 1000)) : 1;
      };
      const [fastestFee, halfHourFee, hourFee, economyFee] = await Promise.all([rate(1), rate(3), rate(6), rate(144)]);
      return { fastestFee, halfHourFee, hourFee, economyFee };
    },
  };
  return api;
}
