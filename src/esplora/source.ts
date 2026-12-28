// Data layer for the Esplora-style explorers. Every chain answers with the same normalized shapes
// (XBlock, XTx, XAddress), whatever the upstream: Nintondo Esplora for Bellscoin and Pepecoin, the
// Dingocoin Explorer REST API for Dingocoin. Upstream calls go through the edge cache with short
// TTLs for moving data (tip, mempool, addresses) and long ones for confirmed blocks and transactions.
import { coinsToUnits } from '../lib/units';
import type { ChainConf, InscConf } from './config';
import { tfetch } from '../lib/health';

export type Ctx = { waitUntil(p: Promise<unknown>): void };

export class NotFound extends Error {}
export class Upstream extends Error {}

export interface XVin { txid: string; vout: number; coinbase: boolean; address?: string; value?: number; sequence?: number }
export interface XVout { n: number; address?: string; type: string; value: number; asm?: string }
export interface XTx {
  txid: string;
  version: number;
  locktime: number;
  size: number;
  vsize: number;
  fee: number | null;
  vin: XVin[];
  vout: XVout[];
  height: number | null;
  blockHash: string | null;
  time: number | null;
  /** Net change for the address a list was fetched for. */
  delta?: number;
}
export interface XBlock {
  hash: string;
  height: number;
  time: number;
  txCount: number;
  size: number;
  weight?: number;
  merkle?: string;
  prev?: string;
  version: number;
  bits: string;
  nonce: number;
  difficulty: number;
  fees?: number;
  output?: number;
}
export interface XAddress {
  address: string;
  balance: number;
  received: number;
  sent: number;
  txCount: number;
  utxos: number | null;
  pending: number;
  pendingTxs: number;
  /** Exact base units as strings when the upstream sends decimal strings (Dingocoin passes 2^53). */
  exact?: { balance: string; received: string; sent: string };
}
export interface XStats {
  height: number;
  mempoolCount: number | null;
  mempoolBytes: number | null;
  fees: { fast: number; half: number; hour: number } | null;
  difficulty: number | null;
  hashrate: number | null;
  priceUsd: number | null;
}
export interface TxList { txs: XTx[]; next: string | null; total: number | null }

export interface Source {
  tip(): Promise<number>;
  stats(): Promise<XStats>;
  /** Newest first, starting at height `from` (default: the tip). */
  blocks(from?: number, n?: number): Promise<XBlock[]>;
  block(id: string): Promise<XBlock>;
  blockTxs(b: XBlock, page: number): Promise<{ txs: XTx[]; pageSize: number }>;
  tx(id: string): Promise<XTx>;
  address(a: string): Promise<XAddress>;
  addressTxs(a: string, cursor?: string | null): Promise<TxList>;
}

// ---------- fetch + edge cache ----------

interface GetOpts {
  ttl: number | ((body: string) => number);
  ctx?: Ctx;
  text?: boolean;
  timeout?: number;
  post?: string; // JSON body for POST
}

/** Hosts that answered 429, and until when (ms) we leave them alone. Per isolate; the edge cache shares it per colo. */
const backoff = new Map<string, number>();
const STALE_TTL = 86400; // a last-good copy kept a day, served while the upstream rate limits us

const hostOf = (base: string) => {
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
};
const backoffKey = (host: string) => new Request('https://esplora-cache.internal/backoff/' + encodeURIComponent(host));

async function backedOff(host: string): Promise<boolean> {
  const until = backoff.get(host) ?? 0;
  if (until > Date.now()) return true;
  const hit = await caches.default.match(backoffKey(host)).catch(() => undefined);
  if (!hit) return false;
  backoff.set(host, Number(await hit.text()) || Date.now() + 30_000);
  return (backoff.get(host) ?? 0) > Date.now();
}

function noteBackoff(host: string, res: Response, ctx?: Ctx) {
  const ra = Number(res.headers.get('retry-after'));
  const secs = Math.min(300, Math.max(15, Number.isFinite(ra) && ra > 0 ? ra : 30));
  const until = Date.now() + secs * 1000;
  backoff.set(host, until);
  const put = caches.default.put(backoffKey(host), new Response(String(until), { headers: { 'cache-control': `public, max-age=${secs}` } })).catch(() => {});
  if (ctx) ctx.waitUntil(put);
}

