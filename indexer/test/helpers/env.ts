import assert from 'node:assert/strict';
import type pg from 'pg';
import { normalizeCoin, type CoinConfig } from '../../src/config.ts';
import { createPool, migrate } from '../../src/db.ts';
import type { ChainBuilder } from './chain.ts';

export function testCoin(id: string, blockbook: string, extra: Partial<CoinConfig> = {}): CoinConfig {
  return normalizeCoin({
    id,
    name: 'Litecoin test',
    blockbook,
    decimals: 8,
    reorgDepth: 4,
    mweb: true,
    batchBlocks: 3,
    concurrency: 3,
    pollMs: 10,
    bulkIndexDropGap: 0,
    autoSnapshot: false,
    rpc: { url: blockbook, user: 'u', password: 'p' },
    ...extra,
  });
}

export async function freshPool(url: string, coins: CoinConfig[]): Promise<pg.Pool> {
  const pool = createPool(url, 5);
  for (const c of coins) {
    await pool.query(`DROP SCHEMA IF EXISTS "${c.id}" CASCADE`);
    await migrate(pool, c);
  }
  return pool;
}

export async function balanceRows(pool: pg.Pool, schema: string) {
  const r = await pool.query(
    `SELECT address, kind, balance::text, received::text, sent::text, tx_count, first_height, last_height, last_out_height FROM "${schema}".balances ORDER BY address`,
  );
  return r.rows;
}

/** Assert the indexed table equals the chain oracle exactly (every key, every column). */
export async function assertMatchesOracle(pool: pg.Pool, schema: string, chain: ChainBuilder): Promise<void> {
  const rows = await balanceRows(pool, schema);
  const byKey = new Map(rows.map((r) => [r.address, r]));
  assert.equal(rows.length, chain.stats.size, `row count: indexed ${[...byKey.keys()].sort().join(' ')} vs oracle ${[...chain.stats.keys()].sort().join(' ')}`);
  for (const [key, s] of chain.stats) {
    const r = byKey.get(key);
    assert.ok(r, `missing row for ${key}`);
    assert.deepEqual(
      { balance: r.balance, received: r.received, sent: r.sent, tx_count: r.tx_count, first: r.first_height, last: r.last_height, lastOut: r.last_out_height },
      { balance: s.balance.toString(), received: s.received.toString(), sent: s.sent.toString(), tx_count: s.txs.size, first: s.first, last: s.last, lastOut: s.lastOut },
      `mismatch for ${key}`,
    );
  }
}
