-- Ranks 1,001-10,000: refreshed once a day in slices, merged into rich_list on every refresh.
CREATE TABLE rich_deep (
  address TEXT PRIMARY KEY,
  balance INTEGER NOT NULL,
  seen_at INTEGER NOT NULL          -- unix seconds this balance was observed
);
CREATE INDEX rich_deep_seen ON rich_deep(seen_at);

-- MWEB peg-ins (canonical -> MWEB) and peg-outs (MWEB -> canonical address). Both ends of a
-- peg are public; only what happens inside MWEB is private.
CREATE TABLE mweb_flow (
  height INTEGER NOT NULL,
  time INTEGER NOT NULL,
  kind TEXT NOT NULL,                -- 'in' (peg-in) | 'out' (peg-out)
  txid TEXT NOT NULL,                -- peg-in: the canonical tx paying into MWEB; peg-out: the HogEx
  vout INTEGER NOT NULL,             -- output index within txid
  address TEXT,                      -- peg-out: destination; peg-in: largest funding input address
  value INTEGER NOT NULL,            -- litoshis
  kernel TEXT,                       -- MWEB kernel id
  PRIMARY KEY (txid, vout)
);
CREATE INDEX mweb_flow_addr ON mweb_flow(address, height);
CREATE INDEX mweb_flow_height ON mweb_flow(height);
