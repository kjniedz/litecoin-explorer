/**
 * Builds a small but realistic UTXO chain and renders it in the exact Blockbook API v2 JSON shape
 * (field names from trezor/blockbook openapi.yaml examples Block and BitcoinTransactionConfirmed).
 * It also keeps an independent oracle (expected balances per key) computed from the UTXO model,
 * not from the indexer's parsing code.
 */
import { createHash } from 'node:crypto';
import type { BBBlock, BBTx, BBVin, BBVout } from '../../src/blockbook.ts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export interface OutSpec {
  addresses: string[] | null;
  isAddress: boolean;
  hex: string;
  value: bigint;
  /** Key the indexer is expected to credit (documented rule), stated by the test author. */
  key: string;
  omitHexInBlock?: boolean;
  /** Render addresses as missing (undefined) instead of null/[] when spent in a vin. */
  vinOmitAddresses?: boolean;
}

export interface Ref {
  txid: string;
  n: number;
}

interface Utxo extends OutSpec {
  height: number;
  unspendable?: boolean;
}

export const COIN = 100_000_000n;

export const p2pkh = (addr: string, value: bigint): OutSpec => ({ addresses: [addr], isAddress: true, hex: '76a914' + sha(addr).slice(0, 40) + '88ac', value, key: addr });
export const p2pk = (addr: string, value: bigint): OutSpec => ({ addresses: [addr], isAddress: false, hex: '21' + '02' + sha(addr).slice(0, 64) + 'ac', value, key: addr });
export const multisig = (a: string, b: string, value: bigint): OutSpec => ({ addresses: [a, b], isAddress: false, hex: '5221' + sha(a).slice(0, 66) + '21' + sha(b).slice(0, 66) + '52ae', value, key: `#multisig:${a},${b}` });
export const opReturn = (dataHex: string, value = 0n): OutSpec => ({ addresses: [`OP_RETURN ${dataHex}`], isAddress: false, hex: '6a' + (dataHex.length / 2).toString(16).padStart(2, '0') + dataHex, value, key: '#op_return' });
export const nonstandard = (hex: string, value: bigint): OutSpec => ({ addresses: null, isAddress: false, hex, value, key: '#nonstandard', vinOmitAddresses: true });
export const mwebPegin = (seed: string, value: bigint): OutSpec => ({ addresses: [], isAddress: false, hex: '5920' + sha(seed), value, key: '#mweb_pegin', omitHexInBlock: true });
export const mwebHog = (seed: string, value: bigint): OutSpec => ({ addresses: [], isAddress: false, hex: '5820' + sha(seed), value, key: '#mweb_hogaddr' });

export interface KeyStats {
  balance: bigint;
  received: bigint;
  sent: bigint;
  txs: Set<string>;
  first: number;
  last: number;
  lastOut: number | null;
}

export class ChainBuilder {
  blocks: BBBlock[] = [];
  fullTxs = new Map<string, BBTx>();
  utxos = new Map<string, Utxo>();
  spent = new Set<string>();
  stats = new Map<string, KeyStats>();
  subsidy: bigint;
  salt: string;

  constructor(opts: { subsidy?: bigint; salt?: string } = {}) {
    this.subsidy = opts.subsidy ?? 50n * COIN;
    this.salt = opts.salt ?? '';
  }

  get height() {
    return this.blocks.length - 1;
  }

  private stat(key: string, h: number): KeyStats {
    let s = this.stats.get(key);
    if (!s) {
      s = { balance: 0n, received: 0n, sent: 0n, txs: new Set(), first: h, last: h, lastOut: null };
      this.stats.set(key, s);
    }
    s.first = Math.min(s.first, h);
    s.last = Math.max(s.last, h);
    return s;
  }

