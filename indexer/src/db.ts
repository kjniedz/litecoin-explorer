import pg from 'pg';
import type { CoinConfig } from './config.ts';

export type Pool = pg.Pool;
export type Client = pg.PoolClient;

export function createPool(url: string, max = 10): pg.Pool {
  const pool = new pg.Pool({ connectionString: url, max });
  pool.on('error', () => {
    /* idle client errors are surfaced on next query */
  });
  return pool;
}

/** Schema name for a coin. Coin ids are validated to [a-z][a-z0-9_]* in config, so this is safe to interpolate. */
export const sch = (coin: CoinConfig | string) => `"${typeof coin === 'string' ? coin : coin.id}"`;

export const RANK_INDEX = 'balances_rank_idx';

export function rankIndexSql(s: string): string {
  return `CREATE INDEX IF NOT EXISTS ${RANK_INDEX} ON ${s}.balances (balance DESC, address) WHERE balance > 0 AND kind < 2`;
}

export async function migrate(pool: pg.Pool, coin: CoinConfig): Promise<void> {
  const s = sch(coin);
  await pool.query(`
    CREATE SCHEMA IF NOT EXISTS ${s};

    CREATE TABLE IF NOT EXISTS ${s}.balances (
      address         text PRIMARY KEY,
      kind            smallint NOT NULL DEFAULT 0,
      balance         bigint NOT NULL DEFAULT 0,
      received        bigint NOT NULL DEFAULT 0,
      sent            bigint NOT NULL DEFAULT 0,
      tx_count        integer NOT NULL DEFAULT 0,
      first_height    integer,
      last_height     integer,
      last_out_height integer
    ) WITH (fillfactor = 85);

    CREATE TABLE IF NOT EXISTS ${s}.blocks (
      height    integer PRIMARY KEY,
      hash      bytea NOT NULL,
      time      bigint NOT NULL,
      tx_count  integer NOT NULL,
      supply    bigint NOT NULL,
      has_undo  boolean NOT NULL DEFAULT false
    );
    CREATE INDEX IF NOT EXISTS blocks_time_idx ON ${s}.blocks (time);

    CREATE TABLE IF NOT EXISTS ${s}.block_deltas (
      height               integer NOT NULL,
      address              text NOT NULL,
      delta                bigint NOT NULL,
      received             bigint NOT NULL,
      sent                 bigint NOT NULL,
      tx_count             integer NOT NULL,
      prev_exists          boolean NOT NULL,
      prev_first_height    integer,
      prev_last_height     integer,
      prev_last_out_height integer,
      PRIMARY KEY (height, address)
    );

    CREATE TABLE IF NOT EXISTS ${s}.script_outputs (
      txid   text NOT NULL,
      n      integer NOT NULL,
      key    text NOT NULL,
      value  bigint NOT NULL,
      height integer NOT NULL,
      PRIMARY KEY (txid, n)
    );
    CREATE INDEX IF NOT EXISTS script_outputs_height_idx ON ${s}.script_outputs (height);

    CREATE TABLE IF NOT EXISTS ${s}.snapshots (
      day     date NOT NULL,
      rank    integer NOT NULL,
      address text NOT NULL,
      balance bigint NOT NULL,
      PRIMARY KEY (day, rank)
    );
    CREATE INDEX IF NOT EXISTS snapshots_day_address_idx ON ${s}.snapshots (day, address);

    CREATE TABLE IF NOT EXISTS ${s}.daily_stats (
      day                    date PRIMARY KEY,
      height                 integer NOT NULL,
      block_time             bigint NOT NULL,
      addresses_with_balance bigint NOT NULL,
      supply                 bigint NOT NULL,
      bands                  jsonb NOT NULL,
      concentration          jsonb NOT NULL,
      dormancy               jsonb NOT NULL,
      aggregates             jsonb NOT NULL,
      created_at             timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS ${s}.meta (
      key   text PRIMARY KEY,
      value text NOT NULL
    );
  `);
  const idx = await pool.query(`SELECT value FROM ${s}.meta WHERE key = 'rank_index_dropped'`);
  if (idx.rowCount === 0) await pool.query(rankIndexSql(s));
}

export interface Tip {
  height: number;
  hash: string;
  time: number;
  supply: bigint;
}

export async function getTip(q: pg.Pool | pg.PoolClient, coin: CoinConfig): Promise<Tip | null> {
  const r = await q.query(
    `SELECT height, encode(hash, 'hex') AS hash, time, supply FROM ${sch(coin)}.blocks ORDER BY height DESC LIMIT 1`,
  );
  if (r.rowCount === 0) return null;
  const row = r.rows[0];
  return { height: row.height, hash: row.hash, time: Number(row.time), supply: BigInt(row.supply) };
}

export async function getBlockHash(q: pg.Pool | pg.PoolClient, coin: CoinConfig, height: number): Promise<string | null> {
  const r = await q.query(`SELECT encode(hash, 'hex') AS hash FROM ${sch(coin)}.blocks WHERE height = $1`, [height]);
  return r.rowCount ? r.rows[0].hash : null;
}
