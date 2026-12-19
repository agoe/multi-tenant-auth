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
  Each app has its own sign-in form. The account app handles invitations (the only way to get an
  account), member administration and password reset, so all mail links open it. Details: [MULTI-APP](architecture/MULTI-APP.md).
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

All scripts read their settings from `scripts/lib.sh`. Each value has a default. To change it for
good, copy `dev.env.example` to `dev.env` (not committed) and edit it. That is the one place for
all ports. An environment variable of the same name wins over `dev.env`:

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
| `DEV_FRONTEND` | `vite` (hot reload). `built`: Spring serves the production frontend build, with the strict CSP and security headers as in production |
| `APPS`, `SCHEMA_APPS` | `account demo`, `demo` |

Override for one command (`DB_NAME=mydb scripts/db-setup.sh`), `export` it in your shell, or put
it in `dev.env`. Use the same values for every script. The IntelliJ run configurations in `.run/`
use the default ports; if you change ports in `dev.env`, change them there too.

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

Before each service starts, the script checks that its port is free and stops with the port
number if it is not. If a process exits later, the script names it, shows the end of its log and
stops the rest.

**Leftover processes** (from a run that did not stop cleanly):

```sh
scripts/dev-start.sh --restart          # stop the leftovers, then start
scripts/dev-stop.sh                     # stop everything of this project's stack
scripts/dev-stop.sh nginx auth          # only these: mailpit, auth, nginx, demo, account,
                                        # demo-spring, demo-vite, account-spring, account-vite
```

`dev-stop.sh` finds each service by the process listening on its port, and stops it only if its
command line shows it is this project's (for example `apps/demo/backend/build/libs/app.jar`). Any
other program on the port is reported and left alone: stop it yourself, or move the port in
`dev.env`.

| What | URL |
|---|---|
| Account app (invitations, password reset, organizations and members) | https://account.saas.localhost:8443 |
| Demo app (its own sign-in, organizations, ping) | https://demo.saas.localhost:8443 |
| Mailpit inbox | http://127.0.0.1:8025 |

`*.localhost` resolves to 127.0.0.1 in current browsers and curl, so no `/etc/hosts` entry is needed.

### Dev logging: SQL and auth calls

```sh
DEV_LOG_SQL=true DEV_LOG_AUTH=true scripts/dev-start.sh
```

- `DEV_LOG_SQL=true`: the auth service (`.dev/logs/auth.log`) and every Spring app with a database
  (`.dev/logs/<app>-spring.log`) log each SQL statement with its duration. Only the SQL text with
  `$1`/`?` placeholders, never the values.
- `DEV_LOG_AUTH=true`: each Spring app logs every call to the auth service (gateway and
  `/internal/authorize`) with path, status and duration. Never cookies, tokens or bodies.
- With either on, every `/api/` request ends with one summary line, for example
  `request GET /api/organizations/…/ping 200 in 12.3 ms: 1 auth call(s) 4.1 ms, 0 SQL statement(s)`,
  and the auth service writes the same per request with its SQL count.

Both are off by default. In Spring they are `saas.dev-log.sql` and `saas.dev-log.auth`
(`DevLogging.kt`), logger `saas.devlog`; in the auth service `DEV_LOG_SQL` (`src/devlog.ts`).

### Debugging in IntelliJ

The repository has shared run configurations in `.run/` (IntelliJ picks them up after the Gradle
import): `demo (Spring)`, `account (Spring)` and `auth-service (Node)`. They use the defaults of
`scripts/lib.sh` and turn dev logging on.

1. Start the rest of the stack without the service you want to debug, for example the demo app's
   Spring backend:
   ```sh
   DEV_EXTERNAL="demo" scripts/dev-start.sh        # or "auth", or several: "auth demo"
   ```
   The script starts everything else and waits for the left-out service.
