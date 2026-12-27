-- Whale alerts: confirmed transactions moving at least the coin's whale threshold (see
-- WHALE_MIN in src/lib/whales.ts), with both sides resolved to label entities at scan time.
-- Exchange flows are aggregated from this table. Rows older than KEEP_DAYS are pruned.
CREATE TABLE whale_tx (
  txid TEXT PRIMARY KEY,
  height INTEGER NOT NULL,
  time INTEGER NOT NULL,             -- block time, unix seconds
  amount INTEGER NOT NULL,           -- base units moved: outputs that do not return to an input address
  to_value INTEGER NOT NULL,         -- base units that reached the destination entity (amount when unlabelled)
  fee INTEGER NOT NULL,
  usd REAL,                          -- USD value at scan time
  kind TEXT NOT NULL,                -- inflow | outflow | internal | whale | unknown
  from_addr TEXT,                    -- largest input address (of the labelled entity when there is one)
  from_entity TEXT,
  from_name TEXT,
  from_cat TEXT,
  to_addr TEXT,                      -- largest non-change output address (of the labelled entity when there is one)
  to_entity TEXT,
  to_name TEXT,
  to_cat TEXT,
  n_in INTEGER NOT NULL,
  n_out INTEGER NOT NULL,
  io TEXT NOT NULL                   -- JSON {i: [[addr, value]], o: [[addr, value]]}, largest first, for relabelling
);
CREATE INDEX whale_tx_time ON whale_tx(time);
CREATE INDEX whale_tx_kind ON whale_tx(kind, time);
CREATE INDEX whale_tx_from ON whale_tx(from_entity, time);
CREATE INDEX whale_tx_to ON whale_tx(to_entity, time);
