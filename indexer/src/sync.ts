import type pg from 'pg';
import type { CoinConfig } from './config.ts';
import { Blockbook, type BBBlock } from './blockbook.ts';
import { sch, getTip, getBlockHash, rankIndexSql, RANK_INDEX, type Tip } from './db.ts';
import { buildBatch, collectScriptOutputs, collectUnresolvedRefs, keyKind, outpoint, type Batch } from './parse.ts';
import { log } from './log.ts';
import { takeSnapshot, utcDay } from './analytics.ts';

const CHUNK = 20_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DeepReorgError extends Error {}

/** Yield blocks in height order while keeping up to `concurrency` fetches in flight. */
export async function* fetchBlocks(bb: Blockbook, from: number, to: number, concurrency: number, enrichScripts: boolean): AsyncGenerator<BBBlock> {
  const inflight = new Map<number, Promise<BBBlock>>();
  let next = from;
  const fill = () => {
    while (next <= to && inflight.size < concurrency) {
      const p = bb.block(next, { enrichScripts });
      p.catch(() => {}); // handled when awaited below
      inflight.set(next, p);
      next++;
    }
  };
  try {
    for (let h = from; h <= to; h++) {
      fill();
      const b = await inflight.get(h)!;
      inflight.delete(h);
      if (b.height !== h) throw new Error(`asked for block ${h}, got ${b.height}`);
      yield b;
    }
  } finally {
    inflight.clear();
  }
}

async function resolveRefs(client: pg.PoolClient, coin: CoinConfig, blocks: BBBlock[]): Promise<Map<string, string>> {
  const lookup = new Map<string, string>();
  const created = new Set(collectScriptOutputs(blocks, coin).map((s) => outpoint(s.txid, s.n)));
  const refs = collectUnresolvedRefs(blocks).filter((r) => !created.has(r));
  for (let i = 0; i < refs.length; i += CHUNK) {
    const part = refs.slice(i, i + CHUNK);
    const txids = part.map((r) => r.slice(0, r.lastIndexOf(':')));
    const ns = part.map((r) => Number(r.slice(r.lastIndexOf(':') + 1)));
    const res = await client.query(
      `SELECT s.txid, s.n, s.key FROM ${sch(coin)}.script_outputs s
       JOIN unnest($1::text[], $2::int[]) AS u(txid, n) ON s.txid = u.txid AND s.n = u.n`,
      [txids, ns],
    );
    for (const row of res.rows) lookup.set(outpoint(row.txid, row.n), row.key);
  }
  return lookup;
}

async function upsertBalances(client: pg.PoolClient, coin: CoinConfig, batch: Batch, undoHeight: number | null): Promise<void> {
  const s = sch(coin);
  const rows = [...batch.deltas.entries()];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    const a = part.map(([k]) => k);
    const kind = part.map(([k]) => keyKind(k));
    const d = part.map(([, v]) => v.delta.toString());
    const r = part.map(([, v]) => v.received.toString());
    const se = part.map(([, v]) => v.sent.toString());
    const c = part.map(([, v]) => v.txCount);
    const fh = part.map(([, v]) => v.firstHeight);
    const lh = part.map(([, v]) => v.lastHeight);
    const lo = part.map(([, v]) => v.lastOutHeight);
    if (undoHeight !== null) {
      await client.query(
        `INSERT INTO ${s}.block_deltas (height, address, delta, received, sent, tx_count, prev_exists, prev_first_height, prev_last_height, prev_last_out_height)
         SELECT $1, u.a, u.d, u.r, u.s, u.c, b.address IS NOT NULL, b.first_height, b.last_height, b.last_out_height
         FROM unnest($2::text[], $3::bigint[], $4::bigint[], $5::bigint[], $6::int[]) AS u(a, d, r, s, c)
         LEFT JOIN ${s}.balances b ON b.address = u.a`,
        [undoHeight, a, d, r, se, c],
      );
    }
    // A CHECK (balance >= 0) constraint cannot be used: Postgres checks it against the proposed
    // insert row (the raw negative delta) before ON CONFLICT resolution. Check the result instead.
    const neg = await client.query(
      `WITH up AS (INSERT INTO ${s}.balances AS b (address, kind, balance, received, sent, tx_count, first_height, last_height, last_out_height)
       SELECT * FROM unnest($1::text[], $2::smallint[], $3::bigint[], $4::bigint[], $5::bigint[], $6::int[], $7::int[], $8::int[], $9::int[])
       ON CONFLICT (address) DO UPDATE SET
         balance = b.balance + EXCLUDED.balance,
         received = b.received + EXCLUDED.received,
         sent = b.sent + EXCLUDED.sent,
         tx_count = b.tx_count + EXCLUDED.tx_count,
         first_height = LEAST(b.first_height, EXCLUDED.first_height),
         last_height = GREATEST(b.last_height, EXCLUDED.last_height),
         last_out_height = GREATEST(b.last_out_height, EXCLUDED.last_out_height)
       RETURNING b.address, b.balance, b.kind)
       SELECT address, balance::text FROM up WHERE balance < 0 AND kind < 2 LIMIT 5`,
      [a, kind, d, r, se, c, fh, lh, lo],
    );
    if (neg.rowCount) throw new Error(`negative balance after batch at ${batch.blocks[0].height}: ${JSON.stringify(neg.rows)} (data inconsistency, batch rolled back)`);
  }
}

