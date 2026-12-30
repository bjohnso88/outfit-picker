-- One row per day. The JSON is the Pick type in src/shared/picks.ts.
CREATE TABLE picks (day TEXT PRIMARY KEY, json TEXT NOT NULL, worn INTEGER NOT NULL DEFAULT 0);

CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  start TEXT,                            -- HH:MM, or NULL for all day
  title TEXT NOT NULL
);
CREATE INDEX events_day ON events (day);

CREATE TABLE subs (endpoint TEXT PRIMARY KEY, json TEXT NOT NULL);
