-- Run by scripts/db-migrate.sh demo after Hibernate's schema update (profile schema-update),
-- as demo_migrator. Every statement must be safe to run again.

-- Customer name search is a case-insensitive substring match:
--   upper(name) LIKE upper('%term%')   (CustomerRepository ...NameContainingIgnoreCase)
-- A b-tree cannot serve a leading wildcard; a trigram GIN index on the same expression can.
-- Measured with 100,000 customers in one organization: 120 ms -> 0.7 ms.
CREATE INDEX IF NOT EXISTS customer_name_trgm_idx ON demo.customer USING gin (upper(name) extensions.gin_trgm_ops);
