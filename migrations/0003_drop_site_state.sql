-- The content version was used by the hand-written page cache in the Worker. Workers Cache
-- replaced that cache, so the table and its triggers are no longer needed.
DROP TRIGGER IF EXISTS content_version_after_insert;
DROP TRIGGER IF EXISTS content_version_after_update;
DROP TRIGGER IF EXISTS content_version_after_delete;
DROP TABLE IF EXISTS site_state;
