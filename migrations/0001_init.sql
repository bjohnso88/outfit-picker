CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  photo_key TEXT NOT NULL UNIQUE,
  draft INTEGER NOT NULL DEFAULT 1,      -- 1 until reviewed and saved
  name TEXT NOT NULL DEFAULT '',
  type TEXT,
  color TEXT,
  color2 TEXT,
  pattern TEXT,
  warmth INTEGER,                        -- 1 (hot days) to 5 (deep cold)
  formality INTEGER,                     -- 1 (lounging) to 5 (formal)
  fit TEXT,
  waterproof INTEGER NOT NULL DEFAULT 0,
  wash_after INTEGER NOT NULL DEFAULT 0, -- only matters for shoes, outerwear and accessories
  dirty INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE wears (
  id INTEGER PRIMARY KEY,
  worn_on TEXT NOT NULL,                 -- local date, YYYY-MM-DD
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX wears_worn_on ON wears (worn_on);

CREATE TABLE wear_items (
  wear_id INTEGER NOT NULL REFERENCES wears (id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  PRIMARY KEY (wear_id, item_id)
);
CREATE INDEX wear_items_item ON wear_items (item_id);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,           -- SHA-256 of the cookie, never the cookie itself
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
INSERT INTO settings (k, v) VALUES ('ai_cap_cents', '200');

-- One row per UTC month. Micros are millionths of a dollar.
CREATE TABLE ai_spend (month TEXT PRIMARY KEY, micros INTEGER NOT NULL DEFAULT 0);
