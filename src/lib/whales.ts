// Whale alerts and exchange flows. The cron scans new blocks for transactions that move at least
// WHALE_MIN coins, resolves both sides to label entities and stores them in whale_tx. Exchange
// inflow / outflow per day and per entity is aggregated from that table.
//
// Sources, cheapest first:
// - our Blockbook node when BLOCKBOOK_<COIN> is set: one call per block, full coverage
// - Litecoin: litecoinspace.org block summaries (one call lists every tx with its output total),
//   then one call per candidate tx
// - Dogecoin: one Blockchair query per run for txs above the threshold since the cursor, then
//   batched details (10 txs a call). SoChain has no such query and its keyless quota is tiny.
import type { Env, Label } from './types';
import { C } from './coin';
import { chain, mwebHint, type Tx } from './chain';
import { space } from './space';
import { mapBbTx, type BbTx } from './blockbook';
import { labelsFor } from './labels';
import { kvGet, kvSet } from './kv';
import { accessHeaders } from './access';
import { LITOSHI, slugify } from './format';
import { tfetch } from './health';

/** Smallest move stored, in whole coins. Dogecoin is higher because its keyless source is metered. */
export const WHALE_MIN: Record<'ltc' | 'doge', number> = { ltc: 1_000, doge: 10_000_000 };
/**
 * Whale rows older than this are pruned. The daily archive pages (/whales/YYYY-MM-DD) are listed
 * in the sitemap and read these rows, so they are kept for years (about 200 LTC rows a day, a few
 * MB a year), not the 90 days used before the archive existed.
 */
export const KEEP_DAYS = 5 * 365;
/** How far back the first scan reaches. */
const BACKFILL_DAYS = 3;
/**
 * How far back the backfill keeps walking with leftover budget once the head is caught up. The
 * first deploy only reached BACKFILL_DAYS, which left the flows chart empty before launch day:
 * existing scan states get their floor lowered to this on the next run.
 */
export const HISTORY_DAYS = 30;
/** Upstream calls per cron run (Litecoin / Blockbook block scans). */
const LTC_BUDGET = 80;
const BB_BLOCKS = 30;
/** Blockchair: candidates per list query (cost grows with the limit) and detail calls (10 txs each) per run. */
const BC_LIST = 25;
const DOGE_DETAIL_CALLS = 3;
const IO_KEEP = 12; // inputs / outputs kept per side for labels and relabelling

export const KINDS = {
  inflow: 'Exchange inflow',
  outflow: 'Exchange outflow',
  internal: 'Exchange internal',
  whale: 'Whale to whale',
  unknown: 'Unknown',
} as const;
export type Kind = keyof typeof KINDS;
export const isKind = (k: string | undefined): k is Kind => !!k && k in KINDS;

export const whaleMin = () => WHALE_MIN[C.id];

export interface WhaleRow {
  txid: string;
  height: number;
  time: number;
  amount: number;
  to_value: number;
  fee: number;
  usd: number | null;
  kind: Kind;
  from_addr: string | null;
  from_entity: string | null;
  from_name: string | null;
  from_cat: string | null;
  to_addr: string | null;
  to_entity: string | null;
  to_name: string | null;
  to_cat: string | null;
  n_in: number;
  n_out: number;
  io: string;
}

type Io = [string | null, number];
interface RawTx {
  txid: string;
  height: number;
  time: number;
  fee: number;
  ins: Io[];
  outs: Io[];
}

const now = () => Math.floor(Date.now() / 1000);

function fromTx(t: Tx, height: number, time: number): RawTx | null {
  if (!t.vin.length || t.vin[0].is_coinbase) return null;
  if (mwebHint(t) === 'MWEB HogEx') return null; // carries the whole MWEB balance, not a transfer
  return {
    txid: t.txid,
    height: t.status.block_height ?? height,
    time: t.status.block_time ?? time,
    fee: t.fee,
    ins: t.vin.map((i) => [i.prevout?.scriptpubkey_address ?? null, i.prevout?.value ?? 0]),
    outs: t.vout.map((o) => [o.scriptpubkey_address ?? null, o.value]),
  };
}

// ---------- classification ----------

interface Prepped {
  raw: Pick<RawTx, 'txid' | 'height' | 'time' | 'fee'>;
  ins: Io[]; // largest first, merged per address
  outs: Io[]; // non-change outputs, largest first, merged per address
  amount: number;
  n_in: number;
  n_out: number;
}

