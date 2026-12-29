CREATE TABLE IF NOT EXISTS private_watchlist (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL COLLATE NOCASE,
  type TEXT NOT NULL,
  added INTEGER NOT NULL,
  completed INTEGER,
  rev INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (owner, id),
  UNIQUE (owner, type, title)
);
