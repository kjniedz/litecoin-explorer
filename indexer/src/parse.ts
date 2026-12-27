/**
 * Pure functions that turn Blockbook blocks into per-address deltas.
 *
 * Address key rules (applied identically to vin and vout, so creating and spending an output
 * always hits the same row):
 *  1. addresses[0] starting with "OP_RETURN" -> "#op_return" (Blockbook renders OP_RETURN data that way).
 *  2. exactly one entry -> that string. This covers normal addresses (isAddress true) and P2PK
 *     outputs, which Blockbook renders as the P2PKH form of the key with isAddress false. P2PK and
 *     P2PKH of the same key are therefore merged into one row (same owner).
 *     On MWEB coins a bech32 witness v8 string (hrp + "1g") maps to "#mweb_hogaddr" and v9
 *     (hrp + "1f") to "#mweb_pegin".
 *  3. two or more entries (bare multisig, Blockbook lists every key) -> "#multisig:" + entries joined
 *     by ",", in Blockbook order. One row per distinct multisig script; value is never split.
 *  4. no entries: classify by script hex when present (6a.. OP_RETURN, 5820<32 bytes> MWEB HogAddr,
 *     5920<32 bytes> MWEB peg-in), else "#nonstandard". Because a later vin spending such an output
 *     carries no addresses and no prevout script, the (txid, n) -> key mapping is stored in
 *     script_outputs and looked up on spend.
 */
import type { BBBlock, BBVin, BBVout } from './blockbook.ts';

export const OP_RETURN = '#op_return';
export const NONSTANDARD = '#nonstandard';
export const MWEB_HOGADDR = '#mweb_hogaddr';
export const MWEB_PEGIN = '#mweb_pegin';
export const MULTISIG_PREFIX = '#multisig:';

/** 0 = address, 1 = multisig script, 2 = aggregate pseudo address (not ranked). */
export function keyKind(key: string): number {
  if (!key.startsWith('#')) return 0;
  if (key.startsWith(MULTISIG_PREFIX)) return 1;
  return 2;
}

export interface ParseOptions {
  mweb: boolean;
  mwebHrps: string[];
}

function mwebFromAddress(a: string, opts: ParseOptions): string | null {
  if (!opts.mweb) return null;
  const s = a.toLowerCase();
  for (const hrp of opts.mwebHrps) {
    if (s.startsWith(hrp + '1g')) return MWEB_HOGADDR;
    if (s.startsWith(hrp + '1f')) return MWEB_PEGIN;
  }
  return null;
}

export function keyFromAddresses(addrs: string[] | null | undefined, opts: ParseOptions): string | null {
  if (!addrs || addrs.length === 0) return null;
  if (addrs[0].startsWith('OP_RETURN')) return OP_RETURN;
  if (addrs.length === 1) return mwebFromAddress(addrs[0], opts) ?? addrs[0];
  return MULTISIG_PREFIX + addrs.join(',');
}

export function keyFromScriptHex(hex: string | undefined, opts: ParseOptions): string | null {
  if (!hex) return null;
  const h = hex.toLowerCase();
  if (h.startsWith('6a')) return OP_RETURN;
  if (opts.mweb && h.length === 68 && h.startsWith('5820')) return MWEB_HOGADDR;
  if (opts.mweb && h.length === 68 && h.startsWith('5920')) return MWEB_PEGIN;
  return null;
}

export function voutKey(o: BBVout, opts: ParseOptions): { key: string; scriptKeyed: boolean } {
  const k = keyFromAddresses(o.addresses, opts);
  if (k) return { key: k, scriptKeyed: false };
  return { key: keyFromScriptHex(o.hex, opts) ?? NONSTANDARD, scriptKeyed: true };
}

export function isCoinbaseVin(v: BBVin): boolean {
  return v.coinbase !== undefined || (!v.txid && !v.isAddress && (!v.addresses || v.addresses.length === 0));
}

export const outpoint = (txid: string, n: number) => `${txid}:${n}`;

export interface ScriptOutput {
  txid: string;
  n: number;
  key: string;
  value: bigint;
  height: number;
}

export interface AddrDelta {
  delta: bigint;
  received: bigint;
  sent: bigint;
  txCount: number;
  firstHeight: number;
  lastHeight: number;
  lastOutHeight: number | null;
}