/** Apply one batch atomically: balances, script outputs, block rows (the checkpoint). */
export async function applyBatch(pool: pg.Pool, coin: CoinConfig, blocks: BBBlock[], withUndo: boolean): Promise<Batch> {
  const s = sch(coin);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tip = await getTip(client, coin);
    const expectedFirst = tip ? tip.height + 1 : blocks[0].height;
    if (blocks[0].height !== expectedFirst) throw new Error(`batch starts at ${blocks[0].height}, expected ${expectedFirst}`);
    const lookup = await resolveRefs(client, coin, blocks);
    const batch = buildBatch(blocks, coin, lookup);
    if (batch.unresolvedSpends > 0) log('warn', 'addressless spends with unknown prevout bucketed as #nonstandard', { coin: coin.id, count: batch.unresolvedSpends, from: blocks[0].height });
    if (withUndo && blocks.length !== 1) throw new Error('undo batches must contain exactly one block');
    await upsertBalances(client, coin, batch, withUndo ? blocks[0].height : null);

    if (batch.scriptOutputs.length) {
      for (let i = 0; i < batch.scriptOutputs.length; i += CHUNK) {
        const p = batch.scriptOutputs.slice(i, i + CHUNK);
        await client.query(
          `INSERT INTO ${s}.script_outputs (txid, n, key, value, height)
           SELECT * FROM unnest($1::text[], $2::int[], $3::text[], $4::bigint[], $5::int[]) ON CONFLICT (txid, n) DO NOTHING`,
          [p.map((x) => x.txid), p.map((x) => x.n), p.map((x) => x.key), p.map((x) => x.value.toString()), p.map((x) => x.height)],
        );
      }
    }

    let supply = tip ? tip.supply : 0n;
    const supplies: string[] = [];
    for (const m of batch.blocks) {
      supply += m.supplyDelta;
      supplies.push(supply.toString());
    }
    await client.query(
      `INSERT INTO ${s}.blocks (height, hash, time, tx_count, supply, has_undo)
       SELECT u.h, decode(u.hash, 'hex'), u.t, u.c, u.s, $6 FROM unnest($1::int[], $2::text[], $3::bigint[], $4::int[], $5::bigint[]) AS u(h, hash, t, c, s)`,
      [batch.blocks.map((m) => m.height), batch.blocks.map((m) => m.hash), batch.blocks.map((m) => m.time), batch.blocks.map((m) => m.txCount), supplies, withUndo],
    );
    await client.query('COMMIT');
    return batch;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Undo the current tip block using its stored deltas. */
export async function undoTip(pool: pg.Pool, coin: CoinConfig): Promise<Tip | null> {
  const s = sch(coin);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(`SELECT height, has_undo FROM ${s}.blocks ORDER BY height DESC LIMIT 1 FOR UPDATE`);
    if (r.rowCount === 0) throw new Error('nothing to undo');
    const { height, has_undo } = r.rows[0];
    if (!has_undo) throw new DeepReorgError(`${coin.id}: reorg reaches block ${height}, which has no undo data (deeper than reorgDepth=${coin.reorgDepth}). Restore from a backup or resync.`);
    await client.query(
      `UPDATE ${s}.balances b SET
         balance = b.balance - d.delta, received = b.received - d.received, sent = b.sent - d.sent,
         tx_count = b.tx_count - d.tx_count, first_height = d.prev_first_height,
         last_height = d.prev_last_height, last_out_height = d.prev_last_out_height
       FROM ${s}.block_deltas d WHERE d.height = $1 AND d.address = b.address AND d.prev_exists`,
      [height],
    );
    await client.query(`DELETE FROM ${s}.balances b USING ${s}.block_deltas d WHERE d.height = $1 AND d.address = b.address AND NOT d.prev_exists`, [height]);
    await client.query(`DELETE FROM ${s}.block_deltas WHERE height = $1`, [height]);
    await client.query(`DELETE FROM ${s}.script_outputs WHERE height >= $1`, [height]);
    await client.query(`DELETE FROM ${s}.blocks WHERE height = $1`, [height]);
    await client.query('COMMIT');
    log('warn', 'reorg: undid block', { coin: coin.id, height });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return getTip(pool, coin);
}

async function pruneUndo(pool: pg.Pool, coin: CoinConfig, best: number): Promise<void> {
  const s = sch(coin);
  const keepFrom = best - coin.reorgDepth + 1;
  await pool.query(`DELETE FROM ${s}.block_deltas WHERE height < $1`, [keepFrom]);
  await pool.query(`UPDATE ${s}.blocks SET has_undo = false WHERE has_undo AND height < $1`, [keepFrom]);
}

async function setRankIndex(pool: pg.Pool, coin: CoinConfig, present: boolean): Promise<void> {
  const s = sch(coin);
  const flag = await pool.query(`SELECT 1 FROM ${s}.meta WHERE key = 'rank_index_dropped'`);
  const dropped = (flag.rowCount ?? 0) > 0;
  if (present && dropped) {
    log('info', 'rebuilding rank index', { coin: coin.id });
    const t = Date.now();
    await pool.query(rankIndexSql(s));
    await pool.query(`DELETE FROM ${s}.meta WHERE key = 'rank_index_dropped'`);
    await pool.query(`ANALYZE ${s}.balances`);
    log('info', 'rank index rebuilt', { coin: coin.id, seconds: (Date.now() - t) / 1000 });
  } else if (!present && !dropped) {
    log('info', 'dropping rank index for bulk sync', { coin: coin.id });
    await pool.query(`INSERT INTO ${s}.meta (key, value) VALUES ('rank_index_dropped', '1') ON CONFLICT (key) DO NOTHING`);
    await pool.query(`DROP INDEX IF EXISTS ${s}.${RANK_INDEX}`);
  }
}

export interface SyncOptions {
  /** Stop after reaching the Blockbook tip once (tests, one-shot runs). */
  once?: boolean;
  signal?: AbortSignal;
}

export class Syncer {
  coin: CoinConfig;
  pool: pg.Pool;
  bb: Blockbook;
  private progress = { t: Date.now(), blocks: 0, txs: 0, lastLog: Date.now() };

  constructor(pool: pg.Pool, coin: CoinConfig, bb?: Blockbook) {
    this.pool = pool;
    this.coin = coin;
    this.bb = bb ?? new Blockbook(coin.blockbook);
  }

  private report(height: number, best: number, blocks: number, txs: number, force = false): void {
    const p = this.progress;
    p.blocks += blocks;
    p.txs += txs;
    const now = Date.now();
    if (!force && now - p.lastLog < 10_000) return;
    const secs = (now - p.t) / 1000 || 1;
    const bps = p.blocks / secs;
    log('info', 'sync progress', {
      coin: this.coin.id,
      height,
      best,
      behind: best - height,
      blocks_per_sec: Number(bps.toFixed(1)),
      txs_per_sec: Number((p.txs / secs).toFixed(1)),
      eta_sec: bps > 0 ? Math.round((best - height) / bps) : null,
    });
    this.progress = { t: now, blocks: 0, txs: 0, lastLog: now };
  }

  /** One unit of work. Returns 'idle' when at the tip. */
  async step(): Promise<'idle' | 'progress'> {
    const coin = this.coin;
    const status = await this.bb.status();
    const best = status.blockbook.bestHeight;
    let tip = await getTip(this.pool, coin);

    if (tip) {
      if (tip.height > best) {
        await undoTip(this.pool, coin);
        return 'progress';
      }
      const bbHash = await this.bb.blockHash(tip.height);
      if (bbHash !== tip.hash) {
        log('warn', 'reorg detected at tip', { coin: coin.id, height: tip.height, ours: tip.hash, theirs: bbHash });
        await undoTip(this.pool, coin);
        return 'progress';
      }
    }
    const from = tip ? tip.height + 1 : 0;
    if (from > best) {
      await setRankIndex(this.pool, coin, true);
      if (coin.autoSnapshot && tip) {
        const day = utcDay(new Date());
        const r = await this.pool.query(`SELECT 1 FROM ${sch(coin)}.daily_stats WHERE day = $1`, [day]);
        if (r.rowCount === 0) await takeSnapshot(this.pool, coin, day);
      }
      return 'idle';
    }

    const windowStart = best - coin.reorgDepth + 1;
    const enrich = coin.mweb;
    if (from >= windowStart) {
      // Near tip: one block per transaction with undo data.
      await setRankIndex(this.pool, coin, true);
      const to = Math.min(best, from + 49);
      let prevHash = tip?.hash ?? null;
      for await (const b of fetchBlocks(this.bb, from, to, Math.min(coin.concurrency, 4), enrich)) {
        if (b.height > 0 && b.previousBlockHash !== prevHash) {
          log('warn', 'block does not connect to our tip, rechecking for reorg', { coin: coin.id, height: b.height });
          return 'progress';
        }
        const batch = await applyBatch(this.pool, coin, [b], true);
        prevHash = b.hash;
        this.report(b.height, best, 1, batch.txs, true);
      }
      await pruneUndo(this.pool, coin, best);
      return 'progress';
    }

    // Bulk: far from tip, aggregate many blocks per transaction, no undo data.
    if (coin.bulkIndexDropGap > 0 && best - from > coin.bulkIndexDropGap) await setRankIndex(this.pool, coin, false);
    const to = Math.min(windowStart - 1, from + coin.batchBlocks * 10 - 1);
    let pending: BBBlock[] = [];
    let pendingTxs = 0;
    let prevHash = tip?.hash ?? null;
    const flush = async () => {
      if (!pending.length) return;
      const batch = await applyBatch(this.pool, coin, pending, false);
      this.report(pending[pending.length - 1].height, best, pending.length, batch.txs);
      pending = [];
      pendingTxs = 0;
    };
    for await (const b of fetchBlocks(this.bb, from, to, coin.concurrency, enrich)) {
      if (b.height > 0 && b.previousBlockHash !== prevHash) {
        await flush();
        throw new Error(`chain linkage broken at ${b.height} during bulk sync (expected prev ${prevHash}, got ${b.previousBlockHash})`);
      }
      prevHash = b.hash;
      pending.push(b);
      pendingTxs += b.txs.length;
      if (pending.length >= coin.batchBlocks || pendingTxs >= coin.batchMaxTxs) await flush();
    }
    await flush();
    tip = await getTip(this.pool, coin);
    return 'progress';
  }

  async run(opts: SyncOptions = {}): Promise<void> {
    log('info', 'sync starting', { coin: this.coin.id, blockbook: this.coin.blockbook });
    let errors = 0;
    while (!opts.signal?.aborted) {
      try {
        const r = await this.step();
        errors = 0;
        if (r === 'idle') {
          if (opts.once) return;
          await sleep(this.coin.pollMs);
        }
      } catch (e) {
        if (e instanceof DeepReorgError) throw e;
        errors++;
        log('error', 'sync step failed', { coin: this.coin.id, err: String(e), stack: (e as Error).stack, errors });
        if (opts.once && errors > 3) throw e;
        await sleep(Math.min(60_000, 1000 * 2 ** Math.min(errors, 6)));
      }
    }
  }
}

export { getBlockHash };
