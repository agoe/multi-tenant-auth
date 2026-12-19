# Prototype roadmap

Each milestone requires code, documentation, automated tests and explicit local acceptance before proceeding. The Spring-to-auth integration comes first, as a P1 walking skeleton, so the riskiest link is proven before role administration is built on top of it. Features and behaviour follow the functional reference [modern-spring-ui](architecture/MODERN-SPRING-UI.md).

Status (2026-12-19): P0 to P4 merged (PRs 1 to 10, see [PROJECT-STATUS](PROJECT-STATUS.md)); P5 decided: Base UI behind our React wrappers, replacing the first choice, Preline ([P5-UI-EVALUATION](P5-UI-EVALUATION.md)).

| Milestone | Deliverable | Gate |
|---|---|---|
| P0 Foundation | Repository, pinned toolchains and lockfiles, local development setup (existing local PostgreSQL install, no Docker; nginx with local TLS, app, auth and mail sink as local processes), idempotent non-destructive setup script for database, `auth` and `app` schemas with separate migration and runtime roles, Hibernate schema-update step for `app` (owner decision 2026-12-17, replaces the Flyway baseline), Better Auth CLI migration, health and readiness checks | Clean build from scratch; startup, restart and re-migration preserve data; runtime roles cannot run DDL |
| P1 Walking skeleton | Better Auth email/password with verification and reset via mail sink; Spring gateway forwarding allowlisted auth routes; `/internal/authorize` and `/internal/permissions` with service token; one protected endpoint `GET /api/organizations/{org}/ping` in the demo app; seeded test organization; minimal unstyled React shells: account app (sign up, verify, reset) and demo app (own sign-in, sign out, ping); shared session cookie across both apps | Tests for 401, 403 (non-member and missing permission), 503 on auth outage, forged org ID, session revocation, disallowed auth route, spoofed forwarding headers; a session from the account app works in the demo app, sign-out ends it in both, the demo app forwards no account routes, email links open the account app; latency measured |
| P2 Organizations and roles | Invite-only accounts, superadmin/superviewer platform roles, organizations created by superadmins, invitations with acceptance page, member administration, tenant slug routes with picker and switcher (TanStack Router), dynamic roles, role-management policy | Multi-org membership, invitation identity and expiry, privilege-escalation and last-owner tests |
| P3 Security hardening | SPA CSRF, origin checks, rate limits with trusted client IP, CSP, log hygiene, upstream timeouts and size limits | CSRF, origin, rate-limit, CSP and no-credentials-in-logs tests |
| P4 Tenant CRUD | Customers and projects with scoped repositories, composite tenant foreign keys, optimistic locking, tenant-aware nested deep links | Cross-tenant read/write/delete/list/search/count/reference and deep-link tests; stale-write 409 tests |
| P5 UI evaluation (time-boxed) | Same hard widgets and forms built with daisyUI + own React components and with Preline; form library comparison | Every criterion in FRONTEND recorded; owner decision |
| P6 Full admin and business forms | Organization admin and business forms on the chosen stack, covering the reference's feature list | End-to-end acceptance suite (Playwright, axe) |
| P7 Optional teams | Teams extension | Team semantics and isolation tests |
| P8 Consolidation | Documentation, security review, scans, SBOM | Accepted reference prototype |

P7 may be deferred without blocking P8 if explicitly recorded. Migration is not part of this roadmap.
