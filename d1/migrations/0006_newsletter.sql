-- Direct, double-opt-in property alerts. Independent of account credentials.
CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  language TEXT NOT NULL CHECK(language IN ('fr','en','zh')),
  requested_at INTEGER NOT NULL,
  confirmation_hash TEXT UNIQUE,
  expires_at INTEGER NOT NULL,
  unsubscribe_token TEXT NOT NULL UNIQUE,
  confirmed_at INTEGER,
  withdrawn_at INTEGER,
  seen_prices TEXT CHECK(seen_prices IS NULL OR json_valid(seen_prices)),
  checked_at INTEGER
);
