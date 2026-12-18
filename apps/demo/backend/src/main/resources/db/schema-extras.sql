-- Run by scripts/db-migrate.sh demo after Hibernate's schema update (profile schema-update),
-- as demo_migrator. Every statement must be safe to run again, and ends with a line "@@"
-- (spring.sql.init.separator), so that DO blocks are not split at their semicolons.

-- Customer name search is a case-insensitive substring match:
--   upper(name) LIKE upper('%term%')   (CustomerRepository ...NameContainingIgnoreCase)
-- A b-tree cannot serve a leading wildcard; a trigram GIN index on the same expression can.
-- Measured with 100,000 customers in one organization: 120 ms -> 0.7 ms.
CREATE INDEX IF NOT EXISTS customer_name_trgm_idx ON demo.customer USING gin (upper(name) extensions.gin_trgm_ops);
@@

-- A project belongs to a customer of its own organization (MULTI-TENANCY.md): composite foreign
-- key onto customer (org_id, id), whose unique key customer_org_id_key Hibernate creates.
-- No cascade: a customer with projects cannot be deleted.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'project_customer_fk' AND conrelid = 'demo.project'::regclass) THEN
    ALTER TABLE demo.project
      ADD CONSTRAINT project_customer_fk FOREIGN KEY (org_id, customer_id)
      REFERENCES demo.customer (org_id, id);
  END IF;
END
$$;
@@

-- Project name search, as for customers.
CREATE INDEX IF NOT EXISTS project_name_trgm_idx ON demo.project USING gin (upper(name) extensions.gin_trgm_ops);
@@
