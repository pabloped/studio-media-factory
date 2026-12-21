-- Extensions enabled on first DB creation.
-- - pg_trgm: trigram fuzzy text search (for handle/title lookups)
-- - uuid-ossp: server-side UUID generation (we generate IDs in app code,
--   but available as fallback)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
