# Acceptance criteria

Checked items were executed in the build container; see PROJECT-STATUS for dates and results. Untested items stay open. Use JUnit/Spring integration tests and auth service tests (Vitest or node:test) against real PostgreSQL, Playwright and axe.

**Test database (owner decision 2026-12-17):** no Testcontainers, no Docker. The test harness creates a throwaway database on the local PostgreSQL install per run (for example `saas_test_<run id>`), applies the same setup script and Better Auth CLI migration (the Spring tests run the Hibernate schema-update step themselves), runs the tests with the runtime roles, and drops the database afterwards (also cleaning up leftovers from aborted runs by prefix). The harness only ever drops databases with the test prefix, never the development database. CI needs a PostgreSQL service of the same major version. Spring and auth-service tests share the run's database. Record commands and actual outcomes in PROJECT-STATUS.

## Foundation (P0)
- [x] Clean reproducible build and startup from an empty checkout; restart and re-running migrations preserve data.
- [x] Runtime database roles cannot run DDL or read the other service's schema.
- [x] Each app's runtime role cannot read `auth` or another app's schema.

## Authentication and gateway (P1, P3)
- [x] Register, verify email, login, logout and password reset using the mail sink (P1). Session expiry: pending.
- [x] Spring rejects forged sessions, missing CSRF tokens, disallowed auth routes and untrusted origins (P1).
- [x] Expired sessions are rejected (session expiry set in the database; auth and Spring tests).
- [x] `/internal/*` is unreachable from the browser and rejects calls without the service token.
- [x] Spoofed `X-Forwarded-For` or `X-Real-IP` from the browser does not change the IP Better Auth rate-limits on.
- [x] Auth outage returns 503 and fails closed (P1). No passwords, cookies, session or reset tokens, secrets or email addresses in the logs (auth and Spring log-capture tests, P3).
- [x] CSRF: a missing, mismatched or header-only token is 403 with no effect, for forwarded auth routes and business routes (P3).
- [x] Writes marked cross-site or same-site by fetch metadata are 403; reads are not (P3).
- [x] Strict CSP and security headers on the SPA and the API; every page as every seeded role runs without CSP violations or browser errors against the built frontend (Playwright walkthrough, P3).
- [x] Bodies over the limits are 413 at the guard, the gateway and the auth service; undeclared lengths 411 (P3).
- [x] Rate limits per client address for password reset and invitations; another address is unaffected (P3).
- [x] `/internal/permissions` matches `/internal/authorize` for every vocabulary pair; hidden actions are still denied when called directly.
- [x] Per-request authorization latency p50/p95 recorded.
- [x] Shared session: signed in through one app, the user is signed in in every app; sign-out in any app ends it everywhere; each app's CSRF cookie stays on its own host.
- [x] Only the account app forwards account routes (since P2: invitations, reset, member and platform administration); email links open the account app.

## Organizations and roles (P2)
- [x] Two organizations; the same user belongs to both with different roles (auth tests; Playwright picker and switcher).
- [x] Permission is evaluated for the organization in the URL, not the session's active organization; authorizing does not change the active organization.
- [x] Non-member gets 403, not 401.
- [x] Invite, accept; reject expired, reused, cancelled or wrong-identity invitations; unverified email cannot accept (Better Auth `requireEmailVerificationOnInvitation`; accounts from invitations start verified).
- [x] Create, edit, assign and revoke custom roles; deny unauthorized role management and privilege escalation in role create, update and assignment (invite and role change); no renames; roles in use cannot be deleted; last owner protected; pre-defined roles cannot be deleted (auth `roles.test.ts`; Playwright roles flow).
- [x] Membership and role revocation take effect on the next request (removal by platform administration; role change by an owner).
- [x] Invitations can be declined by the signed-in invitee (home page list and invitation page).
- [x] Sign-up is disabled; accounts come only from invitations; `/organization/create` is closed and superadmin-created organizations start without members, with an owner invitation.
- [x] Superadmin: every permission in every existing organization without membership; superviewer: read only; unknown organization 403; platform role not settable through the API; `/platform/*` refused to everyone else.
- [x] Platform member administration keeps at least one owner, accepts only existing roles and refuses member IDs of other organizations.
- [x] Tenant slug routes: one membership opens directly, several show the picker, foreign slug shows "No access"; client routes are served `index.html`, API paths never are.

## Tenant data (P4)
- [x] Cross-tenant read/write/delete/list/search/count and nested-reference attacks denied (404, 422 for a foreign customer reference), also at the database level via composite keys. *(ProjectApiTest, CustomerApiTest, 2026-12-18.)*
- [x] Deep links with foreign or unknown ancestor IDs fall back to the valid prefix and leak nothing. *(Playwright projects flow.)*
- [x] Body-supplied `org` that differs from the route is rejected.
- [x] Customer/project CRUD, 422 field errors, and stale version conflicts (409) with edits preserved. *(Browser conflict flow for customers; projects use the same form logic, API-tested.)*
- [x] Build fails if a tenant-facing repository exposes unscoped methods.
- [ ] Two browser tabs in different organizations cannot mix permissions or data.

## Frontend (P5, P6)
- [x] Evaluation of daisyUI + own React components vs Preline recorded against every FRONTEND criterion; form-library comparison recorded; owner decision noted.
- [x] Feature list from the modern-spring-ui reference implemented or explicitly deferred (P6; Lucide icons deferred to the final design).
- [x] Strict dirty navigation, baseline Undo, error mapping with tab counts and summary, duplicate submission, dynamic arrays and failed-save preservation (`e2e/tests/ui.spec.ts`, `account-flows.spec.ts`).
- [x] Keyboard navigation, focus restoration, axe checks and strict CSP pass (`ui.spec.ts`, `walkthrough.spec.ts` against `DEV_FRONTEND=built`). A manual screen-reader check is still open.

## Consolidation (P8)
- [ ] Security scans reviewed and unresolved findings documented.
- [ ] Optional teams: membership, assignment, cross-org rejection and team-scoped permissions tested before enabling.
