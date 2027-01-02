-- Public post snapshots only. The full Pages build changes the base SHA.
CREATE TABLE IF NOT EXISTS archive_public_edits (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  base TEXT NOT NULL,
  sha TEXT NOT NULL UNIQUE,
  path TEXT NOT NULL UNIQUE,
  record TEXT NOT NULL
);
