-- Solo block registry (src/alts/solo.ts): blocks found by a solo miner (a solo pool tag such as
-- solopool.org, or a miner's own node) or by an unidentified miner, kept for good so the hall of fame
-- covers all time. Litecoin comes from litecoinspace.org (every untagged block plus the solo pools),
-- DigiByte from every scrypt block on digiexplorer.info, merge-mined chains from the pool watch sample.
CREATE TABLE solo_blocks (
  chain TEXT NOT NULL,               -- 'ltc', 'dgb' or an aux id from src/lib/aux.ts
  height INTEGER NOT NULL,
  time INTEGER NOT NULL,             -- block time, unix seconds
  hash TEXT,
  address TEXT,                      -- coinbase payout address (the finder), when decodable
  tag TEXT,                          -- readable coinbase text, at most 100 characters
  kind TEXT NOT NULL,                -- 'solo' (solo pool tag) | 'unknown' (no recognised pool tag)
  via TEXT,                          -- solo service name when kind = 'solo'
  reward REAL,                       -- coins paid by the coinbase (subsidy plus fees)
  PRIMARY KEY (chain, height)
) WITHOUT ROWID;
CREATE INDEX solo_blocks_time ON solo_blocks(time);
CREATE INDEX solo_blocks_addr ON solo_blocks(address);

-- Crawl position and latest network numbers per source ('dgb': scrypt difficulty, reward, price).
CREATE TABLE solo_state (
  chain TEXT PRIMARY KEY,
  height INTEGER NOT NULL,           -- highest height fully read
  data TEXT,                         -- JSON
  updated_at INTEGER NOT NULL
);