function merge(ios: Io[]): Io[] {
  const m = new Map<string, number>();
  let anon = 0;
  for (const [a, v] of ios) a ? m.set(a, (m.get(a) ?? 0) + v) : (anon += v);
  const out: Io[] = [...m.entries()];
  if (anon) out.push([null, anon]);
  return out.sort((x, y) => y[1] - x[1]);
}

/**
 * Moved amount = outputs that do not go back to an input address. Pure self-sends (UTXO
 * consolidations and splits inside one wallet) move nothing and are skipped.
 */
function prep(r: RawTx, min: number): Prepped | null {
  const inSet = new Set(r.ins.map((i) => i[0]).filter(Boolean));
  const outs = r.outs.filter(([a, v]) => v > 0 && !(a && inSet.has(a)));
  const amount = outs.reduce((s, o) => s + o[1], 0);
  if (amount < min) return null;
  return { raw: r, ins: merge(r.ins), outs: merge(outs), amount, n_in: r.ins.length, n_out: r.outs.length };
}

interface Side {
  addr: string | null;
  entity: string | null;
  name: string | null;
  cat: string | null;
  value: number; // value held by the side's entity (or the whole side when unlabelled)
}

const pick = (ls: Label[] | undefined) => ls?.find((l) => l.category !== 'cluster') ?? null;

function side(ios: Io[], labels: Map<string, Label[]>): Side {
  const total = ios.reduce((s, x) => s + x[1], 0);
  const byEnt = new Map<string, { v: number; top: Io; l: Label }>();
  for (const io of ios) {
    const l = io[0] ? pick(labels.get(io[0])) : null;
    if (!l) continue;
    const key = l.entity || slugify(l.name);
    const e = byEnt.get(key);
    if (e) e.v += io[1];
    else byEnt.set(key, { v: io[1], top: io, l });
  }
  let best: { v: number; top: Io; l: Label } | null = null;
  for (const e of byEnt.values()) if (!best || e.v > best.v) best = e;
  if (!best) return { addr: ios.find((x) => x[0])?.[0] ?? null, entity: null, name: null, cat: null, value: total };
  return { addr: best.top[0], entity: best.l.entity || slugify(best.l.name), name: best.l.name, cat: best.l.category, value: best.v };
}

function classify(p: Prepped, labels: Map<string, Label[]>, rich: Set<string>, price: number): WhaleRow {
  const f = side(p.ins, labels);
  const t = side(p.outs, labels);
  const fx = f.cat === 'exchange';
  const tx = t.cat === 'exchange';
  const known = (s: Side, ios: Io[]) => (!!s.entity && s.cat !== 'exchange') || ios.some((x) => x[0] && rich.has(x[0]));
  const kind: Kind = fx && tx ? 'internal' : fx ? 'outflow' : tx ? 'inflow' : known(f, p.ins) && known(t, p.outs) ? 'whale' : 'unknown';
  return {
    txid: p.raw.txid,
    height: p.raw.height,
    time: p.raw.time,
    amount: p.amount,
    to_value: t.entity ? t.value : p.amount,
    fee: p.raw.fee,
    usd: price ? Math.round((p.amount / LITOSHI) * price * 100) / 100 : null,
    kind,
    from_addr: f.addr,
    from_entity: f.entity,
    from_name: f.name,
    from_cat: f.cat,
    to_addr: t.addr,
    to_entity: t.entity,
    to_name: t.name,
    to_cat: t.cat,
    n_in: p.n_in,
    n_out: p.n_out,
    io: JSON.stringify({ i: p.ins.slice(0, IO_KEEP), o: p.outs.slice(0, IO_KEEP) }),
  };
}

