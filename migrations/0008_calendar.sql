ALTER TABLE events ADD COLUMN imported INTEGER NOT NULL DEFAULT 0; -- 1 if it came from the calendar, so the next import can replace it
