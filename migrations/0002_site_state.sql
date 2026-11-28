-- Small key/value state for the site.
-- content_version changes on every write to `content`. The page cache uses it in its keys, so
-- a write makes all cached pages stale without purging anything.
CREATE TABLE site_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT INTO site_state (key, value)
VALUES ('content_version', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TRIGGER content_version_after_insert AFTER INSERT ON content
BEGIN
  UPDATE site_state SET value = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE key = 'content_version';
END;

CREATE TRIGGER content_version_after_update AFTER UPDATE ON content
BEGIN
  UPDATE site_state SET value = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE key = 'content_version';
END;

CREATE TRIGGER content_version_after_delete AFTER DELETE ON content
BEGIN
  UPDATE site_state SET value = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE key = 'content_version';
END;
