-- photo_key stays the picture shown everywhere. These remember the choices behind it.
ALTER TABLE items ADD COLUMN original_key TEXT; -- the photo you took, never replaced
ALTER TABLE items ADD COLUMN store_key TEXT;    -- the latest AI-made store-style picture
UPDATE items SET original_key = photo_key;
