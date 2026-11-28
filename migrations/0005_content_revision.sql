-- A counter that every write to an entry increases. Writers save only if the revision is still
-- the one they read, so concurrent edits cannot silently overwrite each other.
ALTER TABLE content ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
