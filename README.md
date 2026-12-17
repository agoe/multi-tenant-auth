# Spring SaaS prototype

Greenfield reference implementation for a secure multi-tenant SaaS: React/TSX SPA, Spring Boot/Kotlin, a private Better Auth service, PostgreSQL with separate `auth` and `app` schemas. Current state: **P0 foundation** (see [PROJECT-STATUS](docs/PROJECT-STATUS.md)).

Start with [ARCHITECTURE](docs/ARCHITECTURE.md), [REQUIREMENTS](docs/REQUIREMENTS.md), [ROADMAP](docs/ROADMAP.md) and [PROJECT-STATUS](docs/PROJECT-STATUS.md). What changed in each revision and why: [REVIEW-CHANGES](docs/REVIEW-CHANGES.md). Implementation guidance is in [AGENTS.md](AGENTS.md). Existing application migration is explicitly excluded.

## Layout
| Path | What |
|---|---|
| `auth-service/` | Better Auth on `node:http` (TypeScript run directly by Node 26), pg Pool on schema `auth` |
| `backend/` | Spring Boot/Kotlin: REST, security, static SPA assets; schema `app` |
| `frontend/` | React/TSX/Vite SPA |
| `db/setup.sql` | Idempotent database, schema, role and grant setup |
| `dev/nginx/` | Local TLS front door template |
| `scripts/` | Setup, migration, build, test and dev-stack scripts |

## Prerequisites
PostgreSQL 16 or newer (local install), JDK 21 or newer, Node 26.15.0 with pnpm 12.29.0 (`npm i -g pnpm@12.29.0`), nginx, openssl (or mkcert for a trusted certificate). Optional now, needed from P1: [Mailpit](https://mailpit.axllent.org/).

## First run
```sh
pnpm install --frozen-lockfile
scripts/dev-secrets.sh                      # creates .secrets/ (git-ignored), never overwrites
PSQL_ADMIN="psql -U postgres" scripts/db-setup.sh   # Debian/Ubuntu: PSQL_ADMIN="sudo -u postgres psql"
scripts/db-migrate.sh                       # Better Auth CLI (auth_migrator) + Hibernate schema update (app_migrator)
scripts/dev-start.sh                        # https://app.localhost:8443, Ctrl-C stops everything
```
`*.localhost` resolves to 127.0.0.1 in current browsers. All setup and migration steps are safe to re-run; nothing is dropped. The stack never migrates on startup: run `scripts/db-migrate.sh` after pulling schema changes.

## Build and test
```sh
scripts/build.sh    # frozen lockfiles, typecheck, frontend build, backend/build/libs/app.jar
PSQL_ADMIN="psql -U postgres" scripts/test.sh     # throwaway saas_test_* database, dropped afterwards
```
Settings (ports, database name, public host) are environment variables documented in `scripts/lib.sh`.
