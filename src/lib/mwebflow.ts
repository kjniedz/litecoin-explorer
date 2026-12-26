// Indexes MWEB peg-ins and peg-outs into mweb_flow so the explorer can show which public
// addresses move coins into and out of MWEB. Runs a bounded number of upstream calls per cron
// tick: new blocks first, then a backfill toward a fixed floor (30 days at the first run).
import type { Env } from './types';
import { chain } from './chain';
import { kvGet, kvSet } from './kv';
import { mweb, type MwebBlockDetail, type MwebBlockRow } from './mweb';

type IdxState = { head: number; tail: number; floor: number };
const BACKFILL_BLOCKS = 30 * 576; // ~30 days of 150 s blocks

export interface Flow {
  height: number;
  time: number;
  kind: 'in' | 'out';
  txid: string;
  vout: number;
  address: string | null;
  value: number;
  kernel: string | null;
}

async function flowsOf(b: MwebBlockDetail, spend: { n: number }): Promise<Flow[]> {
  const out: Flow[] = [];
  const height = b.canonicalHeight;
  const time = b.time;
  const kernels = b.mweb?.kernels ?? [];
  const funders = new Map<string, string | null>();
  for (const p of b.canonicalPegins ?? []) {
    if (!funders.has(p.sourceTxHash)) {
      let addr: string | null = null;
      try {
        spend.n++;
        const tx = await chain.tx(p.sourceTxHash);
        // Largest funding input: the wallet that paid into MWEB.
        let best = -1;
        for (const i of tx.vin)
          if (i.prevout?.scriptpubkey_address && i.prevout.value > best) {
            best = i.prevout.value;
            addr = i.prevout.scriptpubkey_address;
          }
      } catch {}
      funders.set(p.sourceTxHash, addr);
    }
    out.push({ height, time, kind: 'in', txid: p.sourceTxHash, vout: p.sourceVoutIndex, address: funders.get(p.sourceTxHash) ?? null, value: p.value, kernel: p.kernelId });
  }
  const hog = b.hogEx;
  for (const o of hog?.pegoutOutputs ?? []) {
    const mk = (o as { matchedKernel?: { kernelIdx: number } }).matchedKernel;
    out.push({
      height,
      time,
      kind: 'out',
      txid: hog!.txHash,
      vout: o.hogexVoutIndex,
      address: o.addresses?.[0] ?? null,
      value: o.value,
      kernel: mk ? kernels[mk.kernelIdx]?.kernelId ?? null : null,
    });
  }
  return out;
}

const active = (r: MwebBlockRow) => r.pegin_count + r.pegout_count > 0;

