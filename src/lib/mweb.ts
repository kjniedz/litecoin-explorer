// Litecoin MWEB (MimbleWimble Extension Block) data from litecoinspace.org's MWEB indexer
// (/api/v1/mweb). Amounts inside MWEB are hidden; what is public is the extension block
// itself: supply, kernels, peg-ins (canonical -> MWEB), peg-outs (MWEB -> canonical
// addresses), commitments and fees. Several upstream replicas sit behind the API and some
// lag the tip, so every response carries the height it was indexed to.
import { cachedFetch, NotFound, type Ctx } from './chain';

const BASE = 'https://litecoinspace.org/api/v1/mweb';
const get = <T>(path: string, ttl: number, ctx?: Ctx) => cachedFetch(BASE + path, { ttl, ctx }).then((t) => JSON.parse(t) as T);

export interface MwebSupply {
  currentLitoshi: number;
  previousLitoshi: number;
  deltaLitoshi: number;
  allTimeOutputCount: number;
}

export interface MwebBlockRow {
  block_hash: string;
  block_height: number;
  block_time_unix: number;
  kernel_count: number;
  pegin_count: number;
  pegout_count: number;
  mweb_input_count: number;
  mweb_output_count: number;
  pegin_amount: number;
  pegout_amount: number;
  fees_total: number;
  supply_litoshi: number;
  delta_litoshi: number;
  mweb_section_size: number;
}

export interface MwebBucket {
  t: number;
  mweb_block_count: number;
  kernel_count: number;
  pegin_count: number;
  pegout_count: number;
  mweb_input_count: number;
  mweb_output_count: number;
  pegin_amount: number;
  pegout_amount: number;
  fees_total: number;
  delta_litoshi: number;
  supply_end_litoshi: number;
}

export interface MwebPegout {
  index?: number;
  value: number;
  pkScriptHex: string;
  addressClass?: string;
  addresses?: string[];
}

export interface MwebKernel {
  index: number;
  kernelId: string;
  features: number;
  featureFlags: string[];
  fee?: number;
  pegin?: number;
  pegouts?: MwebPegout[];
  lockHeight?: number;
  supplyChange: number;
  excessHex?: string;
  stealthExcessHex?: string;
  signatureHex?: string;
}

export interface MwebInput {
  index: number;
  inputHash: string;
  outputId: string;
  featureFlags: string[];
  commitmentHex: string;
}

export interface MwebOutput {
  index: number;
  outputId: string;
  leafIndex: number;
  commitmentHex: string;
  senderPubKeyHex: string;
  receiverPubKeyHex: string;
  message?: { featureFlags: string[]; viewTag?: number; keyExchangePubKeyHex?: string };
  rangeProofHashHex?: string;
  hasRangeProof?: boolean;
  signatureHex?: string;
}

export interface MwebPegin {
  sourceTxIndex: number;
  sourceTxHash: string;
  sourceVoutIndex: number;
  value: number;
  kernelId: string;
}

export interface MwebHogexPegout {
  hogexVoutIndex: number;
  value: number;
  pkScriptHex: string;
  addressClass?: string;
  addresses?: string[];
}

export interface MwebBlockDetail {
  blockHash: string;
  canonicalHeight: number;
  time: number;
  mwebPresent: boolean;
  mwebSectionSize: number;
  canonicalPegins?: MwebPegin[];
  hogEx?: {
    txHash: string;
    txIndex: number;
    hogAddr?: { value: number };
    pegoutOutputs?: MwebHogexPegout[];
    fee: number;
  };
  mweb?: {
    headerHash: string;
    header: { height: number; outputRoot: string; kernelRoot: string; leafsetRoot: string; kernelOffset: string; stealthOffset: string; outputMMRSize: number; kernelMMRSize: number };
    inputCount: number;
    outputCount: number;
    kernelCount: number;
    totalPeginAmount: number;
    totalPegoutAmount: number;
    pegoutCount: number;
    totalFees: number;
    supplyChange: number;
    supply: MwebSupply;
    weight: number;
    weightCap: number;
    kernels: MwebKernel[];
    inputs: MwebInput[];
    outputs: MwebOutput[];
  };
}