export interface BlockMeta {
  height: number;
  hash: string;
  previousBlockHash: string | null;
  time: number;
  txCount: number;
  /** Net change of the sum of all balances in this block (new coins, incl. burned to OP_RETURN). */
  supplyDelta: bigint;
}

export interface Batch {
  blocks: BlockMeta[];
  deltas: Map<string, AddrDelta>;
  scriptOutputs: ScriptOutput[];
  txs: number;
  unresolvedSpends: number;
}

/** Outpoints spent in these blocks whose vin carries no address, i.e. need script_outputs lookup. */
export function collectUnresolvedRefs(blocks: BBBlock[]): string[] {
  const refs: string[] = [];
  for (const b of blocks)
    for (const tx of b.txs)
      for (const v of tx.vin) {
        if (isCoinbaseVin(v)) continue;
        if ((!v.addresses || v.addresses.length === 0) && v.txid !== undefined && v.vout !== undefined) refs.push(outpoint(v.txid, v.vout));
      }
  return refs;
}

/** Script keyed outputs created in these blocks (these must be persisted for later spends). */
export function collectScriptOutputs(blocks: BBBlock[], opts: ParseOptions): ScriptOutput[] {
  const out: ScriptOutput[] = [];
  for (const b of blocks)
    for (const tx of b.txs)
      for (const o of tx.vout) {
        const { key, scriptKeyed } = voutKey(o, opts);
        if (scriptKeyed && key !== OP_RETURN) out.push({ txid: tx.txid, n: o.n, key, value: BigInt(o.value ?? '0'), height: b.height });
      }
  return out;
}

/**
 * Aggregate blocks into per-address deltas. `lookup` resolves outpoint -> key for addressless vins
 * (built from script outputs in this batch plus a DB query). tx_count increments once per
 * distinct (tx, address) pair.
 */
export function buildBatch(blocks: BBBlock[], opts: ParseOptions, lookup: Map<string, string>): Batch {
  const deltas = new Map<string, AddrDelta>();
  const scriptOutputs = collectScriptOutputs(blocks, opts);
  for (const so of scriptOutputs) lookup.set(outpoint(so.txid, so.n), so.key);
  const metas: BlockMeta[] = [];
  let txs = 0;
  let unresolvedSpends = 0;

  const touch = (key: string, h: number): AddrDelta => {
    let d = deltas.get(key);
    if (!d) {
      d = { delta: 0n, received: 0n, sent: 0n, txCount: 0, firstHeight: h, lastHeight: h, lastOutHeight: null };
      deltas.set(key, d);
    }
    if (h < d.firstHeight) d.firstHeight = h;
    if (h > d.lastHeight) d.lastHeight = h;
    return d;
  };

  for (const b of blocks) {
    let supplyDelta = 0n;
    for (const tx of b.txs) {
      txs++;
      const seen = new Set<string>();
      for (const v of tx.vin) {
        if (isCoinbaseVin(v)) continue;
        if (v.value === undefined) throw new Error(`block ${b.height} tx ${tx.txid} vin ${v.n}: missing value`);
        const value = BigInt(v.value);
        let key = keyFromAddresses(v.addresses, opts);
        if (!key) {
          key = v.txid !== undefined && v.vout !== undefined ? lookup.get(outpoint(v.txid, v.vout)) ?? null : null;
          if (!key) {
            unresolvedSpends++;
            key = NONSTANDARD;
          }
        }
        const d = touch(key, b.height);
        d.delta -= value;
        d.sent += value;
        d.lastOutHeight = d.lastOutHeight === null || b.height > d.lastOutHeight ? b.height : d.lastOutHeight;
        supplyDelta -= value;
        if (!seen.has(key)) {
          seen.add(key);
          d.txCount++;
        }
      }
      for (const o of tx.vout) {
        const value = BigInt(o.value ?? '0');
        const { key } = voutKey(o, opts);
        const d = touch(key, b.height);
        d.delta += value;
        d.received += value;
        supplyDelta += value;
        if (!seen.has(key)) {
          seen.add(key);
          d.txCount++;
        }
      }
    }
    metas.push({
      height: b.height,
      hash: b.hash,
      previousBlockHash: b.previousBlockHash ?? null,
      time: b.time,
      txCount: b.txCount,
      supplyDelta,
    });
  }
  return { blocks: metas, deltas, scriptOutputs, txs, unresolvedSpends };
}
