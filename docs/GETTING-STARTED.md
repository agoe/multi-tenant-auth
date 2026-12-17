# Getting started

How to install, run and try the prototype on a development machine. The examples are for macOS
with Homebrew. On Linux, use your package manager and `PSQL_ADMIN="sudo -u postgres psql"`.

## 0. How it fits together (state after P1)

```
browser ──https──> nginx ──> <app> Spring (one per app) ──/api/auth/* allowlist──> auth service ──> Postgres schema auth
          *.saas.localhost:8443      │                       ──/internal/authorize──>  (Node + Better Auth,
                                     └──> Postgres schema <app>                         127.0.0.1 only)
```

- **Auth service**: our own small Node program (`auth-service/`). It uses the Better Auth
  *library* (`better-auth` from npm) for users, passwords, sessions, organizations and roles.
  Better Auth is not a separate server you install. The service listens on 127.0.0.1 only.
- **Who can reach the auth service**: nginx has no route to it. The browser only talks to the
  Spring apps. Each Spring app forwards a fixed list of `/api/auth/*` routes (its allowlist in
  `application.yaml`; the demo app allows sign-in, sign-out, get-session and the organization
  list) and drops forwarding headers. `/internal/*` requires a service token that only Spring has.
- **One login for all apps**: the session cookie `__Secure-better-auth.session_token` is set for
  the parent domain `.saas.localhost`, so every `<app>.saas.localhost` sends it. The session is
  stored in `auth.session` and checked on every request, so sign-out in one app ends it everywhere.
  Each app has its own sign-in form. The account app handles sign-up, email verification and
  password reset, so all mail links open it. Details: [MULTI-APP](architecture/MULTI-APP.md).
- **Permissions**: for every protected request, Spring calls `/internal/authorize` with the
  session cookie, the organization from the URL and the required permission. The answer is 401,
  403 or allowed. If the auth service is down, the answer is 503 (fail closed).
  Details: [SPRING-SECURITY](architecture/SPRING-SECURITY.md), [AUTH-SERVICE](architecture/AUTH-SERVICE.md).

## 1. Prerequisites

```sh
brew install postgresql@17 openjdk@21 nginx openssl mailpit mkcert nss
brew services start postgresql@17
npm i -g pnpm@12.29.0          # Node 26.15.0 itself: see .node-version (nvm, fnm or nodejs.org)
mkcert -install                # local CA, trusted by the keychain and (with nss) Firefox
```

Versions: PostgreSQL 16 or newer, JDK 21 or newer, Node 26.15.0, pnpm 12.29.0. Gradle comes
from the wrapper (`./gradlew`, Gradle 9.9.4). Do not install Gradle separately.

## 2. One-time setup

```sh
pnpm install --frozen-lockfile
scripts/dev-secrets.sh                              # passwords and keys in .secrets/
PSQL_ADMIN="psql -U postgres" scripts/db-setup.sh   # database, schemas, roles, grants
scripts/db-migrate.sh                               # auth tables + Hibernate schema update per app
scripts/dev-seed.sh                                 # optional seeded user, see below
```

Every step is safe to re-run and nothing is dropped. After a pull, only `scripts/db-migrate.sh`
needs to run again, and only when the schema changed. The stack never migrates on startup.

With Homebrew, Postgres often has no `postgres` role and your macOS user is the superuser. Then
use `PSQL_ADMIN="psql -d postgres"`.

## 3. Settings: defaults and overrides

All scripts read their settings from `scripts/lib.sh`. There is no `.env` file. Each value has a
default that an environment variable of the same name overrides:

| Variable | Default |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME` | `127.0.0.1`, `5432`, `saas_dev` |
| `PSQL_ADMIN` | `psql` (how the setup scripts reach Postgres as superuser) |
| `PUBLIC_DOMAIN`, `PUBLIC_PORT` | `saas.localhost`, `8443` |
| `AUTH_PORT` | `3001` |
| `DEMO_PORT`, `ACCOUNT_PORT` | `8080`, `8081` (Spring) |
| `DEMO_VITE_PORT`, `ACCOUNT_VITE_PORT` | `5173`, `5174` |
| `MAILPIT_UI_PORT`, `MAILPIT_SMTP_PORT` | `8025`, `1025` |
| `MAIL_SINK_URL` | unset: dev-start starts Mailpit. Set it to use a mail sink you already run |
| `APPS`, `SCHEMA_APPS` | `account demo`, `demo` |

Override for one command (`DB_NAME=mydb scripts/db-setup.sh`) or `export` it in your shell.
Use the same values for every script.

Secrets are not environment variables. `scripts/dev-secrets.sh` writes one file per secret to
`.secrets/` (git-ignored, mode 600) and never overwrites an existing file. The services read them
from there. Examples: `auth_runtime_password`, `demo_migrator_password`, `better_auth_secret` and
`internal_service_token`.

## 4. Looking at the database (pgAdmin, psql)

Connect to host `127.0.0.1`, port `5432`, database `saas_dev`:

- As your superuser, to see everything.
- As an app role, to see what the app sees. For example user `demo_runtime` with the password from
  `cat .secrets/demo_runtime_password`. Runtime roles can read and write rows but not change tables.

Schemas: `auth` (Better Auth: users, sessions, organizations, members, roles) and `demo`
(business data). The `public` schema is not used.

```sh
psql -h 127.0.0.1 -d saas_dev -c 'select email, "emailVerified" from auth."user"'
```

## 5. Start the stack

```sh
scripts/dev-start.sh
```

It creates the TLS certificate if needed and starts Mailpit, the auth service, both Spring apps,
both Vite dev servers and nginx. Ctrl-C stops everything. Logs are in `.dev/logs/`.

| What | URL |
|---|---|
| Account app (sign-up, verification, password reset, organizations) | https://account.saas.localhost:8443 |
| Demo app (its own sign-in, organizations, ping) | https://demo.saas.localhost:8443 |
| Mailpit inbox | http://127.0.0.1:8025 |

`*.localhost` resolves to 127.0.0.1 in current browsers and curl, so no `/etc/hosts` entry is needed.

### Certificate shows "not secure"

The certificate is in `.dev/tls/`. `dev-certs.sh` uses mkcert when it is installed, and otherwise
makes a self-signed certificate. To start over:

```sh
rm -rf .dev/tls
scripts/dev-start.sh
openssl x509 -in .dev/tls/cert.pem -noout -issuer    # should name "mkcert development CA"
```

- **Firefox:** `brew install nss`, then `mkcert -install` again.
- **Chrome or Safari:** quit fully and reopen. They keep a certificate they already rejected.

## 6. Seeded user

`scripts/dev-seed.sh` creates `owner@example.test` with password `correct horse battery staple`,
already verified, and the organization `test-org` that it owns. It sends no mail. Use it to go
straight to the demo app.

Signing up again with an email that already exists sends no mail either. Better Auth then
answers like a successful sign-up, so the form can't be used to find out which emails are
registered. The auth log shows `Sign-up attempt for existing email`. Use a new address, such as
`you+1@example.test`, to see the verification mail.

## 7. Manual walkthrough

1. **Sign-up:** in the account app, sign up with a new email.
2. **Unverified sign-in refused:** signing in to the demo app fails with "email not verified".
3. **Verification:** in Mailpit, open "Verify your email address" and click the link. It opens
   the account app.
4. **Shared session:** sign in to the demo app. Open the account app: you are already signed in.
5. **Organization:** create an organization in the account app. Reload the demo app: it is listed.
   Ping returns "pong".
6. **Shared sign-out:** sign out in the demo app. Reload the account app: you are signed out there too.
7. **Password reset:** in the account app, use "Forgot password". Open the reset mail in Mailpit,
   set a new password, and sign in to the demo app with it. The old password no longer works.

More checks worth trying:

- **Wrong password:** a wrong password is refused. After several fast failed attempts you get
  "too many requests" (rate limit).
- **No permission:** a second user who is not a member gets 403 on ping for your organization's
  id, and 401 when signed out.
- **Auth service down:** stop the auth service (`pkill -f "node src/server.ts"`). Ping answers 503
  (fail closed), not 200 or 401. Restart the stack afterwards.
- **Sessions are server-side:** delete the session row in `auth.session` while signed in. The next
  request is signed out.

## 8. Automated tests

```sh
PSQL_ADMIN="psql -U postgres" scripts/test.sh
```

It creates a throwaway database `saas_test_<random>`, runs the auth-service tests, the TypeScript
type checks and all Spring tests (`./gradlew test`) against it, then drops it. Your dev database is
not touched. Leftover `saas_test_*` databases from an aborted run are removed on the next run.

### Browser end-to-end tests (Playwright)

With the stack running (`scripts/dev-start.sh`, with Mailpit), in a second terminal:

```sh
pnpm --filter e2e exec playwright install chromium   # once
scripts/e2e.sh            # add --headed to watch, or --ui for Playwright's UI
```

`e2e/tests/account-flows.spec.ts` automates the walkthrough in section 7:

1. The verification mail arrives in Mailpit, and its link verifies the address.
2. After signing in, the demo app shows the user as signed in, and Ping answers "pong".
3. Signing out in the demo app also signs out of the account app.
4. "Forgot password" through the Mailpit mail sets a new password. The old password is refused,
   and the new one works in the demo app.

Each run signs up a new `e2e-*@example.test` user in your dev database. Sign-in is rate-limited
to 3 per 10 seconds from one address, so the last test waits about 10 seconds.

`scripts/build.sh` builds everything as release does: frozen lockfiles, type checks, frontend
builds and one `app.jar` per app.
