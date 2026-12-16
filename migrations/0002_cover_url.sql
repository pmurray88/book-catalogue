-- Remote cover link, used when R2 storage isn't enabled (covers load from Open Library / Google Books).
ALTER TABLE books ADD COLUMN cover_url TEXT;