async function get(bases: string[], path: string, o: GetOpts): Promise<string> {
  const cache = caches.default;
  const id = encodeURIComponent(bases[0] + path + (o.post ? '#' + o.post : ''));
  const key = new Request('https://esplora-cache.internal/' + id);
  const staleKey = new Request('https://esplora-cache.internal/stale/' + id);
  const hit = await cache.match(key).catch(() => undefined);
  if (hit) return hit.text();
  const stale = async () => (await cache.match(staleKey).catch(() => undefined))?.text() ?? null;
  let last: unknown = null;
  for (const base of bases) {
    const host = hostOf(base);
    // Rate limited a moment ago: do not add to it. The last good copy (or the next base) answers.
    if (await backedOff(host)) {
      last = new Error(`upstream 429 (backing off ${host})`);
      continue;
    }
    let res: Response;
    try {
      res = await tfetch(base + path, {
        method: o.post ? 'POST' : 'GET',
        body: o.post,
        headers: { accept: o.text ? 'text/plain' : 'application/json', 'user-agent': 'scryptscan/1.0 (+https://scryptscan.com)', ...(o.post ? { 'content-type': 'application/json' } : {}) },
        signal: AbortSignal.timeout(o.timeout ?? 10_000),
      });
    } catch (e) {
      last = e;
      continue;
    }
    // A 400 or 404 is the chain's answer (bad or unknown id), not an outage: no fallback.
    if (res.status === 400 || res.status === 404) throw new NotFound((await res.text()).slice(0, 200));
    if (res.status === 429) noteBackoff(host, res, o.ctx);
    if (!res.ok) {
      last = new Error(`upstream ${res.status}`);
      continue;
    }
    const text = (await res.text()).trim();
    const ttl = typeof o.ttl === 'function' ? o.ttl(text) : o.ttl;
    if (ttl > 0) {
      const put = Promise.all([
        cache.put(key, new Response(text, { headers: { 'cache-control': `public, max-age=${ttl}` } })),
        // Short-lived answers also get a day-long last-good copy for when the upstream rate limits us.
        ttl < STALE_TTL ? cache.put(staleKey, new Response(text, { headers: { 'cache-control': `public, max-age=${STALE_TTL}` } })) : null,
      ]).catch(() => {});
      if (o.ctx) o.ctx.waitUntil(put);
      else await put;
    }
    return text;
  }
  const old = await stale();
  if (old !== null) return old;
  throw new Upstream(`data source unavailable (${String(last)})`);
}

const json = async <T>(bases: string[], path: string, o: GetOpts) => JSON.parse(await get(bases, path, o)) as T;

// ---------- base58 addresses ----------

const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const B58 = /^[1-9A-HJ-NP-Za-km-z]{25,35}$/;

function b58decode(s: string): Uint8Array | null {
  const bytes: number[] = [];
  for (const ch of s) {
    let carry = ALPHA.indexOf(ch);
    if (carry < 0) return null;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of s) {
    if (ch === '1') bytes.push(0);
    else break;
  }
  return new Uint8Array(bytes.reverse());
}

function b58encode(b: Uint8Array): string {
  const digits: number[] = [];
  for (const byte of b) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8;
      digits[i] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let s = '';
  for (const byte of b) {
    if (byte === 0) s += '1';
    else break;
  }
  for (let i = digits.length - 1; i >= 0; i--) s += ALPHA[digits[i]];
  return s;
}

async function sha256d(b: Uint8Array): Promise<Uint8Array> {
  const one = await crypto.subtle.digest('SHA-256', b);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', one));
}

export type AddrKind = 'P2PKH' | 'P2SH' | 'Bech32';