  /**
   * Append a block. `miner` receives subsidy + fees (coinbase first). `txs` spend refs.
   * `saltCoinbase` makes the block differ between fork variants.
   */
  block(time: number, miner: (value: bigint) => OutSpec, txs: Array<{ ins: Ref[]; outs: OutSpec[] }>, saltCoinbase = ''): { height: number; txids: string[] } {
    const height = this.blocks.length;
    const prev = height > 0 ? this.blocks[height - 1].hash : undefined;
    const rendered: BBTx[] = [];
    let fees = 0n;
    const bodies: Array<{ txid: string; vin: BBVin[]; vout: BBVout[]; outs: OutSpec[]; valueIn: bigint; valueOut: bigint }> = [];
    for (const t of txs) {
      let valueIn = 0n;
      const vin: BBVin[] = t.ins.map((r, i) => {
        const k = `${r.txid}:${r.n}`;
        const u = this.utxos.get(k);
        if (!u) throw new Error(`fixture spends unknown or spent output ${k}`);
        if (u.unspendable) throw new Error('fixture spends unspendable output');
        this.utxos.delete(k);
        this.spent.add(k);
        valueIn += u.value;
        const v: BBVin = { txid: r.txid, vout: r.n, sequence: 4294967293, n: i, isAddress: u.isAddress, value: u.value.toString() };
        if (u.addresses && u.addresses.length) v.addresses = u.addresses;
        else if (!u.vinOmitAddresses) v.addresses = [];
        (v as BBVin & { _key: string })._key = u.key;
        return v;
      });
      const valueOut = t.outs.reduce((a, o) => a + o.value, 0n);
      if (valueOut > valueIn) throw new Error('fixture tx creates value');
      fees += valueIn - valueOut;
      const txid = sha(this.salt + JSON.stringify({ ins: t.ins, outs: t.outs.map((o) => [o.hex, o.value.toString()]), height }));
      // outputs become spendable immediately so later txs in the same block can spend them
      t.outs.forEach((o, n) => this.utxos.set(`${txid}:${n}`, { ...o, height, unspendable: o.key === '#op_return' }));
      bodies.push({ txid, vin, vout: [], outs: t.outs, valueIn, valueOut });
    }
    const minerOut = miner(this.subsidy + fees);
    const cbTxid = sha(this.salt + saltCoinbase + `coinbase:${height}:${minerOut.hex}`);
    const all = [{ txid: cbTxid, vin: [{ n: 0, isAddress: false, value: '0' }] as BBVin[], vout: [], outs: [minerOut], valueIn: 0n, valueOut: minerOut.value }, ...bodies];
    const hash = sha(`${prev}:${height}:${all.map((t) => t.txid).join(',')}`);

    for (const t of all) {
      const touched = new Set<string>();
      for (const v of t.vin) {
        const key = (v as BBVin & { _key?: string })._key;
        delete (v as BBVin & { _key?: string })._key;
        if (!key) continue;
        const s = this.stat(key, height);
        const val = BigInt(v.value!);
        s.balance -= val;
        s.sent += val;
        s.lastOut = height;
        touched.add(key);
      }
      const vout: BBVout[] = t.outs.map((o, n) => {
        const s = this.stat(o.key, height);
        s.balance += o.value;
        s.received += o.value;
        touched.add(o.key);
        if (t.txid === cbTxid) this.utxos.set(`${t.txid}:${n}`, { ...o, height, unspendable: height === 0 || o.key === '#op_return' });
        const out: BBVout = { value: o.value.toString(), n, addresses: o.addresses, isAddress: o.isAddress };
        if (!o.omitHexInBlock) out.hex = o.hex;
        return out;
      });
      for (const k of touched) this.stat(k, height).txs.add(t.txid);
      const tx: BBTx = {
        txid: t.txid,
        vin: t.vin,
        vout,
        blockHash: hash,
        blockHeight: height,
        blockTime: time,
        value: t.valueOut.toString(),
        valueIn: t.valueIn.toString(),
        fees: (t.valueIn > 0n ? t.valueIn - t.valueOut : 0n).toString(),
      };
      rendered.push(tx);
      this.fullTxs.set(t.txid, { ...tx, vout: t.outs.map((o, n) => ({ value: o.value.toString(), n, hex: o.hex, addresses: o.addresses, isAddress: o.isAddress })) });
    }
    if (height > 0) this.blocks[height - 1].nextBlockHash = hash;
    this.blocks.push({
      page: 1,
      totalPages: 1,
      itemsOnPage: 1000,
      hash,
      previousBlockHash: prev,
      height,
      time,
      txCount: rendered.length,
      txs: rendered,
      ...({ confirmations: 1, size: 951, version: '6422787', merkleRoot: sha('m' + hash), nonce: '0', bits: '1a063f3b', difficulty: '2685605.260733312' } as object),
    } as BBBlock);
    return { height, txids: all.map((t) => t.txid) };
  }

  /** UTXO set total as a node would report it: excludes genesis coinbase and OP_RETURN outputs. */
  utxoTotal(): bigint {
    let t = 0n;
    for (const u of this.utxos.values()) if (!u.unspendable) t += u.value;
    return t;
  }
}
