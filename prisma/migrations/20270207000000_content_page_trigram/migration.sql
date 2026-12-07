-- MirAI intelligence quality: partial identifiers ("termina en 52NT") are searched as substrings of the recognized
-- text; full-text prefixes never reach a suffix. Trigram index so that substring match stays indexed.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS content_page_normalized_trgm ON runly_content.page USING gin (normalized gin_trgm_ops);