/** Address format for this chain (checksum verified for base58), or null. The API still has the last word. */
export async function addressKind(a: string, c: ChainConf): Promise<AddrKind | null> {
  if (c.hrp && new RegExp(`^${c.hrp}1[02-9ac-hj-np-z]{8,87}$`).test(a.toLowerCase()) && (a === a.toLowerCase() || a === a.toUpperCase())) return 'Bech32';
  if (!B58.test(a)) return null;
  const b = b58decode(a);
  if (!b || b.length !== 25) return null;
  const sum = await sha256d(b.slice(0, 21));
  for (let i = 0; i < 4; i++) if (sum[i] !== b[21 + i]) return null;
  return b[0] === c.p2pkh ? 'P2PKH' : b[0] === c.p2sh ? 'P2SH' : null;
}

/**
 * False only for a base58 string whose checksum is wrong (typos, or bots that lowercase addresses), so
 * those 404 here without an upstream call. Bech32 and unknown shapes return true; the API decides.
 */
export async function b58ChecksumOk(a: string): Promise<boolean> {
  if (!B58.test(a)) return true;
  const b = b58decode(a);
  if (!b || b.length !== 25) return false;
  const sum = await sha256d(b.slice(0, 21));
  for (let i = 0; i < 4; i++) if (sum[i] !== b[21 + i]) return false;
  return true;
}

/** Shape-only check, for quick routing. */
export function looksLikeAddress(a: string, c: ChainConf): boolean {
  if (c.hrp && a.toLowerCase().startsWith(c.hrp + '1')) return /^[a-z0-9]{14,90}$/i.test(a);
  return B58.test(a);
}

const hexBytes = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));

/** P2PKH / P2SH output script to an address (Dingocoin lists leave addresses out). */
async function scriptAddress(hex: string | undefined, c: ChainConf): Promise<string | undefined> {
  if (!hex) return undefined;
  let ver: number, h160: string;
  if (/^76a914[0-9a-f]{40}88ac$/i.test(hex)) [ver, h160] = [c.p2pkh, hex.slice(6, 46)];
  else if (/^a914[0-9a-f]{40}87$/i.test(hex)) [ver, h160] = [c.p2sh, hex.slice(4, 44)];
  else return undefined;
  const payload = new Uint8Array(21);
  payload[0] = ver;
  payload.set(hexBytes(h160), 1);
  const sum = await sha256d(payload);
  const full = new Uint8Array(25);
  full.set(payload);
  full.set(sum.slice(0, 4), 21);
  return b58encode(full);
}

// ---------- helpers ----------

export const HEX64 = /^[0-9a-fA-F]{64}$/;
const sats = (coins: number | string | null | undefined) => (coins === null || coins === undefined ? 0 : Math.round(Number(coins) * 1e8));
/** Confirmed answers keep for a day, moving ones for 20 seconds. */
const confirmedTtl = (isConfirmed: (b: string) => boolean) => (b: string) => (isConfirmed(b) ? 86400 : 20);

export function deltaFor(tx: XTx, a: string): number {
  let d = 0;
  for (const o of tx.vout) if (o.address === a) d += o.value;
  for (const i of tx.vin) if (i.address === a) d -= i.value ?? 0;
  return d;
}

export const isCoinbase = (tx: XTx) => tx.vin.length > 0 && tx.vin[0].coinbase;

// ---------- Esplora (Bellscoin, Pepecoin) ----------

/* eslint-disable @typescript-eslint/no-explicit-any */
function eTx(t: any, blk?: { height: number; hash: string; time: number }): XTx {
  // Nintondo's /block/:hash/txs reports every tx as unconfirmed: trust the block we fetched it from.
  const st = t.status?.confirmed ? { h: t.status.block_height, hash: t.status.block_hash, time: t.status.block_time } : blk ? { h: blk.height, hash: blk.hash, time: blk.time } : null;
  const vin: XVin[] = (t.vin ?? []).map((v: any) => ({ txid: v.txid, vout: v.vout, coinbase: !!v.is_coinbase, address: v.prevout?.scriptpubkey_address, value: v.prevout?.value, sequence: v.sequence }));
  return {
    txid: t.txid,
    version: t.version,
    locktime: t.locktime,
    size: t.size,
    vsize: t.weight ? Math.ceil(t.weight / 4) : t.size,
    fee: vin[0]?.coinbase ? 0 : (t.fee ?? null),
    vin,
    vout: (t.vout ?? []).map((o: any, n: number) => ({ n, address: o.scriptpubkey_address, type: o.scriptpubkey_type, value: o.value, asm: o.scriptpubkey_asm })),
    height: st?.h ?? null,
    blockHash: st?.hash ?? null,
    time: st?.time ?? null,
  };
}

