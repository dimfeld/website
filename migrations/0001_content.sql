-- All site content: articles (/writing), notes (/notes) and daily updates (/journals).
CREATE TABLE content (
  id INTEGER PRIMARY KEY,
  -- 'article' | 'note' | 'update'
  type TEXT NOT NULL CHECK (type IN ('article', 'note', 'update')),
  -- The id in the URL, for example 'parsing_with_nom', 'rust/macros' or '2025-01-07'.
  slug TEXT NOT NULL,
  -- Null for updates.
  title TEXT,
  -- Markdown is the source; body_html is rendered from it on save.
  body_md TEXT NOT NULL,
  body_html TEXT NOT NULL,
  -- The version of the renderer that produced body_html. Older versions are rendered again.
  renderer_version INTEGER NOT NULL,
  -- 'published' | 'draft' | 'deleted'. Deleted entries keep their URL known and return 410.
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'draft', 'deleted')),
  -- ISO 8601 dates. published_at is the date the entry was first written.
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- JSON array of tag strings.
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array'),
  -- JSON object with other front matter: summary, frontPageSummary, cardImage, cardImageFilter,
  -- cardType, confidence, series, cta, status_code.
  meta TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(meta) AND json_type(meta) = 'object'),
  -- Where the entry came from: 'posts', 'notes', 'logseq' or 'micropub'.
  source TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  modified_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (type, slug)
);

CREATE INDEX content_type_published ON content (type, status, published_at DESC);
CREATE INDEX content_type_updated ON content (type, status, updated_at DESC);
