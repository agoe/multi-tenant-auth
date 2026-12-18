# Deployment and security

## Local development
- **PostgreSQL:** an existing local installation, not Docker (owner decision 2026-12-17). A versioned setup script (`psql`, run as a local superuser once) creates the database, the `auth` and `app` schemas and the four roles below. It is idempotent and never drops anything. The PostgreSQL major version is pinned in documentation and checked by the script.
- **Other services** run as local processes: nginx with local TLS certificates (the only public listener, one host name per app, `https://<app>.saas.localhost`; port 8443 by default so no root is needed, `PUBLIC_PORT=443` where allowed), Spring (boot jar), the auth service (`node src/server.ts`), the Vite dev server and a mail sink (the Mailpit binary). All of them bind to `127.0.0.1` only. `scripts/dev-start.sh` starts them in order behind health checks.
- A start script launches the processes in order with health checks. Containers are not required for development; production packaging is decided later.

## Production topology
nginx (only public listener, TLS), app (Spring + static Vite assets), auth (private Node), PostgreSQL (private). Private services are not reachable from outside; egress restricted to what each needs.

## Database roles
| Role | Rights |
|---|---|
| `auth_migrator` | Owns schema `auth`; DDL. Used only by the Better Auth CLI. |
| `auth_runtime` | DML on `auth` tables. Used by the auth service. |
| `<app>_migrator` | Owns the app's schema (e.g. `demo`); DDL. Used only by the Hibernate schema-update step. |
| `<app>_runtime` | DML on the app's tables. Used by that app's Spring backend. No rights on `auth` or other apps' schemas. |
Neither runtime role can run DDL or read the other schema. Startup never drops or recreates tables.

## Secrets
Secrets outside Git, mounted as files: `BETTER_AUTH_SECRET`, the internal service token, database passwords. Each service validates its configuration at startup and refuses to start on missing values.

## Hardening
Non-root service users, read-only filesystems where feasible, resource limits, health and readiness checks. Strict CSP without `unsafe-eval` or `unsafe-inline` (scripts and styles), sent by Spring with the built frontend ([Spring Security](SPRING-SECURITY.md)); the Vite dev server needs inline scripts for hot reload, so the CSP is checked with `DEV_FRONTEND=built` and the Playwright walkthrough. Test any UI library or plugin against it (P5). Self-host assets and fonts. Secure headers (HSTS, frame-ancestors, referrer policy). CSRF and origin checks as in [Spring Security](SPRING-SECURITY.md). Rate limits keyed by the trusted client IP (Better Auth, memory storage, so per auth-service process; several instances need shared storage first): sign-in 3 per 10 s, password reset 3 per minute, invitation sign-up 3 per 10 s, invitation details 10 per 10 s, invitations and organization creation 10 per minute, everything else 100 per 10 s. No credentials, cookies, tokens or email addresses in logs: nginx access logs are off, Spring logs no requests, the auth service logs only Better Auth's messages without their arguments plus audit lines with IDs.

## Supply chain
Pinned Gradle with dependency locks and wrapper integrity (artifact checksum verification skipped, following modern-spring-ui ADR 0026) and pnpm dependencies; frozen lockfiles; pnpm install scripts disabled except where reviewed. Dependency and container scans, SBOM. Compare runtime and build dependencies separately; record scanner versions and findings, never claims of zero risk.

## Operations
Backups with a tested restore, migrations as explicit steps, readiness gating. No production rollout until security review and operational readiness.