function eBlock(b: any): XBlock {
  return {
    hash: b.id,
    height: b.height,
    time: b.timestamp,
    txCount: b.tx_count,
    size: b.size,
    weight: b.weight,
    merkle: b.merkle_root,
    prev: b.previousblockhash,
    version: b.version,
    bits: typeof b.bits === 'number' ? b.bits.toString(16) : String(b.bits),
    nonce: b.nonce,
    difficulty: b.difficulty,
    fees: typeof b.total_fees === 'number' ? b.total_fees : undefined,
    output: typeof b.total_value === 'number' ? b.total_value : undefined,
  };
}

function esploraSource(c: ChainConf, ctx?: Ctx): Source {
  const B = c.bases;
  const ej = <T>(path: string, ttl: GetOpts['ttl']) => json<T>(B, path, { ttl, ctx });
  const tip = () => get(B, '/blocks/tip/height', { ttl: 15, ctx, text: true }).then(Number);
  const page = async (path: string, ttl: number) => (await ej<any[]>(path, ttl)).map((b) => eBlock(b));
  return {
    tip,
    async stats() {
      const [height, mp, fees] = await Promise.all([
        tip(),
        ej<{ count: number; vsize: number }>('/mempool', 15).catch(() => null),
        ej<Record<string, number>>('/fee-estimates', 60).catch(() => null),
      ]);
      const f = fees && Object.keys(fees).length ? { fast: fees['1'] ?? fees['2'], half: fees['3'] ?? fees['6'], hour: fees['6'] ?? fees['12'] } : null;
      return { height, mempoolCount: mp?.count ?? null, mempoolBytes: mp?.vsize ?? null, fees: f && f.fast !== undefined ? f : null, difficulty: null, hashrate: null, priceUsd: null };
    },
    async blocks(from, n = 10) {
      const out: XBlock[] = [];
      let start = from ?? null;
      while (out.length < n) {
        const got = await page(start === null ? '/blocks' : `/blocks/${start}`, start === null ? 15 : 600);
        if (!got.length) break;
        out.push(...got);
        start = got[got.length - 1].height - 1;
        if (start < 0) break;
      }
      return out.slice(0, n);
    },
    async block(id) {
      const hash = /^\d{1,9}$/.test(id) ? await get(B, `/block-height/${id}`, { ttl: 120, ctx, text: true }) : id.toLowerCase();
      if (!HEX64.test(hash)) throw new NotFound(id);
      return eBlock(await ej<any>(`/block/${hash}`, 3600));
    },
    async blockTxs(b, pg) {
      const start = (pg - 1) * 25;
      const txs = await ej<any[]>(`/block/${b.hash}/txs/${start}`, 3600);
      return { txs: txs.map((t) => eTx(t, { height: b.height, hash: b.hash, time: b.time })), pageSize: 25 };
    },
    async tx(id) {
      return eTx(await ej<any>(`/tx/${id.toLowerCase()}`, confirmedTtl((t) => t.includes('"confirmed":true'))));
    },
    async address(a) {
      const s = await ej<any>(`/address/${a}`, 20);
      const cs = s.chain_stats, ms = s.mempool_stats;
      return {
        address: s.address ?? a,
        balance: cs.funded_txo_sum - cs.spent_txo_sum,
        received: cs.funded_txo_sum,
        sent: cs.spent_txo_sum,
        txCount: cs.tx_count,
        utxos: cs.funded_txo_count - cs.spent_txo_count + ms.funded_txo_count - ms.spent_txo_count,
        pending: ms.funded_txo_sum - ms.spent_txo_sum,
        pendingTxs: ms.tx_count,
      };
    },
    async addressTxs(a, cursor) {
      const raw = await ej<any[]>(cursor ? `/address/${a}/txs/chain/${cursor}` : `/address/${a}/txs`, cursor ? 300 : 20);
      const txs = raw.map((t) => eTx(t));
      for (const t of txs) t.delta = deltaFor(t, a);
      const confirmed = txs.filter((t) => t.height !== null);
      const next = confirmed.length >= 25 ? confirmed[confirmed.length - 1].txid : null;
      return { txs, next, total: null };
    },
  };
}

