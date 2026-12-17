# Requirements

## Mandatory
- Fresh database and synthetic users; registration with email verification, login, logout, password reset, session expiry, invitations and acceptance, all through a development mail sink.
- Organizations with one identity belonging to several organizations; owner/admin/member plus organization-specific dynamic roles. Create, edit, assign and revoke custom roles; prevent privilege escalation and loss of the last owner.
- Spring REST endpoints protected by session, explicit organization membership, permission and resource ownership checks. Membership, role and session revocation take effect on the next request (no authorization caching).
- Status codes follow the policy in [ARCHITECTURE](ARCHITECTURE.md): 401 (SPA redirects to sign-in), 403, 404, 409, 422, 503.
- Customers and projects CRUD; server validation, optimistic locking, tenant-scoped queries and cross-tenant negative tests.
- Typed reusable TSX controls covering the feature list of the [modern-spring-ui reference](architecture/MODERN-SPRING-UI.md); form errors, dirty navigation, duplicate-submit prevention, dynamic arrays, searchable multi-select, accessible dialog/sheet and tabs.
- Time-boxed evaluation of whether daisyUI plus our own React components suffice or Preline is needed, building the same hard widgets both ways and recording the criteria in FRONTEND; the owner decides on the evidence.
- URL-driven state: organization in the path, nested selection in the query, deepest valid state wins.
- PostgreSQL persistence with non-destructive schema migrations run as explicit steps with migration roles (Hibernate `ddl-auto=update` for business for now, Better Auth CLI for auth); reproducible builds; automated backend, auth service and browser tests.
- Local HTTPS development environment matching production cookie and origin behaviour.
- Per-request authorization latency (p50/p95) measured and recorded in PROJECT-STATUS.

## Deferred
Teams and team-level authorization, production email provider, MFA/passkeys, SSO, billing, JWT or authorization caching, RLS if not selected, production hardening beyond prototype gates. Existing data migration is a separate initiative, not a milestone here.
