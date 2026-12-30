ALTER TABLE items ADD COLUMN wash_every INTEGER NOT NULL DEFAULT 1;  -- wears before it needs washing
ALTER TABLE items ADD COLUMN wears_since INTEGER NOT NULL DEFAULT 0; -- wears since it was last washed

-- item_ids is a sorted JSON list without coats or socks, which come from the day's weather and laundry.
CREATE TABLE favorites (id INTEGER PRIMARY KEY, item_ids TEXT NOT NULL UNIQUE);
