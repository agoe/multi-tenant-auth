# Project status

## Where things stand (2026-12-19)

P0 to P4 are merged on `main` (PRs 1 to 10). P5, the UI library evaluation, is done: the owner chose Base UI behind our React wrappers, with daisyUI and React Hook Form + Zod, after first choosing Preline ([P5-UI-EVALUATION](P5-UI-EVALUATION.md)). P6 part 1 (the designed components and the demo screens) is merged (PR 11); the rest of P6, the account app on sheets with its own cached read endpoint, the router split, the shared sheet hook and icons, is in review ([below](#p6-rest-account-app-on-sheets--in-review)).

What is built, in one place:
- **Apps:** account app (sign-in, invitations, recovery, organizations, members, roles) and demo app (customers, projects), each a Spring Boot app serving its React SPA, behind nginx on `<app>.saas.localhost:8443`, sharing one Better Auth session cookie.
- **Authorization:** every business request is one call to the auth service's `/internal/authorize`, answered from a cache that Postgres `LISTEN/NOTIFY` triggers keep exact (sign-out and role changes apply on the next request). SPAs start each page from one `GET /api/me`. See [AUTH-SERVICE](architecture/AUTH-SERVICE.md#authorization-cache).
- **Tenant key:** the organization's immutable 4-character code (`ACME`; a letter first, then letters or digits) is the `org` column of business tables and names the organization in API paths (`/api/organizations/ACME/...`). Client URLs use the slug (`/o/acme/...`). See [MULTI-TENANCY](architecture/MULTI-TENANCY.md).
- **Dev environment:** `scripts/dev-start.sh` (`--restart`, port checks, `dev.env` for ports, `DEV_LOG_SQL`/`DEV_LOG_AUTH`, `DEV_FRONTEND=built`, `DEV_EXTERNAL` for IntelliJ), `scripts/dev-stop.sh`, `scripts/test.sh`, `scripts/e2e.sh`. See [GETTING-STARTED](GETTING-STARTED.md).
- **UI:** `packages/ui` holds the components (Base UI behind our React wrappers, daisyUI styling from theme tokens only, form helpers for React Hook Form + Zod, `useSheetForm` for every form in a sheet, Lucide icons behind `Icon`); the demo app's `/catalogue` (dev build only) shows all of them. Both apps create and edit in URL-driven side sheets. See [FRONTEND](architecture/FRONTEND.md#component-layer-p6).
- **Tests:** auth service 98, Spring 75 (run with JDK 26's final-field deny and a German locale), Playwright 22 (including every page as every seeded role, keyboard and dirty-navigation checks, axe on every page and sheet, and a phone-sized touch run), against Vite and against the built frontend with the strict CSP.

Open follow-ups are listed at the [end of this file](#open-follow-ups).

## History

2026-12-17 — r1 documentation baseline proposed (drafted in a ChatGPT session).

2026-12-17 — r2 review and revision. Better Auth claims checked against the main-branch source and docs (latest npm release 1.7.30); see [REVIEW-CHANGES](REVIEW-CHANGES.md). P1 became a walking skeleton through Spring to Better Auth.

2026-12-17 — r3. The owner's modern-spring-ui starter added as a server-rendered frontend candidate, based on the owner's summary (code not inspected). Frontend decision moved to a P2 spike; P1 is backend only. Owner decisions pending: frontend approach (via spike), ID format, Gradle checksum verification.

2026-12-17 — r4. Owner decisions: React TSX frontend; modern-spring-ui is the functional reference only; component behaviour (own React components on daisyUI vs Preline) is an open P5 evaluation; Gradle artifact checksum verification skipped (as ADR 0026). Roadmap order restored to r2. ID format still open.

2026-12-17 — ID format decided: 24-hex ObjectId strings, as in modern-spring-ui.

2026-12-17 — PostgreSQL runs as an existing local install, not in Docker. Tests use throwaway databases on the local install; no Testcontainers.

2026-12-17 — Owner decision: no Flyway for the start. Hibernate maintains the business schema (`ddl-auto=update`) in an explicit step with the app migration role; the runtime validates.

## P0 Foundation — merged (PR 1, 2026-12-17)

**Delivered:** `db/setup.sql` + `scripts/db-setup.sh` (idempotent; roles, database, schemas `auth`/`app`, grants, default privileges; PostgreSQL ≥ 16 check), `scripts/db-migrate.sh` (Better Auth CLI as `auth_migrator`; Hibernate schema-update as `app_migrator`), Better Auth service on `node:http` with `/health/live`, `/health/ready` and a service-token guard on `/internal/*`, Spring Boot skeleton (fail-closed security, SPA CSRF, actuator liveness/readiness, auth-service health component), React/Vite placeholder, nginx TLS template, `scripts/dev-start.sh`, `scripts/build.sh`, `scripts/test.sh`.

**Pinned:** Node 26.15.0 (`.node-version`, `engines`), pnpm 12.29.0 (`packageManager`, frozen `pnpm-lock.yaml`), Better Auth and `auth` CLI 1.7.30, pg 8.23.1, React 19.3.1, Vite 8.4.4, @vitejs/plugin-react 6.3.1, TypeScript 7.0.2; Gradle wrapper 9.9.4, Spring Boot 4.2.0 (BOM: Spring Security 7.2.0, Hibernate 7.4.15, PostgreSQL JDBC 42.7.14, Jackson 3.1.8), Kotlin 2.5.0, bytecode 21; Gradle dependency locks for all configurations and the plugin classpath. Tested with PostgreSQL 16, OpenJDK 21, nginx 1.24.

**Tests (executed 2026-12-17 in the build container):** `scripts/test.sh` → auth-service 27/27 passed (config validation; health; `/internal/*` token guard; `auth_runtime` denied CREATE/ALTER/DROP/TRUNCATE/TEMP/other schema; sign-up survives restart and CLI re-migration), frontend typecheck passed, backend 14/14 passed (health and closed API; `app_runtime` denied DDL and `auth` reads; Hibernate schema-update creates tables as `app_migrator`, re-run and two runtime restarts keep data, runtime cannot ALTER/DROP/TRUNCATE). `scripts/build.sh` from a fresh clone succeeded (frozen lockfile; boot jar includes the frontend build).

**Manual acceptance (same container):** `db-setup.sh` run three times without errors; `dev-start.sh` brought up auth → Spring → Vite → nginx on `https://app.localhost:8443`; the page showed "Backend readiness: UP" in Chromium with no console errors (HMR over wss through nginx); `/actuator/*` is 404 through nginx; `/api/**` is 403. A user created before stopping the stack could sign in after a restart and after re-running setup and both migrations. Mailpit was not installed in the container, so the mail-sink start path is untested.

**Verified APIs (pinned packages' type declarations):** `toNodeHandler` from `better-auth/node`; `organization({ ac, roles, dynamicAccessControl, teams })`; `defaultStatements`/`ownerAc`/`adminAc`/`memberAc` from `better-auth/plugins/organization/access`; `advanced.ipAddress.ipAddressHeaders`; CLI `auth migrate --config --yes` (package `auth`, `@better-auth/cli` is deprecated). Spring: `CsrfConfigurer.spa()` (Java configurer; the Kotlin DSL in 7.2.0 has no `spa()`), `org.springframework.boot.health.contributor.AbstractHealthIndicator`, `org.springframework.boot.persistence.autoconfigure.EntityScan`, `org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration`.

**Deviations and notes:**
- Hibernate `ddl-auto=update` instead of Flyway (owner decision). It never drops, but it also cannot rename columns or change types; such changes need manual SQL until Flyway is introduced.
- nginx listens on 8443 by default (443 needs root on Linux); set `PUBLIC_PORT=443` to match production exactly. Cookies and origin behaviour are the same on any HTTPS port.
- The build and tests are verified with the Gradle 9.9.4 wrapper. The dependency locks, including `build-logic/gradle.lockfile`, were written by 9.9.4. After a Gradle upgrade, refresh them with `(cd build-logic && ../gradlew dependencies --write-locks)` and `./gradlew resolveAndLockAll --write-locks`, because `kotlin-dsl` pulls in the Kotlin version embedded in Gradle.
- The auth schema has all organization-plugin tables (including `organizationRole`) already; email verification, reset and invitations come with the mail sink in P1.
- `/api/health` (nginx → Spring readiness) is the only public health route; actuator stays on 127.0.0.1.

**Next:** owner acceptance of P0 on a local machine, then P1 walking skeleton.

2026-12-17 — P0 merged (PR 1).

## Multi-app layout — merged (PR 2, 2026-12-17, before P1)

**Owner decisions:** the apps share one login session through a shared cookie; each app has its own sign-in dialog; a central application handles sign-up, recovery and similar account functions. Repository layout: monorepo with a Gradle multi-project build (approved). See [MULTI-APP](architecture/MULTI-APP.md).

**Changed:** `backend/` and `frontend/` moved to `apps/demo/`; new `apps/account/` (backend + placeholder frontend, no schema); shared code in `platform/security` (filter chain, auth-service health) and `platform/persistence` (JPA config, schema-update profile), test helpers in `platform/testing`; Gradle conventions in `build-logic/` (included build); wrapper, `settings.gradle.kts` and `gradle.properties` at the root; per-module dependency locks. Business schema `app` and roles `app_*` replaced by one schema per app (`demo`, roles `demo_migrator`/`demo_runtime`); `db/setup.sql` split into `db/setup-database.sql` and `db/setup-app-schema.sql`. nginx serves one host name per app (`account.saas.localhost`, `demo.saas.localhost`, port 8443); unknown hosts get 421. The auth service trusts every app origin (`AUTH_TRUSTED_ORIGINS`); its `baseURL` is the account app.

**Tests (executed 2026-12-17 in the build container):** `scripts/test.sh` → auth-service 28/28, both frontend typechecks, Spring 23/23 (account health and security 4, demo health and security 4, `demo_runtime` privileges 9, schema update and data preservation 1, plus the parameterised cases). Manual: `dev-start.sh` served both apps through nginx; Chromium showed "Backend readiness: UP" on both with no console errors; an unknown host name returned 421.

**Local clean-up after pulling:** the P0 schema `app` and roles `app_migrator`/`app_runtime` are no longer used. The scripts never drop anything; remove them by hand if you like: `DROP SCHEMA app CASCADE; DROP ROLE app_migrator; DROP ROLE app_runtime;` (as superuser, in `saas_dev`, then outside it for the roles). Run `scripts/dev-secrets.sh` to create the `demo_*` passwords.

For each milestone record: commit, test commands and results, manual acceptance, measured latency where relevant, decisions, deviations, risks and next step.

## P1 Walking skeleton — merged (PR 2, 2026-12-17)

**Delivered**
- Auth service: email/password with required verification and password reset, mail through the dev mail sink (Mailpit HTTP send API, `MAIL_SINK_URL`; a failing sink fails the request). Session cookie for the parent domain (`crossSubDomainCookies`, `AUTH_COOKIE_DOMAIN`), `revokeSessionsOnPasswordReset`. `POST /internal/authorize` and `POST /internal/permissions` (service token; cookie only; organization from the request; unknown resource/action → 400; non-member → `not_member`, never 401). `src/seed.ts` + `scripts/dev-seed.sh`: verified `owner@example.test` owning `test-org`.
- `platform/security`: auth gateway (`/api/auth/**`, per-app allowlist `saas.auth-gateway.routes`, bounded body 64 KiB, 2 s connect / 10 s request timeouts, no redirects, all Set-Cookie passed back, inbound `X-Forwarded-*`/`Forwarded`/`X-Real-IP` dropped and `X-Real-IP` set from the resolved client address); `AuthServiceClient`; `TenantAuthorizationInterceptor` with `@RequiresPermission` and `TenantPrincipal` (route organization; handler without a declared permission → 403); `GET /api/organizations/{org}/permissions`; `GET /api/csrf` (issues the XSRF-TOKEN cookie; the SPA echoes the cookie value).
- Demo app: `GET /api/organizations/{org}/ping` (`customer:read`); allowlist sign-in, sign-out, get-session, organization list. Account app: allowlist adds sign-up, verify-email, send-verification-email, request-password-reset, reset-password (GET callback and POST), organization create.
- Frontends (unstyled): `packages/api-client` (typed same-origin client, CSRF, status policy); account app with sign-in, sign-up, verification landing, forgot/reset password, create organization; demo app with its own sign-in, links to the account app, organization list, ping, sign-out.

**Tests (executed 2026-12-17 in the build container, `scripts/test.sh`)**
- Auth service 43/43: config; health; token guard; runtime-role privileges; restart and CLI re-migration; parent-domain `__Secure-` cookie (HttpOnly, Secure, SameSite=Lax); verification and reset links point at the account app; unverified sign-in refused (403); authorize 401 / allowed / not_member (non-member and forged ID) / missing_permission (dynamic role) / 400 for unknown resource, action and malformed input; active organization unchanged; `/internal/permissions` equals `/internal/authorize` for every vocabulary pair; sign-out revokes on the next call; rate limiting active.
- Spring 35/35: demo — 401 without or with a forged session, 200 with the route's organization, 403 non-member, 403 forged org ID, 404 malformed org ID, 403 dynamic role without the permission, permissions hint per role; gateway sign-in sets the shared cookie, sign-out revokes on the next request, CSRF required on forwarded POSTs, untrusted Origin refused, demo forwards no account routes, path traversal to `/internal` rejected; auth outage → 503 on tenant routes, permissions and gateway while readiness stays up; spoofed `X-Real-IP`/`Forwarded`/`X-Forwarded-Host` never reach the auth service; account — account routes forwarded, no tenant routes; plus the P0 health, privilege and schema tests.
- **Latency** (`AuthorizationLatencyTest`, 500 sequential pings after 50 warm-up, end to end Spring → `/internal/authorize` → Better Auth → PostgreSQL 16, 4-core container): **p50 8.3 ms, p95 13.6 ms**, max 28.8 ms (final run; an earlier run gave p50 7.0 ms, p95 12.0 ms). `/internal/permissions` makes one check per vocabulary pair (19 pairs) and is noticeably slower; it is a UI hint, fetched once per organization view.

**Manual acceptance (same container, Chromium via Playwright through nginx)**: sign-up in the account app → unverified sign-in refused in the demo app → verification link (host `account.saas.localhost`) → sign-in in the account app → cookie `__Secure-better-auth.session_token`, domain `.saas.localhost`, Secure, HttpOnly, SameSite=Lax; XSRF-TOKEN host-only per app → organization created → demo app already signed in (shared session) → ping "pong" → sign-out in the demo app also signs out the account app → forgot password from the demo app's link → reset link opens the account app → new password works in the demo app. No console errors. Spoofed `X-Forwarded-For`/`X-Real-IP` through nginx did not reset Better Auth's sign-in rate limit (401, 401, 401, then 429).

**Browser e2e suite (2026-12-17)**: the manual flows above are now automated in `e2e/` (Playwright 1.66.0, run with `scripts/e2e.sh` against the running stack, mail read through Mailpit's API `GET /api/v1/messages` and `GET /api/v1/message/{ID}`, checked against Mailpit's openapi.json). The 4 tests are: verification mail and link, shared session with ping "pong", shared sign-out, and password reset (old password 401, new one works). In this container they passed twice through nginx, with the test mail sink standing in for Mailpit. Not yet run against a real Mailpit.

**Decisions and deviations**
- Mail sink via Mailpit's HTTP API instead of SMTP (no mail library). Tests use a stand-in (`auth-service/test/mail-sink.ts`).
- Effective permissions at `GET /api/organizations/{org}/permissions`, excluded from the single-permission interceptor; it requires membership itself.
- Frontend router not chosen yet: the P1 shells switch on the pathname. Pick the router with P2's organization routes.
- Spring tests create users directly at the auth service and mark them verified in the database; the email round trip is covered by the auth-service tests and the manual run.
- Not verified: expired-session rejection (needs a short-lifetime test profile); Firefox and Safari with the `.saas.localhost` parent-domain cookie (Chromium only); Mailpit itself (stand-in only).

**Next:** owner acceptance, then P2.

## P2 (part 1) Superusers, invite-only accounts, tenant slugs — merged (PR 6, 2026-12-18)

Owner decisions and design: [ACCOUNTS-AND-TENANTS](architecture/ACCOUNTS-AND-TENANTS.md). Better Auth 1.7.30 behaviour relied on was read in its source: `disableSignUp` (`api/routes/sign-up`), `allowUserToCreateOrganization` and creator-is-owner (`organization/routes/crud-org`), invitation accept/get checks, `invitationExpiresIn`, `cancelPendingInvitationsOnReInvite` (`organization/routes/crud-invites`), member endpoints requiring membership (`crud-members`).

**Delivered**
- Auth service: `user.platformRole` (`user`, `superadmin`, `superviewer`; not settable through the API); superuser rules in `/internal/authorize` and `/internal/permissions` with an audit log line; sign-up and `/organization/create` closed; invitations 48 h with mail to `/invite/<id>`; plugin `platform.ts` with `/invitation/details`, `/invitation/sign-up` (rate-limited 3 per 10 s) and the superuser `/platform/*` endpoints (organizations, create, members, invite, update-member-role, remove-member, cancel-invitation) with the last-owner rule; `src/users.ts`, `scripts/platform-user.sh`; seed with owner (two organizations), superadmin and superviewer.
- Spring: allowlists per app (sign-up removed; invitations, member and platform administration in the account app; `platform/organizations` in every app); `SpaWebConfig` serves `index.html` for client routes, never for `api/` or `actuator/` or missing assets. `TestAuth` creates users through `/invitation/sign-up`.
- Frontends on TanStack Router 1.171.0 (code-based routes): demo app `/` (sign-in, picker or direct open) and `/o/$slug` (switcher, ping, "No access"); account app `/`, `/forgot-password`, `/reset-password`, `/invite/$invitationId`, `/o/$slug/members` (members and invitations for members and superadmins, read-only for superviewers), and organization creation for superadmins. Shared `packages/ui` (sign-in form, picker, switcher, platform badge).

**Tests (this container)**
- `scripts/test.sh`: auth service 59/59 (28 new: superuser matrix, platform role not settable, organization creation, invitation sign-up and accept, expired/cancelled/used/wrong-address invitations, 48 h expiry, several organizations, platform member administration and last owner, superviewer and member refusals); Spring 39/39 (new: superusers on ping, account gateway routes, SPA fallback).
- `scripts/e2e.sh` through nginx with the stand-in mail sink: 6/6, twice (invite-only onboarding to `/o/<slug>`, owner invites a member, "No access", shared sign-out, password reset, picker and switcher, superviewer read-only).

**Decisions and deviations**
- `additionalFields.platformRole` instead of Better Auth's admin plugin (smaller surface; no impersonation or user-creation endpoints).
- Spring test users come from invitations written to the database, so no sign-up path is needed in tests.

**Not yet (rest of P2):** role administration UI and policy (create, edit, assign custom roles; who may manage roles), role-change revocation test by members, rejecting an invitation in the UI. Done in part 2 below.

## P2 (part 2) Custom roles and declining invitations — merged (PR 7, 2026-12-18)

Better Auth 1.7.30 behaviour relied on, read in `plugins/organization/routes/crud-access-control.mjs` and `crud-members.mjs`: create/update-role require `ac` permissions and refuse permissions the caller lacks; only resources are validated, not actions; delete-role refuses pre-defined roles and roles assigned to members but not roles named by pending invitations; update-role can rename a role without touching members; update-member-role and invite-member only stop non-owners from assigning `owner`, so a non-owner could assign any custom role.

**Delivered**
- Auth service: vocabulary and built-in roles moved to `src/access.ts`; admins keep `ac: read` only. Plugin `src/roles.ts`: before-hooks that refuse assigning or inviting with a role beyond the caller's permissions (owners exempt), renames, unknown actions, the `team` resource and deleting roles used by pending invitations; `GET /roles/catalog`; superadmin `/platform/organization/create-role`, `update-role`, `delete-role` (refuse roles in use, audit-logged).
- Account app: `/o/$slug/roles` (role table with permissions and member counts; create, edit and delete for owners and superadmins; read-only otherwise); members page role pickers and the invite form offer only assignable roles; members whose role the caller cannot assign are shown read-only. Home page lists the user's open invitations with "Decline"; the invitation page has "Decline". Favicons for both apps.
- Spring: account allowlist adds `roles/catalog`, `organization/create-role`, `update-role`, `delete-role` and the platform role endpoints.

**Tests (this container)**
- `scripts/test.sh`: auth service 66/66 (7 new in `roles.test.ts`: owner-only role management, invalid definitions and renames, admin escalation by role change and invitation, catalog per caller, role change revoked on the next request, roles in use, superadmin role endpoints); Spring 40/40 (new: custom role routes forwarded).
- `scripts/e2e.sh`: 9/9 (new: custom role create, edit, assign and in-use; admin read-only; declining from home and invitation page). A walkthrough as superadmin, superviewer, owner and plain member over every account and demo page found no alerts or browser errors.

**Decisions:** role-management policy as recorded in ARCHITECTURE ("only owners manage roles"); admins may assign custom roles within their own permissions; no renames; roles in use (members or pending invitations) cannot be deleted; cap 20. Declining needs the invited account to be signed in; without an account the invitation expires.

**Next:** owner review, then P3 (security hardening).

## P3 Security hardening — merged (PR 8, 2026-12-18)

Already in place from P1: SPA CSRF on every write including the auth gateway, Better Auth's Origin check, the trusted client IP (nginx, then X-Real-IP from Spring), gateway timeouts and body bound, nginx without access logs. P3 closes the rest. APIs used were checked in the pinned sources: Spring Security 7.2 `HeadersConfigurer` (CSP, referrer, permissions, COOP, CORP), Better Auth 1.7.30 `rateLimit.customRules` and default special rules (`api/rate-limiter`), and its logger (`@better-auth/core` `createLogger`: a custom `log` receives the message and the extra arguments separately).

**Delivered**
- Spring (`platform/security`): `RequestGuardFilter` (fetch metadata: cross-site and same-site writes 403; bodies over 256 KiB 413, undeclared length 411); security headers with a strict CSP on every response; Tomcat connection timeout 20 s.
- Auth service: `/api/auth` bodies over 64 KiB 413, chunked 411; rate limits for invitations and organization creation (10 per minute); Better Auth logs reduced to messages (no arguments: no user IDs, emails or database values).
- Dev stack: `DEV_FRONTEND=built` serves the production frontend from Spring, so the CSP applies locally; nginx proxy timeouts.
- Playwright walkthrough (`e2e/tests/walkthrough.spec.ts`): every account and demo page as superadmin, superviewer, owner and plain member; fails on error alerts, failed requests, browser errors and CSP violations.

**Tests (this container)**
- `scripts/test.sh`: auth service 70/70 (4 new: log hygiene, body limits, rate limits, expired session); Spring 46/46 (6 new: headers and CSP, CSRF matrix with no effect, fetch metadata, body size, expired session, log hygiene).
- `scripts/e2e.sh` against `DEV_FRONTEND=built` (strict CSP): 12/12; walkthrough against the Vite dev server: 3/3.

**Decisions and deviations**
- The CSP is sent by Spring, not nginx, so it is tested with the app; the Vite dev server serves without it (hot reload needs inline scripts).
- A Spring Origin allowlist was not added: CSRF tokens, fetch metadata and Better Auth's Origin check cover it without per-app origin configuration.
- Rate limits stay in Better Auth's memory storage (one process). Shared storage is a deployment task.

**Next:** owner review, then P4 (tenant CRUD).

### Dev logging and IDE debugging (added to the P3 PR, 2026-12-18)
- `DEV_LOG_SQL` / `DEV_LOG_AUTH`: SQL statements (text only) and auth calls with durations, plus one summary line per request, in Spring (`DevLogging.kt`: DataSource proxy, auth client and gateway) and the auth service (`src/devlog.ts`: pg client wrapper, AsyncLocalStorage per request). Off by default; tested in `DevLoggingTest`.
- `.run/` IntelliJ configurations for both Spring apps and the auth service; `DEV_EXTERNAL` leaves services out of `dev-start.sh` so the IDE can run them.

**Measured** (dev stack, `owner@example.test` with 14 organization memberships, 2026-12-18). Opening `https://demo…/o/test-org` and pressing Ping:

| Request | Auth calls (Spring) | SQL in the auth service | SQL in the demo app |
|---|---|---|---|
| `GET /api/auth/get-session` | 1 | 2 (session, user) | 0 |
| `GET /api/auth/organization/list` | 1 | 2 + one per organization (16) | 0 |
| `GET /api/organizations/{id}/ping` | 1 (`/internal/authorize`) | 7 (session and user twice, member, user, organization roles) | 0 |

Two findings, not changed yet: Better Auth's `organization/list` loads each organization separately (N+1), and `/internal/authorize` resolves the session twice (once for the session, once inside `hasPermission`). Both are cheap at this size (1 to 2 ms per statement locally); candidates for P8 if they matter.

## P4 (part 1) Customers — merged (PR 8, 2026-12-18)

The first tenant entity, and the owner's request to see a custom role at work on real data.

**Delivered**
- Demo app: `Customer` entity (24-hex ObjectId, `organization_id`, `@Version`, check constraint on the ID, unique `(organization_id, id)` as the target of project foreign keys), `CustomerRepository` extends `Repository` with scoped finders only, service with validation and version checks, REST API under `/api/organizations/{org}/customers` guarded by `customer:read|create|update|delete`.
- Platform: `ApiException` with a handler (404, 422 `{errors}`, 409 `{currentVersion}`, 400 without parser details) and `ObjectIds.new()`.
- Demo frontend: customers list with search, create, view and edit, delete with confirmation; offers only what the permissions hint allows; edit conflicts keep the user's edits ("Save my version anyway" or "Discard my edits and reload").
- `scripts/test.sh` now runs every schema migration (`db-migrate.sh all`) before the Spring tests.

**Tests (this container)**
- `scripts/test.sh`: auth service 70/70; Spring 56/56 (new `CustomerApiTest`, 8 tests: CRUD, 409 with current version, 422 fields, other tenant's customer 404 and its list 403, malformed IDs 404, a custom role with `customer:read` that gains `update` on the next request, DB constraints, repository rule).
- `scripts/e2e.sh`: 13/13 against the Vite dev server and against `DEV_FRONTEND=built` (strict CSP). New flow: owner creates and edits a customer; `customer-editor` (read) sees it read-only; the owner grants update in the account app; the member edits, and a second tab gets the conflict and saves anyway. The walkthrough covers the customers pages for every role.

**Decisions and deviations**
- `id` is `varchar(24)` with a check constraint, not `char(24)`: Hibernate's schema validation expects `varchar` for a `String`.
- Delete takes the version as a query parameter (no body on DELETE).
- After pulling, run `scripts/db-migrate.sh demo` to create the `customer` table in the dev database.

**Next:** P4 part 2, projects (composite foreign key to customers, nested deep links).

## P4 (part 2a) Fewer auth calls and SQL — merged (PR 9, 2026-12-18)

Owner request: cut auth calls, permission checks and SQL per page drastically without giving up revocation or flexibility. Design: Claude Doc "Fewer auth calls and SQL per page". Owner decision: database notifications keep the cache exact.

**Delivered**
- Auth service: authorization context (`src/context.ts`) with in-process permission evaluation; cache (`src/cache.ts`) cleared by Postgres triggers (`db/auth-notify.sql`, applied by `db-migrate.sh auth`) through `LISTEN/NOTIFY`, with a per-request barrier; `/internal/authorize` and `/internal/permissions` on it; new `/internal/context`. Readiness includes the listener.
- Spring: `GET /api/me[?org=<slug>]` (both apps).
- SPAs: both apps start each page from `/api/me` instead of get-session, the organization list and the permissions hint.

**Measured** (dev stack, owner@example.test with 14 memberships, demo `/o/test-org`, Ping, then Customers; `DEV_LOG_SQL=true DEV_LOG_AUTH=true`):

| | Before | After |
|---|---|---|
| Calls from the browser to open the page | 3 (get-session, organization list, permissions) | 1 (`/api/me`) |
| SQL in the auth service to open the page | ~130 | 2 on the first call, 0 after |
| Each API call (`/internal/authorize`) | 7 SQL, ~10 ms | 0 SQL, 1 to 2 ms |
| Navigating within the organization (Customers) | 1 permissions call, 112 SQL | no extra call |

Every request also runs one `SELECT 1` on the listening connection (the barrier); it reads no table.

**Tests (this container):** auth service 80/80 (new `context.test.ts`: 200 parity checks against Better Auth, warm requests without database access, 8 revocation cases, listener loss); Spring 60/60 (new `MeEndpointTest`); Playwright 13/13.

**After pulling:** run `scripts/db-migrate.sh auth` once to install the triggers.

Also in this part:
- The account home page gets its open invitations with `GET /api/me?invitations=true` (from the cache, invalidated by a trigger on `invitation`) instead of Better Auth's `list-user-invitations`, which read the whole table: 1 call and 0 SQL when warm.
- Customer name search: trigram GIN index `customer_name_trgm_idx` on `upper(name)`, in `apps/demo/backend/src/main/resources/db/schema-extras.sql` (run by `db-migrate.sh` after Hibernate's update). With 100,000 customers in one organization: 120 ms to 0.7 ms; a rare term 35 ms to 0.4 ms. `pg_trgm` lives in schema `extensions`, created by `db-setup.sh`.
- **After pulling these:** run `scripts/db-setup.sh` (as the Postgres superuser, for `pg_trgm`), then `scripts/db-migrate.sh`.

**Follow-up, deliberately not done now (owner decision 2026-12-18):** the account app's members and roles pages still call Better Auth directly (`organization/list-members`, `roles/catalog`): 6 to 7 SQL statements per call, not cached, because Better Auth reads session, user and member again for every endpoint. When those pages are rebuilt in the designed app, give them our own read endpoint in the auth service (for example `/internal/members` behind a Spring route), answered from the authorization cache: members of an organization with names and roles, and the role catalog, evicted by the existing `member`, `user` and `organizationRole` notifications. Writes (invite, change role, remove) stay on Better Auth's endpoints. Other option considered: Better Auth `secondaryStorage` backed by our cache.

**Next:** P4 part 2b, projects.

## P4 (part 2b) Projects and organization codes — merged (PR 10, 2026-12-19)

**Owner decisions (2026-12-18):** business tables name the tenant column `org` and store the organization's **4-character code** (e.g. `ACME`; a letter first, then letters or digits) instead of its ID; codes are unique and never change; dev data may be thrown away. A customer with projects cannot be deleted (no cascade).

**Delivered**
- Organization codes: `db/auth-org-code.sql` (applied by `db-migrate.sh auth`) adds the rules to Better Auth's `organization.code`: filled in for existing organizations, `^[A-Z][A-Z0-9]{3}$` (a letter, then letters or digits), unique, a trigger suggests one from the name when an insert has none and refuses any change. `/platform/organization/create` takes an optional code. Codes show in the organization picker and switcher, and in `/api/me`.
- The auth service returns `organizationCode` with every allowed authorization; Spring checks it and exposes it as `TenantPrincipal.org`.
- Business API paths use the code: `/api/organizations/ACME/...`. Spring sends `organizationCode` to `/internal/authorize` and `/internal/permissions`; the auth service resolves codes through a cache cleared on any organization change. Unknown code 403, malformed 404 (IDs are no longer accepted there).
- Slugs start with a letter: at creation, on rename through Better Auth (`beforeUpdateOrganization`) and by a database check (`NOT VALID`, so an old slug starting with a digit stays readable).
- Customers and projects use `org` (the code) as tenant key; projects reference customers with the composite foreign key `(org, customer_id) → customer (org, id)`; trigram index on project names.
- Projects API `/api/organizations/{org}/projects` (`project:*`): list (by customer, name search), get, create, update (customer fixed), delete, optimistic locking. Deleting a customer with projects: 409 `has_projects`.
- Demo UI: Projects page with search, projects on each customer page, new project from a customer or with a customer choice, nested deep links `/o/{slug}/customers/{id}/projects/{projectId}` falling back level by level with a notice.

**SQL per request (dev log):** customer, customer list, project, project list, and the projects of one customer: 1 auth call (0 SQL in the auth service when warm) and 1 SQL each. Without search text, lists use no name filter (no `LIKE '%%'`); the customer check behind `?customerId=` runs only when the list is empty.

**Tests (this container):** auth service 92/92; Spring 68/68 (new `ProjectApiTest`: CRUD, 422, 409, cross-tenant read/write/list/reference, database refusal of a foreign customer, delete guard, custom role with project rights only); Playwright 14/14 (new projects flow with deep-link fallbacks; walkthrough includes the projects pages for every role).

Also in this part: the dev nginx kept Vite's HMR WebSocket on the default 60 s read timeout. A background tab sends Vite's 30 s pings late (browsers throttle its timers), nginx closed the socket, and Vite reloaded the page on reconnect: requests without clicks. The frontend location now has 1 h timeouts and repeats the forwarding headers (a location with its own `proxy_set_header` inherits none).

**After pulling:** throw away the demo data and migrate: `psql -d saas_dev -c "DROP TABLE IF EXISTS demo.project, demo.customer CASCADE"`, then `scripts/db-migrate.sh` (adds the codes and creates the new tables).

## P6 Designed components — merged (PR 11, 2026-12-19)

**Owner decisions (2026-12-19):** Preline behind typed React wrappers (P5); the current look is not the final design, so components take their look from theme tokens only and a new design replaces the theme, not the components.

**Delivered**
- `packages/ui`: the P5 wrappers (select with search, groups and tags, dialog and stacked sheets, tabs with error counts, action menu, tooltip, toast, data table) with their Preline workarounds, plus button, badge, alert, empty/loading/error states, confirm and discard dialogs, and form helpers: typed fields, German money input, error summary linked to the fields, 422 mapping (`applyServerErrors`), per-form field ids (`FieldIdPrefix`, so stacked sheets never share an id). The sign-in form, organization picker and switcher are restyled on them.
- Theme: `packages/ui/src/styles.css` (daisyUI light and dark). Two tokens are darkened there because daisyUI's default light theme fails WCAG AA contrast (axe).
- Demo app: shell (top bar, organization switcher, permission-aware navigation, page header with breadcrumbs). Customers and projects as URL-driven sheets: `/o/{slug}/customers/{id}/projects/{projectId}`, deepest valid level wins with a notice. Lists with search, server-side sort and paging in the URL. Customer sheet with tabs (General, Contacts, Projects), contacts as a field array (add, reorder, remove, max 20), industry from a grouped catalogue. Project sheet with status, German money budget and grouped labels.
- Behaviour in both sheets: strict dirty navigation (Escape, Close, Cancel, links and browser back ask "Discard changes?"), Undo to the last saved state (focus moves into the form), one request per double-click, 422 errors on their fields with tab counts and a focused summary, 409 keeps the edits with "Save my version anyway" or "Discard my edits and reload", targeted refresh after a write.
- Demo backend: `industry` and `contacts` on customers (element collection, ordered), `budget` (NUMERIC(14,2), decimal string in JSON) and `labels` on projects, validated against `catalogue.json` (shared with the frontend), sort parameters for customers.
- Account app: restyled on the same components; removing members, cancelling invitations and deleting roles now confirm first.
- `/catalogue` in the demo app, dev build only (left out of the production bundle).

**Fixed on the way:** Zod 4 probes for eval with `new Function()` when a schema is created, which the strict CSP reports as a violation even though Zod catches it; `src/zod-config.ts` sets `z.config({ jitless: true })` before any schema exists. The error summary never appeared, because validation ran through `trigger()` (no submit count); saves now go through `handleSubmit`. A missing project's notice showed twice (list and sheet).

**Tests (this container):** auth service 92/92; Spring 72/72 (contacts and industry, sort and paging, budget and labels); Playwright 18/18 against Vite and 18/18 against the built frontend under the strict CSP. New `ui.spec.ts`: keyboard open and focus return, strict dirty navigation incl. browser back, Undo, field array with a server 422 on its field and tab, one request per double-click, German money input and labels after a reload, and axe (WCAG 2.1 A/AA) on 12 pages and sheets with no violations. The walkthrough now also opens the new-customer sheet for every role.

**After the owner's review (2026-12-19):** the footer buttons flickered after a save. Three causes, all fixed: sheets were keyed by record version, so every save rebuilt the whole sheet (now keyed by record; `useFollowLoaded` takes the loaded values into a clean form, and "Discard my edits and reload" into a dirty one); a busy save disabled the other footer buttons (no longer); and a busy button turned grey and dropped the focus (it now refuses clicks with `aria-disabled`, keeps its look and focus, and shows a spinner only after 300 ms, without changing width). The e2e runs left their `e2e-*` organizations and users behind (95 by then): `scripts/e2e-clean.sh` removes them, and `scripts/e2e.sh` runs it before every run (`E2E_KEEP=1` keeps them). Playwright 19/19 on Vite and on the built frontend.

**Switched to Base UI (owner, 2026-12-19):** after the review the owner replaced Preline with Base UI (`@base-ui/react` 1.9.0, not 1.10.0: that release was under a day old and pnpm's minimum release age refuses it). Select and multi-select (`Combobox`), dialogs and sheets (`Dialog`, `AlertDialog`), tabs, menu and tooltip are rewritten on it with the same props, so no screen changed its use of them; `preline.ts` and the five Preline plugins are removed (`spikes/b-preline` stays as the P5 record). API source: the docs shipped in the pinned package (`node_modules/@base-ui/react/docs`). Found and fixed while switching: a nested project sheet beside the customer sheet made the two modal dialogs hide each other from assistive technology (now passed as `nested` into the parent sheet); on a phone, the top bar and the customers table made the page scroll sideways by 92 px (top bar wraps; the table scrolls in its own focusable region). New `mobile.spec.ts` in a `mobile` Playwright project (Pixel 7: touch, 412 px). Playwright 21/21 against Vite and 21/21 against the built frontend under the strict CSP; `scripts/test.sh` again: auth service 92/92, Spring 72/72.

**Fresher theme (owner feedback 2026-12-19):** the owner found the text small, the grey background dull and the customer form plain. Theme only, still tokens: an own daisyUI theme `saas` in `packages/ui/src/styles.css` (white surfaces on a light blue-tinted base, indigo primary, larger radii), Inter as a self-hosted variable font (`@fontsource-variable/inter` 5.3.2, OFL; served from `'self'`, so the CSP is unchanged), base font 17 px, a primary-coloured top bar in both apps, sheets with a white header (primary accent line) and footer around a tinted body, and `FormSection` cards (title plus two-column grid) for the customer and project forms. Tables sit on a white card. axe found two dimmed greys on the new white surfaces (table headers, field hints); both are darkened like the tabs. Playwright 21/21 on Vite and on the built frontend. Screenshots: project files `screens/theme-2026-12-19/`.

**Bundle:** demo app 197 kB gzip JavaScript with Base UI (188 kB with Preline); account app 118 kB. Earlier figure: demo app 188 kB gzip JavaScript (Vite warns about the 633 kB raw chunk; route-level splitting can come with the designed app).

**Not done in PR 11:** icons, the account app's sheets and its cached read endpoint, and the router split followed in the next part (below). A manual screen-reader check (VoiceOver or NVDA) still needs a person.

**After pulling:** `pnpm install`, then `scripts/db-migrate.sh demo` (new columns and the contact and label tables).

## P6 (rest) Account app on sheets — in review

**Owner asks (2026-12-19):** "use the sheet model for creation and editing where it makes sense", including the account app; the follow-ups from the earlier reviews (own cached read endpoint for the members and roles pages, router split, one shared sheet-save hook, Lucide icons).

**Delivered**
- **One cached read for the members and roles pages:** `GET /api/organizations/{code}/administration` (account app, `OrganizationAdminController`) calls the auth service's new `POST /internal/organization-admin`, answered from the authorization cache: members with email, name and role, pending invitations (only for those who may invite; `null` otherwise), what the caller may change (`canInvite`, `canCancelInvitations`, `canUpdateMembers`, `canRemoveMembers`) and the role catalog (`roleCatalog()`, the same function `/roles/catalog` uses). Two new cache stores (members and pending invitations per organization); invitation notifications now carry the organization, so only that organization's list is evicted. Like the permissions hint it is excluded from the tenant interceptor (no single permission; the auth service checks membership: 403 otherwise, 404 for a malformed code, and 404 in the demo app, which has no such route). A warm load runs no SQL; before, the members page cost 2 uncached Better Auth calls with 6 to 7 SQL statements each. Writes stay on Better Auth's and `/platform`'s endpoints. The client's `list` and `catalog` calls are removed.
- **Account app on sheets**, each with its own URL over the page it belongs to: new organization (`/organizations/new`, superadmins), invite member (`/o/{slug}/members/invite`), one member's role and removal (`/o/{slug}/members/{memberId}`), new role and one custom role's permissions and deletion (`/o/{slug}/roles/new`, `/o/{slug}/roles/{role}`). Same behaviour as the demo sheets: dirty-guard, one submit at a time, error summary, known server errors on their field (slug or code taken, role name taken, already a member or invited), toasts. The members and roles pages, the home page's invitations and the top bar follow the demo app's shell (primary top bar with organization switcher, page navigation, white cards). React Hook Form + Zod now in the account app too (same pinned versions as the demo app).
- **`useSheetForm`** in `packages/ui/src/sheet/sheet-form.tsx` (with `useLeaveGuard`, `useFollowLoaded`, `ConflictAlert`, moved from the demo app's `record-form.tsx`): busy state, single flight, server error, 409 conflict, field errors, leave-guard. The demo customer and project sheets and all account sheets use it. When the server's errors are put on the fields, the alert above the form only says "Please correct the marked fields." instead of repeating them.
- **Router split:** demo `router.tsx` (727 lines) into `routes/root.tsx`, `organization.tsx`, `customer-routes.tsx`, `project-routes.tsx`; account `router.tsx` (834 lines) into `routes/home.tsx`, `recovery.tsx`, `invitation.tsx`, `organization.tsx`, `members.tsx`, `roles.tsx`, plus `shell.tsx`, `errors.ts`, `forms.ts`. Each `router.tsx` now only builds the route tree.
- **Icons:** `lucide-react` 1.94.0 (ISC, no dependencies) in `packages/ui`, used only through `Icon` (`components/Icon.tsx`), which maps meanings (`add`, `delete`, `members`…) to Lucide icons, so the final design can change the set in one file. `Button` takes `icon`; used in navigation, page actions, sheet footers, alerts, sort headers, close and chip-remove buttons. Icons next to text are `aria-hidden`.

**Tests (this container):** auth service 98/98 (new `organization-admin.test.ts`: owner, plain member, superviewer and superadmin, outsiders, unknown code, catalog parity with `/roles/catalog`, changes visible on the next read); Spring 75/75 (new `OrganizationAdminTest`, plus the 404 in the demo app); Playwright 22/22 against Vite and 22/22 against the built frontend under the strict CSP. `account-flows.spec.ts` now drives every account sheet (validation on the slug field, role name taken on its field, discard on cancel, role change, a role in use cannot be deleted, an admin is offered no owner role); the walkthrough opens the three account sheets as every seeded role; axe runs on the invite and new-role sheets (also with errors) and a member's sheet; `mobile.spec.ts` checks the account pages and sheets on the phone.

**Bundle:** demo app 201 kB gzip JavaScript; account app 195 kB (was 118 kB: Base UI's combobox and dialog, React Hook Form and Zod now load there too).

**After pulling:** `pnpm install`, then `scripts/db-migrate.sh auth` (the invitation notification now carries the organization).

## Open follow-ups

- **Several auth service instances** (P8): rate limits are per process today; move them to database storage, point Spring at a load balancer, and keep the listener on a direct Postgres connection. Details in the Claude Doc "Fewer auth calls and SQL per page".
- **Tag `v0.1.0`** on the PR 5 merge commit `0cba4dc` has to be pushed by the owner (this build container cannot push tags).
- **Owner's local checks** still open from P0: Mailpit, Safari with `*.saas.localhost`, nginx on 8443 vs 443.
