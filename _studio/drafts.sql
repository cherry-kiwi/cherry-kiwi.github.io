CREATE TABLE IF NOT EXISTS private_drafts (
 owner TEXT NOT NULL, id TEXT NOT NULL, rev TEXT NOT NULL,
 saved INTEGER NOT NULL, title TEXT NOT NULL, parts TEXT NOT NULL,
 PRIMARY KEY(owner,id)
);
CREATE TABLE IF NOT EXISTS draft_parts (
 owner TEXT NOT NULL, id TEXT NOT NULL, digest TEXT NOT NULL,
 data TEXT NOT NULL, touched INTEGER NOT NULL, PRIMARY KEY(owner,id,digest)
);
CREATE INDEX IF NOT EXISTS draft_part_expiry ON draft_parts(touched);
CREATE TRIGGER IF NOT EXISTS remove_draft_files AFTER DELETE ON private_drafts
BEGIN
 DELETE FROM draft_parts WHERE owner=OLD.owner AND id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS prune_draft_files AFTER UPDATE OF parts ON private_drafts
BEGIN
 DELETE FROM draft_parts WHERE owner=OLD.owner AND id=OLD.id
 AND digest IN (SELECT value FROM json_each(OLD.parts))
 AND digest NOT IN (SELECT value FROM json_each(NEW.parts));
END;
