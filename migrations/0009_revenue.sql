-- Revenue features (docs/audit/2026-12-27-swarm.md, phase 4). Litecoin database, which holds billing for every chain.

-- API tiers: keys sold before tiers existed carry plan 'pro' and are served as Hobby (see TIERS in src/lib/billing.ts).
UPDATE api_keys SET plan = 'hobby' WHERE plan = 'pro';

-- Invoices: which tier was bought, an optional email for renewal reminders, and when the buyer hid the key.
ALTER TABLE invoices ADD COLUMN plan TEXT NOT NULL DEFAULT 'hobby';
ALTER TABLE invoices ADD COLUMN email TEXT;
ALTER TABLE invoices ADD COLUMN key_hidden_at INTEGER;

-- Free tier daily cap: calls per bucket (ip:<addr> or key:<id>) per UTC day. Counted in batches per isolate,
-- so the cap is approximate by a few dozen calls. Rows older than a week are pruned by the cron.
CREATE TABLE IF NOT EXISTS api_usage (
  bucket TEXT NOT NULL,
  day TEXT NOT NULL,                 -- YYYY-MM-DD, UTC
  n INTEGER NOT NULL,
  PRIMARY KEY (bucket, day)
);

-- Whale alert bot posts (Telegram, X): one row per channel and transaction, so a move is posted once.
CREATE TABLE IF NOT EXISTS bot_posts (
  channel TEXT NOT NULL,             -- telegram | x
  txid TEXT NOT NULL,
  posted_at INTEGER NOT NULL,
  ok INTEGER NOT NULL DEFAULT 1,     -- 0 = the upstream refused it (kept so it is not retried forever)
  PRIMARY KEY (channel, txid)
);
CREATE INDEX IF NOT EXISTS bot_posts_time ON bot_posts(channel, posted_at);
