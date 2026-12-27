CREATE TABLE IF NOT EXISTS guestbook (id TEXT PRIMARY KEY, name TEXT NOT NULL, message TEXT NOT NULL, created INTEGER NOT NULL, approved INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS guestbook_date ON guestbook(approved,created DESC);
