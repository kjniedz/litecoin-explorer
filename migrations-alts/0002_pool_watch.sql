-- Pool watch (src/alts/pools.ts): which pool merge-mined each aux block, read from the pool tag in the
-- parent (Litecoin) coinbase carried in the block's AuxPoW proof. Sampled hourly from the newest blocks,
-- pruned after 35 days. chain is an aux id from src/lib/aux.ts ('pep', 'dingo', 'lky', 'crc', 'trmp').
CREATE TABLE aux_blocks (
  chain TEXT NOT NULL,
  height INTEGER NOT NULL,
  time INTEGER NOT NULL,             -- block time, unix seconds
  pool TEXT NOT NULL,                -- resolved name, 'Unknown' or 'Not merge-mined'
  tag TEXT,                          -- readable text from the parent coinbase, for unknown tags
  PRIMARY KEY (chain, height)
) WITHOUT ROWID;
CREATE INDEX aux_blocks_time ON aux_blocks(chain, time);

-- AuxPoW chain ID seen in the newest block's version (version >> 16), per chain, refreshed hourly.
CREATE TABLE aux_chain_ids (
  chain TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  version INTEGER NOT NULL,
  height INTEGER NOT NULL,
  at INTEGER NOT NULL                -- when we read it, unix seconds
);