// ---------- Dingocoin Explorer API ----------

const TYPE: Record<string, string> = { pubkeyhash: 'p2pkh', scripthash: 'p2sh', nulldata: 'op_return', pubkey: 'p2pk', multisig: 'multisig' };

async function dTx(t: any, c: ChainConf): Promise<XTx> {
  const vin: XVin[] = (t.vin ?? []).map((v: any) => {
    const cb = !v.txid || (typeof v.coinbase === 'string' && v.coinbase.length > 0);
    return { txid: v.txid ?? '', vout: v.vout ?? 0, coinbase: cb, value: cb || v.value === undefined || v.value === null ? undefined : sats(v.value), address: v.address ?? undefined, sequence: Number(v.sequence) };
  });
  const vout: XVout[] = await Promise.all(
    (t.vout ?? []).map(async (o: any, i: number) => ({
      n: o.n ?? i,
      address: o.scriptPubKey?.addresses?.[0] ?? o.scriptPubKey?.address ?? (await scriptAddress(o.scriptPubKey?.hex, c)),
      type: TYPE[o.scriptPubKey?.type] ?? o.scriptPubKey?.type ?? 'unknown',
      value: o.valueSat !== undefined ? Number(o.valueSat) : sats(o.value),
      asm: o.scriptPubKey?.asm,
    })),
  );
  const cb = vin[0]?.coinbase ?? false;
  const known = vin.every((v) => v.value !== undefined);
  const fee = cb ? 0 : known ? vin.reduce((s, v) => s + (v.value ?? 0), 0) - vout.reduce((s, o) => s + o.value, 0) : null;
  return {
    txid: t.txid,
    version: t.version,
    locktime: t.locktime,
    size: t.size,
    vsize: t.vsize ?? t.size,
    fee: fee !== null && fee >= 0 ? fee : null,
    vin,
    vout,
    height: t.blockheight ?? null,
    blockHash: t.blockhash ?? null,
    time: t.blocktime ?? t.time ?? null,
    delta: t.addressDelta ? sats(t.addressDelta.net) : undefined,
  };
}

function dBlock(b: any): XBlock {
  return {
    hash: b.hash,
    height: b.height,
    time: b.time,
    txCount: Array.isArray(b.tx) ? b.tx.length : (b.nTx ?? 0),
    size: b.size,
    weight: b.weight,
    merkle: b.merkleroot,
    prev: b.previousblockhash,
    version: b.version,
    bits: String(b.bits),
    nonce: b.nonce,
    difficulty: b.difficulty,
  };
}

