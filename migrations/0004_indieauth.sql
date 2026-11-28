-- IndieAuth for the Micropub Worker. Codes and tokens are stored only as SHA-256 hashes.

-- Authorization codes: short-lived, used once, bound to a PKCE challenge.
CREATE TABLE auth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  -- Space-separated scopes, as the client asked and the user approved.
  scope TEXT NOT NULL,
  me TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL CHECK (code_challenge_method = 'S256'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);

-- Access tokens: from the IndieAuth token endpoint, or made by `pnpm create-token` for scripts.
CREATE TABLE auth_tokens (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  me TEXT NOT NULL,
  -- A note about what the token is for, shown in token lists.
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT,
  -- Null means the token does not expire.
  expires_at TEXT,
  revoked_at TEXT
);
