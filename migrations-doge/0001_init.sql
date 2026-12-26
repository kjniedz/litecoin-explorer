-- Current top-1000 rich list (replaced on every refresh)
CREATE TABLE rich_list (
  rank INTEGER PRIMARY KEY,
  address TEXT NOT NULL UNIQUE,
  balance INTEGER NOT NULL,          -- litoshis
  updated_at INTEGER NOT NULL
);

-- One row per address per UTC day, for 24h/7d/30d change + balance charts
CREATE TABLE rich_daily (
  day TEXT NOT NULL,                 -- YYYY-MM-DD
  address TEXT NOT NULL,
  rank INTEGER NOT NULL,
  balance INTEGER NOT NULL,
  PRIMARY KEY (day, address)
);
CREATE INDEX rich_daily_addr ON rich_daily(address, day);

-- Per-address facts pulled from the chain (tx count, first/last activity)
CREATE TABLE address_info (
  address TEXT PRIMARY KEY,
  tx_count INTEGER,
  received INTEGER,
  sent INTEGER,
  first_seen INTEGER,                -- unix seconds of oldest tx (when known)
  last_active INTEGER,               -- unix seconds of newest confirmed tx
  updated_at INTEGER NOT NULL
);

-- The registry. One row per (address, label). Several labels per address are allowed;
-- the page shows them ranked verified > score > age.
CREATE TABLE labels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  address TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  url TEXT,
  note TEXT,
  source TEXT NOT NULL DEFAULT 'community',   -- community | admin | bitinfocharts | heuristic
  status TEXT NOT NULL DEFAULT 'active',      -- active | verified | hidden
  score INTEGER NOT NULL DEFAULT 0,
  entity TEXT,                                -- slug grouping addresses of one owner
  replaces INTEGER,                           -- label id this was submitted as an edit of
  submitter_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX labels_addr ON labels(address);
CREATE INDEX labels_entity ON labels(entity);
CREATE INDEX labels_created ON labels(created_at);
CREATE UNIQUE INDEX labels_addr_name ON labels(address, name COLLATE NOCASE);

CREATE TABLE label_votes (
  label_id INTEGER NOT NULL,
  voter_hash TEXT NOT NULL,
  value INTEGER NOT NULL,            -- +1 / -1
  created_at INTEGER NOT NULL,
  PRIMARY KEY (label_id, voter_hash)
);

-- Small key/value store for network stats, job state, price
CREATE TABLE kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Rate limiting for submissions and votes
CREATE TABLE rate (
  bucket TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
