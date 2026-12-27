-- Launch-news email list for family sites that are not live yet (litvmscan.com and others).
CREATE TABLE IF NOT EXISTS signups (
  email TEXT NOT NULL,
  site TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (email, site)
);
