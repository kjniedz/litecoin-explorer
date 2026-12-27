-- Whale alert bot posts (Telegram, X) for Dogecoin: one row per channel and transaction, so a move is posted once.
CREATE TABLE IF NOT EXISTS bot_posts (
  channel TEXT NOT NULL,             -- telegram | x
  txid TEXT NOT NULL,
  posted_at INTEGER NOT NULL,
  ok INTEGER NOT NULL DEFAULT 1,     -- 0 = the upstream refused it (kept so it is not retried forever)
  PRIMARY KEY (channel, txid)
);
CREATE INDEX IF NOT EXISTS bot_posts_time ON bot_posts(channel, posted_at);
