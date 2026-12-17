# Existing SaaS migration — separate initiative

Not in prototype scope. No existing data import, schema compatibility changes, Next.js conversion or production cutover during P0–P8.

After prototype acceptance, inventory existing Better Auth configuration, plugins, password hashes, schema mappings, Drizzle business tables, IDs, sessions, organizations, teams, roles, invitations, UI and deployment. Establish compatibility and data mapping, backup/restore, rehearsal, reconciliation, rollback and cutover plans. Decide whether existing sessions survive or users reauthenticate. Preserve tenant boundaries and identity references. Evaluate whether direct pg adapter can read existing schema without transformations. Produce separate migration requirements, roadmap and acceptance tests. No assumptions of compatibility until inspected and tested.
