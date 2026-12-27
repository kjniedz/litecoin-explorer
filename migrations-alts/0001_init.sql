-- scrypt-alts (DB_ALTS): Bellscoin, Pepecoin and Dingocoin data. Every table carries a chain column
-- ('bells' | 'pep' | 'dingo'). Amounts are integer base units (1e-8 of a coin) unless the column name
-- says coins: Dingocoin's supply (about 1.2e19 base units) does not fit in a 64-bit integer.

-- Current rich list per chain (Dingocoin top 500 from its explorer, Pepecoin top 1000 from our backfill).
CREATE TABLE rich_list (
  chain TEXT NOT NULL,
  rank INTEGER NOT NULL,
  address TEXT NOT NULL,
  balance INTEGER NOT NULL,          -- base units
  tx_count INTEGER,
  updated_at INTEGER NOT NULL,       -- unix seconds
  PRIMARY KEY (chain, rank)
) WITHOUT ROWID;
CREATE INDEX rich_list_addr ON rich_list(chain, address);

-- One snapshot of the rich list per UTC day, for 24h / 7d / 30d changes.
CREATE TABLE rich_daily (
  chain TEXT NOT NULL,
  day TEXT NOT NULL,                 -- YYYY-MM-DD
  address TEXT NOT NULL,
  rank INTEGER NOT NULL,
  balance INTEGER NOT NULL,
  PRIMARY KEY (chain, day, address)
) WITHOUT ROWID;
CREATE INDEX rich_daily_addr ON rich_daily(chain, address, day);

-- Where the current rich list came from, the supply and the holder distribution.
CREATE TABLE rich_meta (
  chain TEXT PRIMARY KEY,
  source TEXT NOT NULL,              -- 'dingo-explorer' | 'backfill'
  supply REAL,                       -- coins (not base units)
  dist_json TEXT,                    -- [{"label":"1-25","percent":49.5,"coins":60081604442.6}, ...]
  at INTEGER NOT NULL
);

-- Largest transactions seen by the forward crawl (top few per block), pruned after 35 days.
CREATE TABLE big_txs (
  chain TEXT NOT NULL,
  txid TEXT NOT NULL,
  height INTEGER NOT NULL,
  time INTEGER NOT NULL,             -- block time, unix seconds
  value INTEGER NOT NULL,            -- total output, base units
  fee INTEGER,                       -- base units, null when unknown
  top_address TEXT,                  -- largest output
  PRIMARY KEY (chain, txid)
) WITHOUT ROWID;
CREATE INDEX big_txs_time ON big_txs(chain, time);

-- Blocks per coinbase payout address per UTC day.
CREATE TABLE miners (
  chain TEXT NOT NULL,
  day TEXT NOT NULL,
  address TEXT NOT NULL,             -- '?' when the coinbase pays no decodable address
  blocks INTEGER NOT NULL,
  PRIMARY KEY (chain, day, address)
) WITHOUT ROWID;

-- Daily network stats. Dingocoin rows come from its explorer's history; Bellscoin and Pepecoin rows
-- from our forward crawl (difficulty is the last block of the day, hashrate is estimated from it).
CREATE TABLE stats_daily (
  chain TEXT NOT NULL,
  day TEXT NOT NULL,
  txs INTEGER NOT NULL DEFAULT 0,    -- including coinbase transactions
  volume INTEGER NOT NULL DEFAULT 0, -- non-coinbase output total, base units
  difficulty REAL,
  hashrate REAL,                     -- hashes per second
  blocks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chain, day)
) WITHOUT ROWID;

-- Crawler state. kind = 'forward' (recent blocks) or 'backfill' (Pepecoin balances from genesis).
-- height is the last fully processed block; every batch of writes moves it in the same transaction,
-- guarded by the lease token, so a block is never counted twice.
CREATE TABLE crawl_cursor (
  chain TEXT NOT NULL,
  kind TEXT NOT NULL,
  height INTEGER NOT NULL,           -- -1 = not started
  updated_at INTEGER NOT NULL,
  started_at INTEGER,                -- when the cursor was first placed (for an ETA)
  tip INTEGER,                       -- chain tip seen on the last run
  token TEXT,                        -- lease holder
  lease_until INTEGER,               -- unix seconds
  retry_at INTEGER,                  -- upstream asked us to back off until then
  total REAL NOT NULL DEFAULT 0,     -- backfill: coins held by decodable addresses
  PRIMARY KEY (chain, kind)
);

-- Per-address balances built by the Pepecoin backfill. P2PK outputs count under their P2PKH address.
CREATE TABLE balances (
  chain TEXT NOT NULL,
  address TEXT NOT NULL,
  balance INTEGER NOT NULL,          -- base units
  received INTEGER NOT NULL,
  sent INTEGER NOT NULL,
  tx_count INTEGER NOT NULL,
  first_height INTEGER NOT NULL,
  last_height INTEGER NOT NULL,
  PRIMARY KEY (chain, address)
) WITHOUT ROWID;
CREATE INDEX balances_rank ON balances(chain, balance DESC);

-- Inscription collections (Nintondo), Bellscoin and Pepecoin.
CREATE TABLE collections (
  chain TEXT NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  supply INTEGER,
  owners INTEGER,
  icon TEXT,                         -- inscription id of the first item, for a thumbnail
  created INTEGER,                   -- unix seconds
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (chain, slug)
) WITHOUT ROWID;