async function richSet(db: D1Database, addrs: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const uniq = [...new Set(addrs)];
  for (let i = 0; i < uniq.length; i += 90) {
    const chunk = uniq.slice(i, i + 90);
    const { results } = await db.prepare(`SELECT address FROM rich_list WHERE address IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all<{ address: string }>();
    for (const r of results) out.add(r.address);
  }
  return out;
}

async function priceNow(db: D1Database): Promise<number> {
  return (await kvGet<{ price_usd: number }>(db, 'stats'))?.v.price_usd ?? 0;
}

async function analyze(db: D1Database, preps: Prepped[]): Promise<WhaleRow[]> {
  if (!preps.length) return [];
  const addrs: string[] = [];
  for (const p of preps) for (const [a] of [...p.ins.slice(0, IO_KEEP), ...p.outs.slice(0, IO_KEEP)]) if (a) addrs.push(a);
  const [labels, rich, price] = await Promise.all([labelsFor(db, addrs), richSet(db, addrs), priceNow(db)]);
  return preps.map((p) => classify({ ...p, ins: p.ins.slice(0, IO_KEEP), outs: p.outs.slice(0, IO_KEEP) }, labels, rich, price));
}

const COLS = ['txid', 'height', 'time', 'amount', 'to_value', 'fee', 'usd', 'kind', 'from_addr', 'from_entity', 'from_name', 'from_cat', 'to_addr', 'to_entity', 'to_name', 'to_cat', 'n_in', 'n_out', 'io'] as const;

async function store(db: D1Database, rows: WhaleRow[]) {
  if (!rows.length) return;
  const st = db.prepare(`INSERT OR REPLACE INTO whale_tx (${COLS.join(', ')}) VALUES (${COLS.map(() => '?').join(', ')})`);
  await db.batch(rows.map((r) => st.bind(...COLS.map((k) => r[k]))));
}

// ---------- block scans (Litecoin via litecoinspace, any coin via Blockbook) ----------

type Spend = { n: number };
type ScanState = { head: number; tail: number; floor: number };
interface BlockSource {
  tip(spend: Spend): Promise<number>;
  /** Whale candidates of one block, or null when the budget cannot cover the block. */
  block(height: number, dir: 1 | -1, spend: Spend, budget: number): Promise<RawTx[] | null>;
}

function esploraSource(min: number): BlockSource {
  const hashes = new Map<number, { id: string; ts: number }>();
  let tip = 0;
  return {
    async tip(spend) {
      spend.n++;
      tip = await chain.tipHeight();
      return tip;
    },
    async block(h, dir, spend, budget) {
      if (!hashes.has(h)) {
        // /v1/blocks/{h} lists 15 blocks from h downward: aim the window along the scan direction.
        if (spend.n + 1 >= budget) return null;
        spend.n++;
        const top = dir > 0 ? Math.min(h + 14, tip || h) : h;
        for (const b of await chain.blocks(top)) hashes.set(b.height, { id: b.id, ts: b.timestamp });
      }
      const b = hashes.get(h);
      if (!b) throw new Error(`no hash for block ${h}`);
      if (spend.n + 1 > budget) return null;
      spend.n++;
      const sum = await space.blockSummary(b.id);
      // fee 0 = coinbase or the MWEB HogEx; output totals include change, so this is a superset.
      const cands = sum.filter((s) => s.fee > 0 && s.value >= min);
      if (spend.n + cands.length > budget) return null;
      const out: RawTx[] = [];
      for (const c of cands) {
        spend.n++;
        const r = fromTx(await chain.tx(c.txid), h, b.ts);
        if (r) out.push(r);
      }
      return out;
    },
  };
}

function blockbookSource(env: Env, base: string): BlockSource {
  const url = base.replace(/\/$/, '');
  const headers = { 'user-agent': 'scryptscan/1.0', accept: 'application/json', ...accessHeaders(env) };
  const get = async <T>(path: string): Promise<T> => {
    const res = await tfetch(url + path, { headers, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`blockbook ${res.status} for ${path}`);
    return (await res.json()) as T;
  };
  return {
    async tip(spend) {
      spend.n++;
      return (await get<{ blockbook: { bestHeight: number } }>('/api/')).blockbook.bestHeight;
    },
    async block(h, _dir, spend, budget) {
      const out: RawTx[] = [];
      for (let page = 1; ; page++) {
        if (spend.n + 1 > budget) return null;
        spend.n++;
        const b = await get<{ time?: number; totalPages?: number; txs?: BbTx[] }>(`/api/v2/block/${h}?page=${page}&pageSize=1000`);
        for (const t of b.txs ?? []) {
          const r = fromTx(mapBbTx(t), h, b.time ?? 0);
          if (r) out.push(r);
        }
        if (!b.totalPages || page >= b.totalPages) break;
      }
      return out;
    },
  };
}

async function scanBlocks(env: Env, src: BlockSource, budget: number) {
  const db = env.DB;
  const min = whaleMin() * LITOSHI;
  const spend: Spend = { n: 0 };
  const tip = await src.tip(spend);
  let st = (await kvGet<ScanState>(db, 'whales:scan'))?.v;
  if (!st || !st.head) st = { head: tip - 1, tail: tip, floor: tip - Math.round((BACKFILL_DAYS * 86400) / C.blockSeconds) };
  st.floor = Math.min(st.floor, historyFloor(tip));
  let blocks = 0;
  let found = 0;
  const run = async (h: number, dir: 1 | -1): Promise<boolean> => {
    const raws = await src.block(h, dir, spend, budget);
    if (!raws) return false;
    const preps = raws.map((r) => prep(r, min)).filter((p): p is Prepped => !!p);
    const rows = await analyze(db, preps);
    await store(db, rows);
    blocks++;
    found += rows.length;
    return true;
  };
  try {
    // New blocks first, oldest first, so head only moves over fully scanned heights.
    while (st.head < tip && (await run(st.head + 1, 1))) st.head++;
    // Then backfill toward the floor with what is left.
    while (st.tail > st.floor && (await run(st.tail - 1, -1))) st.tail--;
  } catch (e) {
    console.warn('whale scan stopped', String(e).slice(0, 200));
  }
  await kvSet(db, 'whales:scan', st);
  return { source: 'blocks', tip, ...st, blocks, found, calls: spend.n };
}

/** Lowest height the backfill should reach for HISTORY_DAYS of coverage. */
const historyFloor = (tip: number) => tip - Math.round((HISTORY_DAYS * 86400) / C.blockSeconds);

// ---------- Dogecoin via Blockchair ----------

const BC = 'https://api.blockchair.com/dogecoin';
interface BcIo { recipient: string; value: number; type: string }
interface BcTxFull {
  transaction: { block_id: number; hash: string; time: string; is_coinbase: boolean; fee: number };
  inputs: BcIo[];
  outputs: BcIo[];
}
const bcTime = (s: string) => Math.floor(Date.parse(s.replace(' ', 'T') + 'Z') / 1000);

async function bcGet<T>(env: Env, path: string): Promise<{ data: T; context: { state?: number } }> {
  const key = env.BLOCKCHAIR_KEY ? `${path.includes('?') ? '&' : '?'}key=${env.BLOCKCHAIR_KEY}` : '';
  const res = await tfetch(BC + path + key, { headers: { 'user-agent': 'scryptscan/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`blockchair ${res.status}`);
  return (await res.json()) as { data: T; context: { state?: number } };
}

async function scanBlockchair(env: Env) {
  const db = env.DB;
  const min = whaleMin() * LITOSHI;
  let st = (await kvGet<ScanState>(db, 'whales:scan'))?.v;
  let calls = 1;
  const q = (from: number) => `/transactions?q=block_id(${from}..),output_total(${min}..)&s=id(asc)&limit=${BC_LIST}`;
  const init = (tip: number): ScanState => {
    const floor = tip - Math.round((BACKFILL_DAYS * 86400) / C.blockSeconds);
    return { head: floor - 1, tail: floor, floor };
  };
  // First run: start from the tip we already know (network stats), or ask Blockchair for it.
  const known = st?.head ? 0 : (await kvGet<{ height: number }>(db, 'stats'))?.v.height ?? 0;
  if (!st?.head && known) st = init(known);
  let list = await bcGet<{ hash: string; block_id: number }[]>(env, q(st?.head ? st.head + 1 : 1e12));
  const tip = list.context.state ?? 0;
  if (!tip) throw new Error('blockchair: no chain state');
  if (!st?.head) {
    st = init(tip);
    calls++;
    list = await bcGet(env, q(st.head + 1));
  }
  const rows = (list.data ?? []).filter((r) => r.block_id > st!.head && r.block_id <= tip);
  // A full page may cut the last block short: only claim blocks before the last one seen.
  let upTo = rows.length >= BC_LIST ? Math.max(rows[rows.length - 1].block_id - 1, rows[0].block_id) : tip;
  let take = rows.filter((r) => r.block_id <= upTo);
  const cap = DOGE_DETAIL_CALLS * 10;
  if (take.length > cap) {
    // Not enough detail calls for all of them: stop at a block boundary.
    const cut = take[cap].block_id;
    const before = take.filter((r) => r.block_id < cut);
    if (before.length) (take = before), (upTo = cut - 1);
    else (take = take.slice(0, cap)), (upTo = cut); // one block with more than cap: keep the largest share we can
  }
  const preps: Prepped[] = [];
  for (let i = 0; i < take.length; i += 10) {
    const hs = take.slice(i, i + 10).map((r) => r.hash);
    calls++;
    const d = await bcGet<Record<string, BcTxFull>>(env, `/dashboards/transactions/${hs.join(',')}`);
    for (const h of hs) {
      const t = d.data?.[h];
      if (!t || t.transaction.is_coinbase) continue;
      const okAddr = (o: BcIo) => (o.type === 'nulldata' || !o.recipient || o.recipient.startsWith('d-') ? null : o.recipient);
      const p = prep(
        {
          txid: h,
          height: t.transaction.block_id,
          time: bcTime(t.transaction.time),
          fee: t.transaction.fee,
          ins: t.inputs.map((x) => [okAddr(x), x.value]),
          outs: t.outputs.map((x) => [okAddr(x), x.value]),
        },
        min,
      );
      if (p) preps.push(p);
    }
  }
  const out = await analyze(db, preps);
  await store(db, out);
  st.head = Math.max(st.head, upTo);
  // Backfill: once the head is caught up, walk the tail down toward HISTORY_DAYS (one page per hour
  // so the history costs no more than the live feed).
  st.floor = Math.min(st.floor, historyFloor(tip));
  let back = 0;
  if (rows.length < BC_LIST && st.tail > st.floor && new Date().getUTCMinutes() < 30) {
    try {
      const r = await backfillBlockchair(env, st, min);
      calls += r.calls;
      back = r.found;
    } catch (e) {
      console.warn('whale backfill stopped', String(e).slice(0, 200));
    }
  }
  await kvSet(db, 'whales:scan', st);
  return { source: 'blockchair', tip, ...st, candidates: take.length, found: out.length, backfilled: back, calls };
}

/** One backward page below the tail (newest first), stopping at a block boundary. Moves st.tail. */
async function backfillBlockchair(env: Env, st: ScanState, min: number): Promise<{ found: number; calls: number }> {
  let calls = 1;
  const list = await bcGet<{ hash: string; block_id: number }[]>(env, `/transactions?q=block_id(${st.floor}..${st.tail - 1}),output_total(${min}..)&s=id(desc)&limit=${BC_LIST}`);
  const rows = (list.data ?? []).filter((r) => r.block_id < st.tail && r.block_id >= st.floor);
  if (!rows.length) {
    st.tail = st.floor;
    return { found: 0, calls };
  }
  // A full page may cut its lowest block short: only claim blocks above it.
  let downTo = rows.length >= BC_LIST ? Math.min(rows[rows.length - 1].block_id + 1, rows[0].block_id) : st.floor;
  let take = rows.filter((r) => r.block_id >= downTo);
  const cap = DOGE_DETAIL_CALLS * 10;
  if (take.length > cap) {
    const cut = take[cap].block_id;
    const above = take.filter((r) => r.block_id > cut);
    if (above.length) (take = above), (downTo = cut + 1);
    else (take = take.slice(0, cap)), (downTo = cut);
  }
  const preps: Prepped[] = [];
  for (let i = 0; i < take.length; i += 10) {
    const hs = take.slice(i, i + 10).map((r) => r.hash);
    calls++;
    const d = await bcGet<Record<string, BcTxFull>>(env, `/dashboards/transactions/${hs.join(',')}`);
    for (const h of hs) {
      const t = d.data?.[h];
      if (!t || t.transaction.is_coinbase) continue;
      const okAddr = (o: BcIo) => (o.type === 'nulldata' || !o.recipient || o.recipient.startsWith('d-') ? null : o.recipient);
      const p = prep({ txid: h, height: t.transaction.block_id, time: bcTime(t.transaction.time), fee: t.transaction.fee, ins: t.inputs.map((x) => [okAddr(x), x.value]), outs: t.outputs.map((x) => [okAddr(x), x.value]) }, min);
      if (p) preps.push(p);
    }
  }
  const out = await analyze(env.DB, preps);
  await store(env.DB, out);
  st.tail = Math.max(st.floor, downTo);
  return { found: out.length, calls };
}

// ---------- entry points ----------

/** One bounded scan step for the active coin. */
export async function scanWhales(env: Env) {
  const bb = C.id === 'ltc' ? env.BLOCKBOOK_LTC : env.BLOCKBOOK_DOGE;
  if (bb) return scanBlocks(env, blockbookSource(env, bb), BB_BLOCKS);
  if (C.id === 'ltc') return scanBlocks(env, esploraSource(whaleMin() * LITOSHI), LTC_BUDGET);
  return scanBlockchair(env);
}

/**
 * Should this 5-minute tick scan? Dogecoin on keyless Blockchair scans every 30 minutes: a list
 * query costs about 8 of the ~1,440 daily request points, which the Dogecoin pages share.
 */
export function whaleScanDue(env: Env, minute = new Date().getUTCMinutes()): boolean {
  if (C.id === 'ltc' || env.BLOCKBOOK_DOGE || env.BLOCKCHAIR_KEY) return true;
  return minute % 30 < 5;
}

/** Re-resolve stored rows that touch addresses whose labels changed since the last pass. */
export async function relabelWhales(env: Env): Promise<{ addresses: number; rows: number; changed: number }> {
  const db = env.DB;
  const since = (await kvGet<number>(db, 'whales:relabel'))?.v ?? now();
  const t = now();
  const { results: changedAddrs } = await db
    .prepare('SELECT DISTINCT address FROM labels WHERE updated_at >= ? ORDER BY updated_at LIMIT 50')
    .bind(since)
    .all<{ address: string }>();
  let rows: WhaleRow[] = [];
  for (const { address } of changedAddrs) {
    const { results } = await db.prepare('SELECT * FROM whale_tx WHERE instr(io, ?) > 0 LIMIT 200').bind(`"${address}"`).all<WhaleRow>();
    rows.push(...results);
  }
  const seen = new Set<string>();
  rows = rows.filter((r) => (seen.has(r.txid) ? false : (seen.add(r.txid), true)));
  let changed = 0;
  if (rows.length) {
    const preps: Prepped[] = rows.map((r) => {
      const io = JSON.parse(r.io) as { i: Io[]; o: Io[] };
      return { raw: r, ins: io.i, outs: io.o, amount: r.amount, n_in: r.n_in, n_out: r.n_out };
    });
    const fresh = await analyze(db, preps);
    const upd = fresh
      .map((f, i) => ({ ...f, usd: rows[i].usd }))
      .filter((f, i) => f.kind !== rows[i].kind || f.from_entity !== rows[i].from_entity || f.to_entity !== rows[i].to_entity || f.from_name !== rows[i].from_name || f.to_name !== rows[i].to_name);
    changed = upd.length;
    await store(db, upd);
  }
  // Only move the mark forward when this pass saw every changed address.
  await kvSet(db, 'whales:relabel', changedAddrs.length < 50 ? t : since);
  return { addresses: changedAddrs.length, rows: rows.length, changed };
}

export async function pruneWhales(env: Env) {
  await env.DB.prepare('DELETE FROM whale_tx WHERE time < ?').bind(now() - KEEP_DAYS * 86400).run();
}

// ---------- queries ----------

export interface WhaleQuery {
  kind?: Kind;
  min?: number; // whole coins
  entity?: string;
  limit: number;
  offset?: number;
  before?: number; // unix seconds, exclusive
}

function where(q: Omit<WhaleQuery, 'limit' | 'offset'>): { sql: string; binds: unknown[] } {
  const w: string[] = [];
  const binds: unknown[] = [];
  if (q.kind) w.push('kind = ?'), binds.push(q.kind);
  if (q.min && q.min > whaleMin()) w.push('amount >= ?'), binds.push(q.min * LITOSHI);
  if (q.entity) w.push('(from_entity = ? OR to_entity = ?)'), binds.push(q.entity, q.entity);
  if (q.before) w.push('time < ?'), binds.push(q.before);
  return { sql: w.length ? 'WHERE ' + w.join(' AND ') : '', binds };
}

export async function listWhales(db: D1Database, q: WhaleQuery): Promise<WhaleRow[]> {
  const { sql, binds } = where(q);
  const { results } = await db.prepare(`SELECT * FROM whale_tx ${sql} ORDER BY time DESC, amount DESC LIMIT ? OFFSET ?`).bind(...binds, q.limit, q.offset ?? 0).all<WhaleRow>();
  return results;
}

export async function countWhales(db: D1Database, q: Omit<WhaleQuery, 'limit' | 'offset'>): Promise<number> {
  const { sql, binds } = where(q);
  return (await db.prepare(`SELECT COUNT(*) AS n FROM whale_tx ${sql}`).bind(...binds).first<{ n: number }>())?.n ?? 0;
}

export async function whaleCoverage(db: D1Database) {
  const [st, r] = await Promise.all([
    kvGet<ScanState>(db, 'whales:scan'),
    db.prepare('SELECT MIN(time) AS t0, MAX(time) AS t1, COUNT(*) AS n FROM whale_tx').first<{ t0: number | null; t1: number | null; n: number }>(),
  ]);
  return { state: st?.v ?? null, scanned_at: st?.updated_at ?? null, from: r?.t0 ?? null, to: r?.t1 ?? null, n: r?.n ?? 0 };
}

export const FLOW_RANGES = ['24h', '7d', '30d'] as const;
export type FlowRange = (typeof FLOW_RANGES)[number];
export const pickFlowRange = (r: string | undefined): FlowRange => (FLOW_RANGES.includes(r as FlowRange) ? (r as FlowRange) : '7d');
const RANGE_S: Record<FlowRange, { span: number; bucket: number }> = {
  '24h': { span: 86400, bucket: 3600 },
  '7d': { span: 7 * 86400, bucket: 86400 },
  '30d': { span: 30 * 86400, bucket: 86400 },
};

// Value that entered an exchange from outside that same exchange, and value that left one.
const IN_V = `CASE WHEN to_cat = 'exchange' AND (from_entity IS NULL OR from_entity != to_entity) THEN to_value ELSE 0 END`;
const OUT_V = `CASE WHEN from_cat = 'exchange' AND (to_entity IS NULL OR to_entity != from_entity) THEN amount ELSE 0 END`;

export interface FlowEntity {
  entity: string;
  name: string;
  inflow: number;
  outflow: number;
  n_in: number;
  n_out: number;
}
export interface Flows {
  range: FlowRange;
  since: number;
  bucket: number;
  inflow: number;
  outflow: number;
  n: number;
  /** Earliest time the scanner has covered (null = nothing scanned yet). Buckets before it are unknown, not zero. */
  coveredFrom: number | null;
  buckets: { t: number; inflow: number; outflow: number; n: number; scanned: boolean }[];
  entities: FlowEntity[];
}

/** Clean entity display name from a label ("Binance reserve wallet" -> "Binance"). */
export function entityName(name: string | null, entity: string | null): string {
  const n = (name ?? '').replace(/\s*\(.*\)$/, '').replace(/\s+(reserve|cold|hot|deposit|withdrawal|main)?\s*wallet.*$/i, '').trim();
  return n || (entity ? entity.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()) : 'Unknown');
}

export async function exchangeFlows(db: D1Database, range: FlowRange): Promise<Flows> {
  const { span, bucket } = RANGE_S[range];
  const t = now();
  // Whole buckets: the window starts at a bucket edge so the first bar is not a partial one.
  const since = Math.floor((t - span) / bucket) * bucket + bucket;
  const [tot, bk, ins, outs, cov] = await Promise.all([
    db.prepare(`SELECT TOTAL(${IN_V}) AS i, TOTAL(${OUT_V}) AS o, COUNT(*) AS n FROM whale_tx WHERE time >= ? AND (${IN_V} > 0 OR ${OUT_V} > 0)`).bind(since).first<{ i: number; o: number; n: number }>(),
    db
      .prepare(`SELECT CAST(time / ? AS INTEGER) * ? AS t, TOTAL(${IN_V}) AS i, TOTAL(${OUT_V}) AS o, COUNT(*) AS n FROM whale_tx WHERE time >= ? AND (${IN_V} > 0 OR ${OUT_V} > 0) GROUP BY 1 ORDER BY 1`)
      .bind(bucket, bucket, since)
      .all<{ t: number; i: number; o: number; n: number }>(),
    db
      .prepare(`SELECT to_entity AS e, MAX(to_name) AS name, TOTAL(to_value) AS v, COUNT(*) AS n FROM whale_tx WHERE time >= ? AND to_cat = 'exchange' AND (from_entity IS NULL OR from_entity != to_entity) GROUP BY to_entity`)
      .bind(since)
      .all<{ e: string; name: string; v: number; n: number }>(),
    db
      .prepare(`SELECT from_entity AS e, MAX(from_name) AS name, TOTAL(amount) AS v, COUNT(*) AS n FROM whale_tx WHERE time >= ? AND from_cat = 'exchange' AND (to_entity IS NULL OR to_entity != from_entity) GROUP BY from_entity`)
      .bind(since)
      .all<{ e: string; name: string; v: number; n: number }>(),
    coveredFrom(db),
  ]);
  const ents = new Map<string, FlowEntity>();
  const get = (e: string, name: string) => {
    let x = ents.get(e);
    if (!x) ents.set(e, (x = { entity: e, name: entityName(name, e), inflow: 0, outflow: 0, n_in: 0, n_out: 0 }));
    return x;
  };
  for (const r of ins.results) Object.assign(get(r.e, r.name), { inflow: r.v, n_in: r.n });
  for (const r of outs.results) Object.assign(get(r.e, r.name), { outflow: r.v, n_out: r.n });
  // Every bucket in the window, empty ones included, so the bars line up with time.
  const have = new Map(bk.results.map((r) => [r.t, r]));
  const buckets: Flows['buckets'] = [];
  for (let b = since; b <= t; b += bucket) {
    const r = have.get(b);
    buckets.push({ t: b, inflow: r?.i ?? 0, outflow: r?.o ?? 0, n: r?.n ?? 0, scanned: cov !== null && b + bucket > cov });
  }
  return {
    range,
    since,
    bucket,
    inflow: tot?.i ?? 0,
    outflow: tot?.o ?? 0,
    n: tot?.n ?? 0,
    coveredFrom: cov,
    buckets,
    entities: [...ents.values()].sort((a, b) => b.inflow + b.outflow - (a.inflow + a.outflow)),
  };
}

/**
 * Earliest time the scanner has covered, approximated by the oldest stored transfer (the scan
 * state keeps heights, not times). Days before it are unscanned, not quiet.
 */
export async function coveredFrom(db: D1Database): Promise<number | null> {
  const r = await db.prepare('SELECT MIN(time) AS t FROM whale_tx').first<{ t: number | null }>().catch(() => null);
  return r?.t ?? null;
}

// ---------- daily archive ----------

export interface WhaleDay {
  day: string; // YYYY-MM-DD
  n: number;
  amount: number; // base units
  usd: number | null;
  inflow: number;
  outflow: number;
  top: number; // largest single transfer, base units
}

/** One row per UTC day that has stored transfers, newest first. */
export async function whaleDays(db: D1Database, limit = 120): Promise<WhaleDay[]> {
  const { results } = await db
    .prepare(
      `SELECT strftime('%Y-%m-%d', time, 'unixepoch') AS day, COUNT(*) AS n, TOTAL(amount) AS amount, TOTAL(usd) AS usd,
         TOTAL(${IN_V}) AS inflow, TOTAL(${OUT_V}) AS outflow, MAX(amount) AS top
       FROM whale_tx GROUP BY 1 ORDER BY 1 DESC LIMIT ?`,
    )
    .bind(limit)
    .all<WhaleDay>();
  return results;
}

/** Every stored transfer on one UTC day, largest first. */
export async function whalesOnDay(db: D1Database, d: string, limit = 500): Promise<WhaleRow[]> {
  const t0 = Date.parse(d + 'T00:00:00Z') / 1000;
  const { results } = await db.prepare('SELECT * FROM whale_tx WHERE time >= ? AND time < ? ORDER BY amount DESC LIMIT ?').bind(t0, t0 + 86400, limit).all<WhaleRow>();
  return results;
}

/** Daily exchange inflow / outflow for one entity over the last `days` (for entity pages). */
export async function entityFlows(db: D1Database, entity: string, days = 30): Promise<{ t: number; inflow: number; outflow: number; n: number }[]> {
  const since = Math.floor(now() / 86400) * 86400 - (days - 1) * 86400;
  const { results } = await db
    .prepare(
      `SELECT CAST(time / 86400 AS INTEGER) * 86400 AS t,
         TOTAL(CASE WHEN to_entity = ?1 AND (from_entity IS NULL OR from_entity != ?1) THEN to_value ELSE 0 END) AS inflow,
         TOTAL(CASE WHEN from_entity = ?1 AND (to_entity IS NULL OR to_entity != ?1) THEN amount ELSE 0 END) AS outflow,
         COUNT(*) AS n
       FROM whale_tx WHERE time >= ?2 AND (from_entity = ?1 OR to_entity = ?1) GROUP BY 1 ORDER BY 1`,
    )
    .bind(entity, since)
    .all<{ t: number; inflow: number; outflow: number; n: number }>();
  const have = new Map(results.map((r) => [r.t, r]));
  const out: { t: number; inflow: number; outflow: number; n: number }[] = [];
  for (let t = since; t <= now(); t += 86400) out.push(have.get(t) ?? { t, inflow: 0, outflow: 0, n: 0 });
  return out;
}
