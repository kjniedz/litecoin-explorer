-- API Pro: keys and crypto invoices. Lives in the Litecoin database (the hub's home), covers every chain.
CREATE TABLE api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_hash TEXT NOT NULL UNIQUE,     -- sha256 hex of the key; the key itself is shown once on the invoice page
  plan TEXT NOT NULL DEFAULT 'pro',
  expires_at INTEGER NOT NULL,       -- unix seconds
  created_at INTEGER NOT NULL,
  note TEXT
);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,               -- random, also the secret in the invoice URL
  coin TEXT NOT NULL,                -- ltc | doge
  address TEXT NOT NULL,             -- where to pay
  amount_sats INTEGER NOT NULL,      -- exact amount, unique among open invoices (auto detection)
  base_sats INTEGER NOT NULL,        -- the price without the unique tail (minimum accepted on a txid claim)
  usd REAL NOT NULL,
  rate REAL NOT NULL,                -- USD per coin when created
  months INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | paid | expired
  txid TEXT UNIQUE,                  -- the paying transaction once confirmed
  seen_txid TEXT,                    -- unconfirmed match
  key_id INTEGER,
  key_plain TEXT,                    -- shown on the invoice page only
  extend_key_id INTEGER,             -- renewal of an existing key
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  checked_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX invoices_open ON invoices(status, coin, created_at);
