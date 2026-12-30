-- 'owner' can do everything. 'mirror' can only read its display and the photos on it.
ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'owner';

-- A mirror waiting to be approved from the phone. Used once, then deleted.
CREATE TABLE pairings (
  code TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,             -- held by the mirror, so knowing the code isn't enough
  expires_at INTEGER NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0
);
