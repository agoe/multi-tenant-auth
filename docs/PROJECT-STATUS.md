# Project status

2026-12-17 — r1 documentation baseline proposed (drafted in a ChatGPT session).

2026-12-17 — r2 review and revision. Better Auth claims checked against the main-branch source and docs (latest npm release 1.7.30); see [REVIEW-CHANGES](REVIEW-CHANGES.md). P1 became a walking skeleton through Spring to Better Auth.

2026-12-17 — r3. The owner's modern-spring-ui starter added as a server-rendered frontend candidate, based on the owner's summary (code not inspected). Frontend decision moved to a P2 spike; P1 is backend only. Owner decisions pending: frontend approach (via spike), ID format, Gradle checksum verification.

2026-12-17 — r4. Owner decisions: React TSX frontend; modern-spring-ui is the functional reference only; component behaviour (own React components on daisyUI vs Preline) is an open P5 evaluation; Gradle artifact checksum verification skipped (as ADR 0026). Roadmap order restored to r2. ID format still open.

2026-12-17 — ID format decided: 24-hex ObjectId strings, as in modern-spring-ui.

2026-12-17 — PostgreSQL runs as an existing local install, not in Docker. Tests use throwaway databases on the local install; no Testcontainers.

2026-12-17 — Owner decision: no Flyway for the start. Hibernate maintains the business schema (`ddl-auto=update`) in an explicit step with the app migration role; the runtime validates.

## P0 Foundation — implemented, awaiting owner acceptance (2026-12-17)

**Delivered:** `db/setup.sql` + `scripts/db-setup.sh` (idempotent; roles, database, schemas `auth`/`app`, grants, default privileges; PostgreSQL ≥ 16 check), `scripts/db-migrate.sh` (Better Auth CLI as `auth_migrator`; Hibernate schema-update as `app_migrator`), Better Auth service on `node:http` with `/health/live`, `/health/ready` and a service-token guard on `/internal/*`, Spring Boot skeleton (fail-closed security, SPA CSRF, actuator liveness/readiness, auth-service health component), React/Vite placeholder, nginx TLS template, `scripts/dev-start.sh`, `scripts/build.sh`, `scripts/test.sh`.

**Pinned:** Node 26.15.0 (`.node-version`, `engines`), pnpm 12.29.0 (`packageManager`, frozen `pnpm-lock.yaml`), Better Auth and `auth` CLI 1.7.30, pg 8.23.1, React 19.3.1, Vite 8.4.4, @vitejs/plugin-react 6.3.1, TypeScript 7.0.2; Gradle wrapper 9.9.4, Spring Boot 4.2.0 (BOM: Spring Security 7.2.0, Hibernate 7.4.15, PostgreSQL JDBC 42.7.14, Jackson 3.1.8), Kotlin 2.5.0, bytecode 21; Gradle dependency locks for all configurations and the plugin classpath. Tested with PostgreSQL 16, OpenJDK 21, nginx 1.24.

**Tests (executed 2026-12-17 in the build container):** `scripts/test.sh` → auth-service 27/27 passed (config validation; health; `/internal/*` token guard; `auth_runtime` denied CREATE/ALTER/DROP/TRUNCATE/TEMP/other schema; sign-up survives restart and CLI re-migration), frontend typecheck passed, backend 14/14 passed (health and closed API; `app_runtime` denied DDL and `auth` reads; Hibernate schema-update creates tables as `app_migrator`, re-run and two runtime restarts keep data, runtime cannot ALTER/DROP/TRUNCATE). `scripts/build.sh` from a fresh clone succeeded (frozen lockfile; boot jar includes the frontend build).

**Manual acceptance (same container):** `db-setup.sh` run three times without errors; `dev-start.sh` brought up auth → Spring → Vite → nginx on `https://app.localhost:8443`; the page showed "Backend readiness: UP" in Chromium with no console errors (HMR over wss through nginx); `/actuator/*` is 404 through nginx; `/api/**` is 403. A user created before stopping the stack could sign in after a restart and after re-running setup and both migrations. Mailpit was not installed in the container, so the mail-sink start path is untested.

**Verified APIs (pinned packages' type declarations):** `toNodeHandler` from `better-auth/node`; `organization({ ac, roles, dynamicAccessControl, teams })`; `defaultStatements`/`ownerAc`/`adminAc`/`memberAc` from `better-auth/plugins/organization/access`; `advanced.ipAddress.ipAddressHeaders`; CLI `auth migrate --config --yes` (package `auth`, `@better-auth/cli` is deprecated). Spring: `CsrfConfigurer.spa()` (Java configurer; the Kotlin DSL in 7.2.0 has no `spa()`), `org.springframework.boot.health.contributor.AbstractHealthIndicator`, `org.springframework.boot.persistence.autoconfigure.EntityScan`, `org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration`.

**Deviations and notes:**
- Hibernate `ddl-auto=update` instead of Flyway (owner decision). It never drops, but it also cannot rename columns or change types; such changes need manual SQL until Flyway is introduced.
- nginx listens on 8443 by default (443 needs root on Linux); set `PUBLIC_PORT=443` to match production exactly. Cookies and origin behaviour are the same on any HTTPS port.
- The Gradle wrapper has no `distributionSha256Sum` yet: the build container could not reach downloads.gradle.org, so the 9.9.4 checksum could not be fetched, and the build was verified with Gradle 8.14.3. Run `./gradlew --version` once locally and add the checksum.
- The auth schema has all organization-plugin tables (including `organizationRole`) already; email verification, reset and invitations come with the mail sink in P1.
- `/api/health` (nginx → Spring readiness) is the only public health route; actuator stays on 127.0.0.1.

**Next:** owner acceptance of P0 on a local machine, then P1 walking skeleton.

For each milestone record: commit, test commands and results, manual acceptance, measured latency where relevant, decisions, deviations, risks and next step.