function dingoSource(c: ChainConf, ctx?: Ctx): Source {
  const B = c.bases;
  const dj = async <T>(path: string, ttl: GetOpts['ttl']): Promise<T> => {
    const r = await json<{ success: boolean; data: T; error?: string }>(B, path, { ttl, ctx });
    if (!r.success || r.data === null || r.data === undefined) throw new NotFound(r.error ?? path);
    return r.data;
  };
  const rawStats = () => dj<any>('/stats', 15);
  const tip = () => rawStats().then((s) => Number(s.height));
  /** Previous outputs, so inputs get an address (the API only gives their value). */
  const prevouts = async (txids: string[]) => {
    const ids = [...new Set(txids.filter((t) => HEX64.test(t)))].slice(0, 40);
    if (!ids.length) return new Map<string, any>();
    const r = await json<{ success: boolean; data: any[] }>(B, '/transactions/batch', { ttl: 86400, ctx, post: JSON.stringify({ txids: ids }) }).catch(() => null);
    return new Map((r?.data ?? []).map((t) => [t.txid as string, t]));
  };
  return {
    tip,
    async stats() {
      const s = await rawStats();
      return { height: Number(s.height), mempoolCount: s.mempoolSize ?? null, mempoolBytes: s.mempoolBytes ?? null, fees: null, difficulty: s.difficulty ?? null, hashrate: s.hashrate ?? null, priceUsd: s.priceUsd ? Number(s.priceUsd) : null };
    },
    async blocks(from, n = 10) {
      const t = from === undefined ? 0 : Math.max(0, (await tip()) - from);
      const d = await dj<{ blocks: any[] }>(`/blocks?limit=${n}&offset=${t}`, from === undefined ? 15 : 600);
      return d.blocks.map(dBlock);
    },
    async block(id) {
      if (!/^\d{1,9}$/.test(id) && !HEX64.test(id)) throw new NotFound(id);
      // A block by hash never changes; by height it can (reorgs), so that stays short.
      return dBlock(await dj<any>(`/blocks/${id.toLowerCase()}`, HEX64.test(id) ? 86400 : 120));
    },
    async blockTxs(b, pg) {
      const d = await dj<{ transactions: any[] }>(`/blocks/${b.hash}/transactions?limit=25&offset=${(pg - 1) * 25}`, 86400);
      return { txs: await Promise.all(d.transactions.map((t) => dTx(t, c))), pageSize: 25 };
    },
    async tx(id) {
      const raw = await dj<any>(`/transactions/${id.toLowerCase()}`, confirmedTtl((t) => /"blockheight":\d/.test(t)));
      const tx = await dTx(raw, c);
      if (!isCoinbase(tx) && tx.vin.some((v) => !v.address)) {
        const prev = await prevouts(tx.vin.map((v) => v.txid));
        await Promise.all(
          tx.vin.map(async (v) => {
            const p = prev.get(v.txid);
            const o = p?.vout?.find((x: any) => (x.n ?? -1) === v.vout) ?? p?.vout?.[v.vout];
            if (!o) return;
            v.address = o.scriptPubKey?.addresses?.[0] ?? (await scriptAddress(o.scriptPubKey?.hex, c));
            if (v.value === undefined) v.value = o.valueSat !== undefined ? Number(o.valueSat) : sats(o.value);
          }),
        );
      }
      return tx;
    },
    async address(a) {
      try {
        const d = await dj<any>(`/addresses/${a}`, 20);
        const ex = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? coinsToUnits(v) : '0');
        return {
          address: d.address ?? a,
          balance: sats(d.balance),
          received: sats(d.totalReceived),
          sent: sats(d.totalSent),
          txCount: d.txCount ?? 0,
          utxos: null,
          pending: 0,
          pendingTxs: 0,
          exact: { balance: ex(d.balance), received: ex(d.totalReceived), sent: ex(d.totalSent) },
        };
      } catch (e) {
        // Valid but never used: an empty address, not an error.
        if (e instanceof NotFound && (await addressKind(a, c))) return { address: a, balance: 0, received: 0, sent: 0, txCount: 0, utxos: null, pending: 0, pendingTxs: 0 };
        throw e;
      }
    },
    async addressTxs(a, cursor) {
      const off = Math.max(0, Number(cursor) || 0);
      const d = await dj<{ transactions: any[]; total: number }>(`/addresses/${a}/transactions?limit=25&offset=${off}`, off ? 300 : 20).catch((e) => {
        if (e instanceof NotFound) return { transactions: [], total: 0 };
        throw e;
      });
      const txs = await Promise.all(d.transactions.map((t) => dTx(t, c)));
      return { txs, next: off + 25 < (d.total ?? 0) ? String(off + 25) : null, total: d.total ?? null };
    },
  };
}

export function sourceFor(c: ChainConf, ctx?: Ctx): Source {
  return c.kind === 'dingo' ? dingoSource(c, ctx) : esploraSource(c, ctx);
}

// ---------- inscriptions (Nintondo, Bellscoin and Pepecoin) ----------