2. In IntelliJ, start `demo (Spring)` with Debug. Breakpoints work right away; the browser goes
   through nginx as usual (https://demo.saas.localhost:8443).
3. For the auth service, `auth-service (Node)` needs IntelliJ IDEA Ultimate or the Node.js plugin.
   Without them, run it yourself with the inspector and attach any Node debugger:
   `(source scripts/lib.sh; auth_env auth_runtime; cd auth-service && node --inspect src/server.ts)`.

Frontend code is debugged in the browser's developer tools (Vite serves source maps).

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

## 6. Seeded users

`scripts/dev-seed.sh` creates these users, all with the password `correct horse battery staple`,
already verified (no mail):

| User | What it is |
|---|---|
| `owner@example.test` | Owner of `test-org`, member of `second-org`, so the organization picker shows |
| `superadmin@example.test` | Platform role superadmin: owner rights in every organization, creates organizations |
| `viewer@example.test` | Platform role superviewer: read-only in every organization |

Sign-up is invite-only. New accounts come from invitations; to make an existing or new user a
superuser, run `scripts/platform-user.sh <email> superadmin` (or `superviewer`, or `user` to
remove it). For a new user it asks for the password on stdin. Details:
[ACCOUNTS-AND-TENANTS](architecture/ACCOUNTS-AND-TENANTS.md).

## 7. Manual walkthrough

1. **New organization:** sign in to the account app as `superadmin@example.test`. Under "New
   organization", enter a name, a slug such as `acme` and an owner email you have not used yet.
2. **Invitation:** in Mailpit, open "Invitation to …" and click the link. It opens the account
   app at `/invite/…`. Choose a name and password: the account is created, verified and joined.
3. **Shared session and slug:** open the demo app. You are already signed in, and your only
   organization opens at `/o/acme`. Ping returns "pong".
4. **Inviting a member:** in the account app, open the organization. On its members page, invite
   another new address as `member`, and accept that invitation in a private window.
5. **Several organizations:** sign in to the demo app as `owner@example.test`. The picker shows
   both organizations; the switcher in the header changes the organization and the URL.
6. **Superviewer:** as `viewer@example.test` every organization is listed, Ping works, and the
   members and roles pages in the account app are read-only.
7. **Custom roles:** as the owner from step 1, open the organization's "Roles" page, create a role
   such as `customer-editor` with customer read and update, and give it to the member from step 4
   on the members page. A role in use cannot be deleted. Signed in as an admin, the roles page is
   read-only and the role pickers only offer roles within the admin's own permissions.
8. **Declining:** invite an existing account (for example `owner@example.test`). Signed in as that
   user, the account app's home page lists the invitation with "Decline"; the invitation page
   offers "Accept invitation" and "Decline".
9. **Shared sign-out:** sign out in the demo app. Reload the account app: you are signed out there too.
10. **Password reset:** in the account app, use "Forgot password". Open the reset mail in Mailpit,
   set a new password, and sign in to the demo app with it. The old password no longer works.

11. **Customers and projects:** in the demo app as `owner@example.test`, open Test Org's
   Customers. Create a customer, add contacts on the Contacts tab, and create a project from its
   Projects tab with a budget such as `12.500,5` (shown as `12.500,50 €`) and labels. Each record
   opens as a sheet with its own URL; change a field and press Escape or the browser's back button:
   you are asked before the edits are thrown away. "Undo changes" returns to the saved state.
12. **Component catalogue:** `https://demo.saas.localhost:8443/catalogue` shows every UI component
   (dev build only).

More checks worth trying:

- **Wrong password:** a wrong password is refused. After several fast failed attempts you get
  "too many requests" (rate limit).
- **No access:** open `/o/test-org` in the demo app as a user who is not a member: "No access".
  The API answers 403 for a non-member and 401 when signed out.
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

`e2e/tests/account-flows.spec.ts` automates the walkthrough in section 7. It runs
`scripts/dev-seed.sh` first and uses the seeded users:

1. A superadmin creates an organization; the owner joins from the Mailpit invitation and lands in
   the demo app at `/o/<slug>`, where Ping answers "pong".
2. The owner invites a member from the members page; the member joins, can open the organization,
   and sees "No access" for an organization it does not belong to.
3. An invitation for an existing account asks for sign-in with the invited address (read-only
   field), then "Accept invitation". The owner cannot change or remove their own membership.
4. The owner creates and edits a custom role on the roles page and assigns it; the role in use
   cannot be deleted; an admin sees the roles read-only and cannot change the owner.
5. Invitations are declined from the home page list and from the invitation page.
6. Signing out in the demo app also signs out of the account app.
7. "Forgot password" through the Mailpit mail sets a new password. The old password is refused,
   and the new one works in the demo app.
8. A member of two organizations picks one and switches in the header.
9. A superviewer sees every organization, Ping works, and the members page is read-only.

`e2e/tests/ui.spec.ts` checks the designed components as `owner@example.test`: keyboard use and
focus return, "Discard changes?" on Escape and browser back, Undo, contacts with a server error on
their field and tab, one request per double-click, the German money input, and axe (WCAG 2.1 A/AA)
on every demo page and sheet and the account pages.

`e2e/tests/walkthrough.spec.ts` then opens every account and demo page as superadmin, superviewer
and `owner@example.test` (owner of one organization, plain member of the other) and fails on any
error alert, failed request, browser error or Content Security Policy violation. The CSP is only
sent when Spring serves the built frontend, so run the suite once against
`DEV_FRONTEND=built scripts/dev-start.sh` before a release, or after changing anything that loads
scripts, styles, fonts or images.

Each run creates an organization `e2e-<time>` and two `e2e-*@example.test` users in your dev
database. The next run removes them first, with the customers named "E2E …"; run
`scripts/e2e-clean.sh` alone to tidy up now, or set `E2E_KEEP=1` to keep a failed run's data. Sign-in is rate-limited to 3 per 10 seconds from one address, so some tests wait about
10 seconds.

`scripts/build.sh` builds everything as release does: frozen lockfiles, type checks, frontend
builds and one `app.jar` per app.
