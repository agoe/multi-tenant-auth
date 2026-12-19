# Multi-tenancy and persistence

One business schema per app (for example `demo`; see [Multi-app](MULTI-APP.md)) with a mandatory `org` column on every tenant-owned row. The `auth` schema is owned exclusively by Better Auth; there are no foreign keys across schemas.

**Tenant key (owner decisions 2026-12-18):** business tables store the organization's **code**, a unique, immutable 4-character code such as `ACME` or `K2X9`: a letter A-Z first, then letters or digits (column `org`, check `^[A-Z][A-Z0-9]{3}$`), not its Better Auth ID. Rows are readable without a join across schemas. The code lives in `auth.organization.code` (`db/auth-org-code.sql`): given by the superadmin at creation or suggested from the name, unique, and a trigger refuses any change. Business API paths name the organization by its code (`/api/organizations/ACME/customers`): Spring sends the code to `/internal/authorize` (`organizationCode`), the auth service resolves it through its cache and answers with the organization's ID and code, and Spring checks the code matches before it builds `TenantPrincipal`. An unknown code is 403, like a foreign organization; a malformed one is 404. Client URLs keep the slug, which also starts with a letter (`^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$`, enforced at creation, on rename and by a database check). Renaming an organization changes name and slug, never the code. Better Auth's own endpoints (members, roles) still take the organization ID.

## Schema management
Owner decision 2026-12-17: plain Hibernate schema maintenance for the start, no Flyway. `scripts/db-migrate.sh app` runs Spring once with profile `schema-update`: the app migration role, `ddl-auto=update`, no web server. It only adds missing tables and columns; it never drops, and it does not rename or change column types (those need manual SQL until Flyway is introduced). The runtime uses the app runtime role with `ddl-auto=validate`, so a missing schema step fails startup. Never `create` or `create-drop` against a persistent database.

## IDs
Application-assigned, immutable 24-hex ObjectId strings, the same convention as modern-spring-ui (owner decision 2026-12-17). Stored as `char(24)` with a check constraint `~ '^[0-9a-f]{24}$'`; validated in API path and body parameters. IDs are opaque and never treated as authorization. Better Auth's own user and organization IDs keep Better Auth's format and are stored as `text`.

## Entities and repositories
Use regular classes, not `data class`: generated `equals`/`hashCode`/`copy` over mutable state and lazy proxies are a known JPA pitfall. Use the Kotlin `jpa` (no-arg) and `allopen` compiler plugins.

```kotlin
@Entity
@Table(name = "customer")
class Customer(
    @Id val id: String,
    @Column(nullable = false, updatable = false) val organizationId: String,
    @Column(nullable = false) var name: String,
) {
    @Version var version: Long = 0
}

// Extend Repository, not JpaRepository, so unscoped findById/findAll/deleteById do not exist.
interface CustomerRepository : Repository<Customer, String> {
    fun findByIdAndOrganizationId(id: String, organizationId: String): Customer?
    fun findAllByOrganizationId(organizationId: String, pageable: Pageable): Page<Customer>
    fun countByOrganizationId(organizationId: String): Long
    fun save(customer: Customer): Customer
    fun delete(customer: Customer)
}
```
Illustrative; imports and validation omitted. Because IDs are assigned by the application, new entities are inserted through a service method that calls `EntityManager.persist` (or implements `Persistable`) so `save` does not issue a select-then-merge.

## Rules
- The organization comes from the authorized route (`TenantPrincipal`), never from the request body. Reject bodies that carry a different `org`.
- Every read, update, delete, count, search and export is scoped by organization. Updates and deletes load the row scoped by organization first, then apply changes.
- Optimistic locking: clients send `version` (as a string, so JavaScript cannot lose precision) in the update body and as the `version` query parameter of a delete; a mismatch returns 409 with `currentVersion`, and the client keeps the user's edits and offers to save them anyway or to reload.
- Nested deep links (`/o/{slug}/customers/{customerId}/projects/{projectId}`): each level is loaded scoped by organization and checked against its parent; a foreign or unknown ID counts as non-existent and the UI falls back to the nearest valid level with a notice (unknown customer: customer list; unknown project or one of another customer: that customer), as in the modern-spring-ui reference. `/o/{slug}/projects/{projectId}` opens a project directly.
- Business references use composite foreign keys, e.g. `project (org, customer_id) → customer (org, id)`, with a unique constraint on `customer (org, id)` (`db/schema-extras.sql`). Cross-tenant references then fail in the database too. No cascade: a customer with projects cannot be deleted (409 `has_projects`).
- Indexes lead with `org`. Name searches (`upper(name) LIKE '%…%'`) use trigram GIN indexes.
- Integration tests on real PostgreSQL in a throwaway database per test run on the local install, no Testcontainers (see ACCEPTANCE-CRITERIA). An architecture test (`CustomerApiTest`, a classpath scan of every repository in the app) fails the build if a repository extends `CrudRepository`/`JpaRepository` or has a finder without `Org`.
- RLS is optional defence in depth, evaluated after P4 (transaction-local `SET LOCAL`, pooled connections, a non-bypass runtime role).

## Routes and lifecycle
JSON: `/api/organizations/{org}/customers` and `/api/organizations/{org}/projects`. Client routes use the organization's slug: `/o/{slug}/customers`, `/o/{slug}/customers/{id}`, `/o/{slug}/projects`. Errors: 404 for unknown, malformed or other-tenant IDs; 422 `{errors: {field: code}}`; 409 `{currentVersion}`; 400 for unreadable JSON. Switching organization in the UI changes the route, not authority. Organization deletion and business-data retention need an explicit lifecycle policy; there is no cascade across schemas. Teams must not replace organization isolation.