export interface InscItem { id: string; number: number; file_type: string; created: number; collection?: { name?: string; slug?: string; meta?: { name?: string } } | null }
export interface InscInfo extends InscItem {
  mime: string;
  file_size: number;
  creation_block: number;
  genesis_fee: number;
  protocol: { name: string; valid: boolean } | null;
  collection: { name?: string; slug?: string } | null;
}
export const INSC_ID = /^[0-9a-f]{64}i\d{1,6}$/;

export async function inscriptionsOf(i: InscConf, account: string | null, page: number, size: number, ctx?: Ctx): Promise<{ count: number; pages: number; items: InscItem[] }> {
  const q = `/pub/search?${account ? `account=${encodeURIComponent(account)}&` : ''}page_size=${size}&page=${page}`;
  const r = await json<{ count: number; pages: number; inscriptions: InscItem[] }>([i.search], q, { ttl: 60, ctx });
  return { count: r.count ?? 0, pages: r.pages ?? 0, items: r.inscriptions ?? [] };
}

export function inscriptionInfo(i: InscConf, id: string, ctx?: Ctx): Promise<InscInfo> {
  return json<InscInfo>([i.search], `/pub/${id}/info`, { ttl: 3600, ctx });
}

/** Small text inscriptions, read server side so they render as escaped text. */
export async function inscriptionText(i: InscConf, id: string, ctx?: Ctx): Promise<string | null> {
  return get([i.content], `/content/${id}`, { ttl: 86400, ctx, text: true, timeout: 6000 }).then(
    (t) => t.slice(0, 20_000),
    () => null,
  );
}

export interface LiveCollection { slug: string; name: string; supply: number | null; owners: number | null; first: number | null; created: number | null }

/** Nintondo's collection registry (used when the indexer has not stored collections yet). */
export async function collectionsLive(i: InscConf, ctx?: Ctx): Promise<LiveCollection[]> {
  const r = await json<{ collections?: { slug: string; name: string; supply?: number; owners?: number; numbers?: number[]; created?: number }[] }>([i.search], '/pub/collections', { ttl: 3600, ctx, timeout: 6000 });
  return (r.collections ?? [])
    .filter((c) => c && typeof c.slug === 'string' && typeof c.name === 'string')
    .map((c) => ({ slug: c.slug, name: c.name, supply: c.supply ?? null, owners: c.owners ?? null, first: c.numbers?.[0] ?? null, created: c.created ?? null }));
}

/** Inscriptions in one collection, newest first. */
export async function collectionItems(i: InscConf, slug: string, page: number, size: number, ctx?: Ctx): Promise<{ count: number; pages: number; items: InscItem[] }> {
  const r = await json<{ count: number; pages: number; inscriptions: InscItem[] }>([i.search], `/pub/search?collection=${encodeURIComponent(slug)}&page_size=${size}&page=${page}`, { ttl: 300, ctx, timeout: 6000 });
  return { count: r.count ?? 0, pages: r.pages ?? 0, items: r.inscriptions ?? [] };
}

// ---------- mempool ----------

export interface XMempool {
  count: number | null;
  bytes: number | null;
  totalFee: number | null;
  fees: XStats['fees'];
  /** Recently broadcast transactions, newest first (some may already be in a block). */
  recent: { txid: string; fee: number; vsize: number; value: number }[];
}

export async function mempoolOf(c: ChainConf, src: Source, ctx?: Ctx): Promise<XMempool> {
  if (c.kind !== 'esplora') {
    const s = await src.stats();
    return { count: s.mempoolCount, bytes: s.mempoolBytes, totalFee: null, fees: s.fees, recent: [] };
  }
  const [mp, recent, s] = await Promise.all([
    json<{ count: number; vsize: number; total_fee: number }>(c.bases, '/mempool', { ttl: 15, ctx }).catch(() => null),
    json<{ txid: string; fee: number; vsize: number; value: number }[]>(c.bases, '/mempool/recent', { ttl: 15, ctx }).catch(() => []),
    src.stats().catch(() => null),
  ]);
  return { count: mp?.count ?? null, bytes: mp?.vsize ?? null, totalFee: mp?.total_fee ?? null, fees: s?.fees ?? null, recent: Array.isArray(recent) ? recent.slice(0, 25) : [] };
}