export async function indexMweb(env: Env, budget = 50): Promise<{ head: number; tail: number; floor: number; blocks: number; flows: number; calls: number }> {
  const db = env.DB;
  const spend = { n: 0 };
  let st = (await kvGet<IdxState>(db, 'mweb:idx'))?.v;
  if (!st) {
    spend.n++;
    const latest = await mweb.blocks(undefined, 1, undefined, 0);
    const h = latest.items[0]?.block_height;
    if (!h) throw new Error('mweb index: no blocks');
    st = { head: h - 1, tail: h, floor: h - BACKFILL_BLOCKS };
  }
  const ins = db.prepare('INSERT OR IGNORE INTO mweb_flow (height, time, kind, txid, vout, address, value, kernel) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  let blocks = 0;
  let flows = 0;

  const take = async (r: MwebBlockRow): Promise<boolean> => {
    if (!active(r)) return true;
    if (spend.n + 1 + r.pegin_count > budget) return false;
    spend.n++;
    const b = await mweb.block(r.block_hash);
    const fs = await flowsOf(b, spend);
    if (fs.length) await db.batch(fs.map((f) => ins.bind(f.height, f.time, f.kind, f.txid, f.vout, f.address, f.value, f.kernel)));
    blocks++;
    flows += fs.length;
    return true;
  };

  // New blocks, oldest first, so head only moves over fully indexed heights.
  try {
    spend.n++;
    const fwd = await mweb.blocks(st.head + 101, 100, undefined, 0);
    const rows = fwd.items.filter((r) => r.block_height > st!.head).sort((a, b) => a.block_height - b.block_height);
    for (const r of rows) {
      if (r.block_height !== st.head + 1) break; // replica gap: retry next tick
      if (!(await take(r))) break;
      st.head = r.block_height;
    }
  } catch (e) {
    console.warn('mweb forward failed', String(e));
  }

  // Backfill, newest first, down to the floor.
  while (st.tail > st.floor && spend.n < budget - 2) {
    let rows: MwebBlockRow[];
    try {
      spend.n++;
      rows = (await mweb.blocks(st.tail, 100)).items.filter((r) => r.block_height < st!.tail);
    } catch (e) {
      console.warn('mweb backfill failed', String(e));
      break;
    }
    if (!rows.length) break;
    let stop = false;
    for (const r of rows) {
      // Past the floor, or a gap from a lagging replica (retry next tick).
      if (r.block_height < st.floor || r.block_height !== st.tail - 1) {
        stop = true;
        break;
      }
      try {
        if (!(await take(r))) {
          stop = true;
          break;
        }
      } catch (e) {
        console.warn('mweb block failed', r.block_height, String(e));
        stop = true;
        break;
      }
      st.tail = r.block_height;
    }
    if (stop) break;
  }
  await kvSet(db, 'mweb:idx', st);
  return { ...st, blocks, flows, calls: spend.n };
}

// ---------- queries ----------

export async function flowsForAddresses(db: D1Database, addrs: string[], limit = 25) {
  if (!addrs.length) return { rows: [] as Flow[], totals: { in_n: 0, in_v: 0, out_n: 0, out_v: 0 } };
  const ph = addrs.map(() => '?').join(',');
  const [rows, totals] = await Promise.all([
    db.prepare(`SELECT * FROM mweb_flow WHERE address IN (${ph}) ORDER BY height DESC LIMIT ?`).bind(...addrs, limit).all<Flow>(),
    db
      .prepare(
        `SELECT COALESCE(SUM(kind = 'in'), 0) AS in_n, COALESCE(TOTAL(CASE WHEN kind = 'in' THEN value END), 0) AS in_v,
                COALESCE(SUM(kind = 'out'), 0) AS out_n, COALESCE(TOTAL(CASE WHEN kind = 'out' THEN value END), 0) AS out_v
         FROM mweb_flow WHERE address IN (${ph})`,
      )
      .bind(...addrs)
      .first<{ in_n: number; in_v: number; out_n: number; out_v: number }>(),
  ]);
  return { rows: rows.results, totals: totals ?? { in_n: 0, in_v: 0, out_n: 0, out_v: 0 } };
}

export async function flowCoverage(db: D1Database) {
  const st = (await kvGet<IdxState>(db, 'mweb:idx'))?.v ?? null;
  const r = await db.prepare('SELECT MIN(time) AS t0, MAX(time) AS t1, COUNT(*) AS n FROM mweb_flow').first<{ t0: number | null; t1: number | null; n: number }>();
  return { state: st, from: r?.t0 ?? null, to: r?.t1 ?? null, n: r?.n ?? 0 };
}

/** Biggest counterparties of MWEB since `since`: who pegs in the most, who receives the most peg-outs. */
export async function topCounterparties(db: D1Database, kind: 'in' | 'out', since: number, limit = 15) {
  const { results } = await db
    .prepare(
      `SELECT address, COUNT(*) AS n, TOTAL(value) AS v, MAX(time) AS last FROM mweb_flow
       WHERE kind = ? AND time >= ? AND address IS NOT NULL GROUP BY address ORDER BY v DESC LIMIT ?`,
    )
    .bind(kind, since, limit)
    .all<{ address: string; n: number; v: number; last: number }>();
  return results;
}

export async function largestFlows(db: D1Database, since: number, limit = 12) {
  const { results } = await db.prepare('SELECT * FROM mweb_flow WHERE time >= ? ORDER BY value DESC LIMIT ?').bind(since, limit).all<Flow>();
  return results;
}