export interface MwebKernelDetail {
  kernelId: string;
  tier1?: { kernel: MwebKernel; blockHash: string; blockHeight: number; blockTime: number };
  tier2?: { outputSpends?: { outputId: string }[] };
  tier3?: { mempoolTxId?: string; status?: string; outputIds?: string[]; spentOutputIds?: string[]; observedAt?: string };
}

export interface MwebOutputDetail {
  output: MwebOutput;
  blockHash?: string;
  blockHeight?: number;
  blockTime?: number;
  spentAtHeight?: number | null;
  [k: string]: unknown;
}

export interface MwebSpend {
  outputId: string;
  input: MwebInput & { inputPubKeyHex?: string; outputPubKeyHex?: string };
  blockHash: string;
  blockHeight: number;
}

export interface MwebMempoolTx {
  MempoolTxID: string;
  Fee: number;
  ObservedAt: string;
  Status: string;
  ConfirmedAt: string | null;
}

const HEX64 = /^[0-9a-f]{64}$/;

export const mweb = {
  supply: (ctx?: Ctx) => get<MwebSupply>('/supply/current', 30, ctx),
  count: (ctx?: Ctx) => get<{ count: number; as_of_height: number }>('/blocks/count', 60, ctx),
  /** MWEB blocks newest first, below `before` (exclusive) when given. Max 100 per page. */
  blocks: (before?: number, limit = 25, ctx?: Ctx, ttl?: number) =>
    get<{ items: MwebBlockRow[]; next_cursor: number | null; has_more: boolean; as_of_height: number }>(
      `/blocks?limit=${Math.min(100, limit)}${before ? `&before_height=${before}` : ''}`,
      ttl ?? (before ? 600 : 30),
      ctx,
    ),
  block: async (hash: string, ctx?: Ctx) => {
    if (!HEX64.test(hash)) throw new NotFound('bad hash');
    return (await get<{ block: MwebBlockDetail }>(`/blocks/${hash}`, 600, ctx)).block;
  },
  kernel: (id: string, ctx?: Ctx) => (HEX64.test(id) ? get<MwebKernelDetail>(`/kernels/${id}`, 300, ctx) : Promise.reject(new NotFound('bad id'))),
  output: (id: string, ctx?: Ctx) => (HEX64.test(id) ? get<MwebOutputDetail>(`/outputs/${id}`, 120, ctx) : Promise.reject(new NotFound('bad id'))),
  spendOf: (outputId: string, ctx?: Ctx) => get<MwebSpend>(`/inputs/by-output/${outputId}`, 600, ctx),
  /** Activity buckets. range: 1d (hourly) | 1w | 1m | 3m | 6m | 1y (daily) | 3y | all (weekly). */
  series: (range: string, ctx?: Ctx) =>
    get<{ range: string; bucket_seconds: number; as_of_height: number; buckets: MwebBucket[] }>(`/stats/series?range=${range}`, 600, ctx),
  /** The open (partial) bucket for a range. */
  seriesNow: (range: string, ctx?: Ctx) => get<MwebBucket & { partial: boolean; as_of_height: number }>(`/stats/series/now?range=${range}`, 60, ctx),
  mempool: (ctx?: Ctx) => get<{ items: MwebMempoolTx[] }>('/mempool?limit=60', 15, ctx),
};

/** Peg-in outputs pay to witness v9 with the 32-byte kernel id as program: 0x59 0x20 <kernel id>. */
export function peginKernel(scriptpubkey: string | undefined): string | null {
  return scriptpubkey && scriptpubkey.length === 68 && scriptpubkey.startsWith('5920') ? scriptpubkey.slice(4) : null;
}
/** The HogAddr (output 0 of every HogEx) is witness v8 holding the MWEB header hash: 0x58 0x20 <hash>. */
export function isHogAddr(scriptpubkey: string | undefined): boolean {
  return !!scriptpubkey && scriptpubkey.length === 68 && scriptpubkey.startsWith('5820');
}

/** Sum a set of buckets into one 24h-style summary. */
export function sumBuckets(bs: MwebBucket[]) {
  const z = { kernel_count: 0, pegin_count: 0, pegout_count: 0, mweb_input_count: 0, mweb_output_count: 0, pegin_amount: 0, pegout_amount: 0, fees_total: 0, delta_litoshi: 0, mweb_block_count: 0 };
  for (const b of bs) for (const k of Object.keys(z) as (keyof typeof z)[]) z[k] += b[k] ?? 0;
  return z;
}
