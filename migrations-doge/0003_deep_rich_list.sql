-- Ranks 1,001-10,000: refreshed once a day in slices, merged into rich_list on every refresh.
CREATE TABLE rich_deep (
  address TEXT PRIMARY KEY,
  balance INTEGER NOT NULL,
  seen_at INTEGER NOT NULL
);
CREATE INDEX rich_deep_seen ON rich_deep(seen_at);
