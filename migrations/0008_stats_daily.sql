-- Daily network history (one row per UTC day), filled from SoChain's public daily chart series
-- by the daily job in src/lib/daily.ts and topped up with our own stats snapshot for today.
-- Feeds /graphs (Dogecoin), /supply, /fees and /halving. supply is whole coins (REAL): Dogecoin's
-- supply in koinu does not fit a signed 64-bit integer.
CREATE TABLE IF NOT EXISTS stats_daily (
  day TEXT PRIMARY KEY,              -- YYYY-MM-DD (UTC)
  tx_count INTEGER,                  -- confirmed transactions that day
  fees_total REAL,                   -- whole coins paid in fees that day
  fees_median REAL,                  -- median fee per transaction, whole coins
  block_size REAL,                   -- average block size, bytes
  block_interval REAL,               -- average seconds between blocks
  difficulty REAL,
  hashrate REAL,                     -- H/s
  supply REAL,                       -- circulating supply at the end of the day, whole coins
  price_usd REAL,
  active_addresses INTEGER,
  new_addresses INTEGER,
  height INTEGER,                    -- tip height at the last snapshot of the day (our own job)
  source TEXT NOT NULL DEFAULT 'sochain',
  updated_at INTEGER NOT NULL
);

-- Blocks found per mining pool per day (SoChain pool_share series: pools identified from coinbase tags).
CREATE TABLE IF NOT EXISTS pool_daily (
  day TEXT NOT NULL,
  pool TEXT NOT NULL,
  blocks INTEGER NOT NULL,
  PRIMARY KEY (day, pool)
);
CREATE INDEX IF NOT EXISTS pool_daily_pool ON pool_daily(pool, day);
