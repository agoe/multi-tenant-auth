# Several apps on one platform

Owner decision 2026-12-17: several apps will be built on this architecture. They share **one identity and one login session** through a shared cookie. Each app has its own sign-in dialog. Sign-up, email verification, password recovery and similar account functions live in **one central account app**. The repository is a monorepo with a Gradle multi-project build (decision record: the "Repository layout for several apps" document, approved 2026-12-17).

```mermaid
flowchart TD
 B[Browser] -->|https://account.example.com| N[Nginx]
 B -->|https://demo.example.com| N
 N --> SA[Spring: account app]
 N --> SD[Spring: demo app]
 SA -->|allowlisted auth routes, full account set| A[Better Auth service]
 SD -->|sign-in, sign-out, get-session; /internal/authorize| A
 SD --> D[(schema demo)]
 A --> E[(schema auth)]
```

## Layout
| Path | Role |
|---|---|
| `build-logic/` | Gradle convention plugins: `saas.kotlin-conventions`, `saas.library-conventions`, `saas.jpa-conventions`, `saas.spring-app-conventions` |
| `platform/security` | Shared web security: fail-closed filter chain, SPA CSRF, auth-service health; from P1 the auth gateway, `/internal/authorize` client, `TenantPrincipal`, status policy. Defaults in `saas-platform.yaml` |
| `platform/persistence` | JPA on the app's own schema, runtime/migrator role split, schema-update profile (`saas-persistence.yaml`) |
| `platform/testing` | Throwaway-database helpers for tests |
| `auth-service/` | One Better Auth service for all apps (schema `auth`) |
| `apps/account/` | Central account app (backend + frontend); no business schema yet |
| `apps/demo/` | Customers-and-projects prototype (backend + frontend); schema `demo` |
| `packages/` | Shared React UI and typed API client, after the P5 evaluation |

Apps pick up platform beans by scanning `dev.saas.platform` (`@SpringBootApplication(scanBasePackages = ["dev.saas.<app>", "dev.saas.platform"])`) and import the platform's YAML files. App-specific values are `saas.*` properties (`saas.server.port`, `saas.db.schema`).

## Adding an app
1. `apps/<name>/backend` with `id("saas.spring-app-conventions")` (plus `saas.jpa-conventions` and `platform:persistence` when it has a schema); include it in `settings.gradle.kts`.
2. `apps/<name>/frontend` as package `<name>-frontend` (the pnpm workspace picks up `apps/*/frontend`).
3. Add the name to `APPS` (and `SCHEMA_APPS` when it has a schema) and its ports to `app_port`/`vite_port` in `scripts/lib.sh`; run `scripts/dev-secrets.sh`, `scripts/db-setup.sh`, `scripts/db-migrate.sh`.
4. Add its resources to the auth service's permission vocabulary (one access-control statement for all apps).

## Shared session
- All apps live on subdomains of one registrable domain: `https://<app>.<PUBLIC_DOMAIN>` (locally `*.saas.localhost:8443`). The session cookie is set for the parent domain (Better Auth `advanced.crossSubDomainCookies` with `AUTH_COOKIE_DOMAIN`; verified in P1 with 1.7.30: Chromium accepts `Domain=.saas.localhost`; Firefox and Safari not yet checked).
- Better Auth's `baseURL` is the account app, so every email link opens it. `trustedOrigins` lists every app origin (`AUTH_TRUSTED_ORIGINS`).
- Each app's gateway allowlist forwards only sign-in, sign-out, get-session and the organization lists. Invitations (sign-up is invite-only), password reset, and member and platform administration are forwarded by the account app only ([ACCOUNTS-AND-TENANTS](ACCOUNTS-AND-TENANTS.md)).
- Each app keeps its own CSRF cookie, scoped to its own host. Subdomains are same-site, so `SameSite=Lax` still sends the session cookie between them.
- Sign-out clears the shared cookie, so it ends the session in every app; with no cookie cache, revocation is immediate everywhere.
- Every app authorizes each request itself, with the organization taken from its URL (unchanged from [SPRING-SECURITY](SPRING-SECURITY.md)).

## Database
One database, schema `auth` for Better Auth, and one schema per app with its own `<app>_migrator` and `<app>_runtime` roles (`db/setup-database.sql`, `db/setup-app-schema.sql`). No app's runtime role can read `auth` or another app's schema.
