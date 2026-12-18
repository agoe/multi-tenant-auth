# Spring SaaS prototype

Greenfield reference implementation for a secure multi-tenant SaaS platform: several apps (React/TSX SPA + Spring Boot/Kotlin each) sharing one private Better Auth service and one login session, on PostgreSQL with a separate schema for auth and for each app. Current state: **P0 to P3 (P2: superusers, invite-only accounts, tenant slugs, custom roles; P3: security hardening)** (see [PROJECT-STATUS](docs/PROJECT-STATUS.md)).

Start with [ARCHITECTURE](docs/ARCHITECTURE.md), [MULTI-APP](docs/architecture/MULTI-APP.md), [ACCOUNTS-AND-TENANTS](docs/architecture/ACCOUNTS-AND-TENANTS.md), [REQUIREMENTS](docs/REQUIREMENTS.md), [ROADMAP](docs/ROADMAP.md) and [PROJECT-STATUS](docs/PROJECT-STATUS.md). What changed in each revision and why: [REVIEW-CHANGES](docs/REVIEW-CHANGES.md). Implementation guidance is in [AGENTS.md](AGENTS.md). Existing application migration is explicitly excluded.

## Layout
| Path | What |
|---|---|
| `auth-service/` | Better Auth on `node:http` (TypeScript run directly by Node 26), pg Pool on schema `auth`; one service for all apps |
| `apps/account/` | Central account app: invitations (invite-only accounts), recovery, organization and member administration (backend + frontend) |
| `apps/demo/` | Customers-and-projects prototype (backend + frontend), schema `demo` |
| `platform/` | Shared Kotlin modules: `security`, `persistence`, `testing` |
| `build-logic/` | Gradle convention plugins |
| `db/` | Idempotent database, schema, role and grant setup |
| `dev/nginx/` | Local TLS front door templates (one host name per app) |
| `scripts/` | Setup, migration, build, test and dev-stack scripts |

## Prerequisites
PostgreSQL 16 or newer (local install), JDK 21 or newer, Node 26.15.0 with pnpm 12.29.0 (`npm i -g pnpm@12.29.0`), nginx, openssl (or mkcert for a trusted certificate). Optional now, needed from P1: [Mailpit](https://mailpit.axllent.org/).

## First run
Full walkthrough with macOS setup, settings, pgAdmin, certificate troubleshooting and a manual test plan: [GETTING-STARTED](docs/GETTING-STARTED.md).

```sh
pnpm install --frozen-lockfile
scripts/dev-secrets.sh                      # creates .secrets/ (git-ignored), never overwrites
PSQL_ADMIN="psql -U postgres" scripts/db-setup.sh   # Debian/Ubuntu: PSQL_ADMIN="sudo -u postgres psql"
scripts/db-migrate.sh                       # Better Auth CLI (auth_migrator) + Hibernate schema update per app (<app>_migrator)
scripts/dev-start.sh                        # https://account.saas.localhost:8443 and https://demo.saas.localhost:8443
```
Ctrl-C stops the stack. `*.localhost` names resolve to 127.0.0.1 in current browsers and curl. All setup and migration steps are safe to re-run; nothing is dropped. The stack never migrates on startup: run `scripts/db-migrate.sh` after pulling schema changes.

## Build and test
```sh
scripts/build.sh    # frozen lockfiles, typecheck, frontend builds, apps/<app>/backend/build/libs/app.jar
PSQL_ADMIN="psql -U postgres" scripts/test.sh     # throwaway saas_test_* database, dropped afterwards
./gradlew :apps:demo:backend:test   # one module (needs the variables scripts/test.sh sets)
scripts/e2e.sh      # Playwright browser tests against the running dev stack (docs/GETTING-STARTED.md)
```
Settings (apps, ports, database name, public domain) are environment variables documented in `scripts/lib.sh`. Adding an app: [MULTI-APP](docs/architecture/MULTI-APP.md#adding-an-app).
