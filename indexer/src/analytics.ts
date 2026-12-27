import type pg from 'pg';
import { coinsToSats, satsToCoins, type CoinConfig } from './config.ts';
import { sch, getTip } from './db.ts';
import { OP_RETURN } from './parse.ts';
import { log } from './log.ts';

type Q = pg.Pool | pg.PoolClient;

export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** Ranked set: positive balance, real addresses and multisig scripts (kind < 2). Matches balances_rank_idx. */
export const RANKED = `balance > 0 AND kind < 2`;

export interface Band {
  label: string;
  min: string;
  max: string | null;
  addresses: number;
  balance: string;
  pct_addresses: number;
  pct_balance: number;
}

const pct = (part: bigint, whole: bigint) => (whole === 0n ? 0 : Number((part * 1_000_000n) / whole) / 10_000);

export async function distribution(q: Q, coin: CoinConfig): Promise<{ addresses_with_balance: number; total: string; bands: Band[] }> {
  const thresholds = coin.bands.map((b) => coinsToSats(b, coin.decimals));
  const r = await q.query(
    `SELECT width_bucket(balance, $1::bigint[]) AS b, count(*)::bigint AS n, sum(balance)::text AS total
     FROM ${sch(coin)}.balances WHERE ${RANKED} GROUP BY 1`,
    [thresholds.map(String)],
  );
  const byBucket = new Map<number, { n: bigint; total: bigint }>();
  for (const row of r.rows) byBucket.set(Number(row.b), { n: BigInt(row.n), total: BigInt(row.total) });
  let totalN = 0n;
  let totalV = 0n;
  for (const v of byBucket.values()) {
    totalN += v.n;
    totalV += v.total;
  }
  const bands: Band[] = [];
  const edges = ['0', ...coin.bands];
  for (let i = 0; i <= thresholds.length; i++) {
    const v = byBucket.get(i) ?? { n: 0n, total: 0n };
    const lo = edges[i];
    const hi = i < coin.bands.length ? coin.bands[i] : null;
    bands.push({
      label: hi ? `${lo}-${hi}` : `${lo}+`,
      min: lo,
      max: hi,
      addresses: Number(v.n),
      balance: satsToCoins(v.total, coin.decimals),
      pct_addresses: pct(v.n, totalN),
      pct_balance: pct(v.total, totalV),
    });
  }
  return { addresses_with_balance: Number(totalN), total: satsToCoins(totalV, coin.decimals), bands };
}

export async function aggregates(q: Q, coin: CoinConfig): Promise<Record<string, { balance: string; tx_count: number }>> {
  const r = await q.query(`SELECT address, balance::text, tx_count FROM ${sch(coin)}.balances WHERE kind = 2 AND address IN ('#op_return', '#nonstandard', '#mweb_hogaddr', '#mweb_pegin')`);
  const out: Record<string, { balance: string; tx_count: number }> = {};
  for (const row of r.rows) out[row.address] = { balance: satsToCoins(row.balance, coin.decimals), tx_count: row.tx_count };
  return out;
}

/** Circulating supply as indexed: sum of every balance except value burned to OP_RETURN. */
export async function supply(q: Q, coin: CoinConfig): Promise<{ height: number; total: bigint; opReturn: bigint; circulating: bigint } | null> {
  const tip = await getTip(q, coin);
  if (!tip) return null;
  const r = await q.query(`SELECT balance FROM ${sch(coin)}.balances WHERE address = $1`, [OP_RETURN]);
  const opReturn = r.rowCount ? BigInt(r.rows[0].balance) : 0n;
  return { height: tip.height, total: tip.supply, opReturn, circulating: tip.supply - opReturn };
}

export async function concentration(q: Q, coin: CoinConfig, circulating: bigint): Promise<Array<{ top: number; balance: string; pct: number }>> {
  const r = await q.query(
    `WITH t AS (SELECT balance, row_number() OVER (ORDER BY balance DESC, address) AS rn
                FROM (SELECT balance, address FROM ${sch(coin)}.balances WHERE ${RANKED} ORDER BY balance DESC, address LIMIT 10000) x)
     SELECT n, coalesce((SELECT sum(balance) FROM t WHERE rn <= n), 0)::text AS total FROM unnest(ARRAY[10, 100, 1000, 10000]) AS n`,
  );
  return r.rows.map((row) => ({ top: Number(row.n), balance: satsToCoins(row.total, coin.decimals), pct: pct(BigInt(row.total), circulating) }));
}

const YEAR = 365.25 * 86400;

/**
 * Dormancy. "dormant" uses coalesce(last_out_height, first_height): the last time the address
 * spent anything, or its first appearance if it never spent. Without a UTXO table this is an
 * address level approximation of coin age. "inactive" is stricter: no activity at all
 * (last_height) since the cutoff. Cutoffs are measured from the tip block time.
 */
export async function dormancy(q: Q, coin: CoinConfig): Promise<{ tip_height: number; tip_time: number; buckets: Array<Record<string, unknown>> } | null> {
  const tip = await getTip(q, coin);
  if (!tip) return null;
  const s = sch(coin);
  const buckets: Array<Record<string, unknown>> = [];
  for (const years of [1, 3, 5]) {
    const cutoffTime = Math.floor(tip.time - years * YEAR);
    const h = await q.query(`SELECT max(height) AS h FROM ${s}.blocks WHERE time <= $1`, [cutoffTime]);
    const cutoff: number | null = h.rows[0].h;
    if (cutoff === null) {
      buckets.push({ years, cutoff_height: null, cutoff_time: cutoffTime, dormant_addresses: 0, dormant_balance: '0', inactive_addresses: 0, inactive_balance: '0' });
      continue;
    }
    const r = await q.query(
      `SELECT count(*) FILTER (WHERE coalesce(last_out_height, first_height) <= $1)::bigint AS dn,
              coalesce(sum(balance) FILTER (WHERE coalesce(last_out_height, first_height) <= $1), 0)::text AS db,
              count(*) FILTER (WHERE last_height <= $1)::bigint AS inn,
              coalesce(sum(balance) FILTER (WHERE last_height <= $1), 0)::text AS ib
       FROM ${s}.balances WHERE ${RANKED}`,
      [cutoff],
    );
    const row = r.rows[0];
    buckets.push({
      years,
      cutoff_height: cutoff,
      cutoff_time: cutoffTime,
      dormant_addresses: Number(row.dn),
      dormant_balance: satsToCoins(row.db, coin.decimals),
      inactive_addresses: Number(row.inn),
      inactive_balance: satsToCoins(row.ib, coin.decimals),
    });
  }
  return { tip_height: tip.height, tip_time: tip.time, buckets };
}

/** Store the top N for `day` and the daily_stats row. Idempotent per day (replaces). */
export async function takeSnapshot(pool: pg.Pool, coin: CoinConfig, day: string): Promise<void> {
  const s = sch(coin);
  const client = await pool.connect();
  const t = Date.now();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const sup = await supply(client, coin);
    if (!sup) throw new Error('nothing indexed yet');
    const tip = (await getTip(client, coin))!;
    await client.query(`DELETE FROM ${s}.snapshots WHERE day = $1`, [day]);
    await client.query(
      `INSERT INTO ${s}.snapshots (day, rank, address, balance)
       SELECT $1, row_number() OVER (ORDER BY balance DESC, address), address, balance
       FROM (SELECT address, balance FROM ${s}.balances WHERE ${RANKED} ORDER BY balance DESC, address LIMIT $2) x`,
      [day, coin.snapshotSize],
    );
    const dist = await distribution(client, coin);
    const conc = await concentration(client, coin, sup.circulating);
    const dorm = await dormancy(client, coin);
    const aggs = await aggregates(client, coin);
    await client.query(
      `INSERT INTO ${s}.daily_stats (day, height, block_time, addresses_with_balance, supply, bands, concentration, dormancy, aggregates)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (day) DO UPDATE SET height = EXCLUDED.height, block_time = EXCLUDED.block_time,
         addresses_with_balance = EXCLUDED.addresses_with_balance, supply = EXCLUDED.supply, bands = EXCLUDED.bands,
         concentration = EXCLUDED.concentration, dormancy = EXCLUDED.dormancy, aggregates = EXCLUDED.aggregates, created_at = now()`,
      [day, tip.height, tip.time, dist.addresses_with_balance, sup.circulating.toString(), JSON.stringify(dist.bands), JSON.stringify(conc), JSON.stringify(dorm), JSON.stringify(aggs)],
    );
    await client.query('COMMIT');
    log('info', 'snapshot stored', { coin: coin.id, day, height: tip.height, seconds: (Date.now() - t) / 1000 });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
