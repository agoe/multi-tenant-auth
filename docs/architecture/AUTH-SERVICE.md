# Standalone Better Auth service

## Design
Minimal TypeScript Node service: Better Auth, `pg` and `node:http` via `toNodeHandler` from `better-auth/node`. No web framework, no Next.js, no Drizzle, no business logic. Better Auth owns the user, account, session, verification, organization, member, invitation and organizationRole tables in the `auth` schema. Teams disabled initially.

Two kinds of routes, on one listener:
- **Public auth routes** under `/api/auth/*`, reached only through the Spring gateway allowlist.
- **Internal routes** under `/internal/*`, reached only by Spring, requiring `Authorization: Bearer <service token>` (constant-time compare, token from a secret file). The gateway never forwards `/internal/*`.

Since P2 the service also has our own Better Auth plugin (`src/platform.ts`): invite-only account creation and the superuser `/platform/*` endpoints, and `user.platformRole`. See [ACCOUNTS-AND-TENANTS](ACCOUNTS-AND-TENANTS.md).

## Schema and migrations
- The pg Pool sets `search_path=auth`. The CLI does not create the schema, so P0 creates the `auth` schema and roles first.
- Run `npx auth migrate` (pinned CLI) with the **auth migration role** as a separate step, after reviewing `generate` output. The runtime uses the **auth runtime role** (DML only). The service never migrates on startup.
- `scripts/db-migrate.sh auth` then applies `db/auth-notify.sql` (`src/db-extras.ts`, same role): the change-notification triggers of the authorization cache. The CLI does not manage triggers; the file is safe to re-run.

## Illustrative configuration (verify against the pinned release)
```ts
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, ownerAc, adminAc, memberAc } from "better-auth/plugins/organization/access";
import { Pool } from "pg";

const crud = ["read", "create", "update", "delete"] as const;
export const ac = createAccessControl({ ...defaultStatements, customer: crud, project: crud } as const);
const owner  = ac.newRole({ ...ownerAc.statements,  customer: [...crud], project: [...crud] });
const admin  = ac.newRole({ ...adminAc.statements,  customer: [...crud], project: [...crud] });
const member = ac.newRole({ ...memberAc.statements, customer: ["read"], project: ["read"] });

const env = loadValidatedEnv(); // fail at startup on missing or malformed values

export const auth = betterAuth({
  database: new Pool({ connectionString: env.AUTH_DATABASE_URL, options: "-c search_path=auth" }),
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.PUBLIC_BASE_URL,             // the central account app; email links open it (MULTI-APP)
  trustedOrigins: env.trustedOrigins,       // every app origin (AUTH_TRUSTED_ORIGINS)
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    sendResetPassword: async ({ user, url }) => mailSink.send(user.email, "reset", url),
  },
  emailVerification: {
    sendVerificationEmail: async ({ user, url }) => mailSink.send(user.email, "verify", url),
  },
  session: { /* cookieCache deliberately not enabled: revocation must be immediate */ },
  rateLimit: { enabled: true },              // default is production-only; enable in all envs
  advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip"] } }, // set only by Spring, see SPRING-SECURITY
  plugins: [organization({
    ac, roles: { owner, admin, member },
    dynamicAccessControl: { enabled: true, maximumRolesPerOrganization: 20 },
    teams: { enabled: false },
    requireEmailVerificationOnInvitation: true,
    async sendInvitationEmail(data) {
      await mailSink.send(data.email, "invite", `${env.PUBLIC_BASE_URL}/invitations/${data.id}`);
    },
  })],
});
```
`mailSink` posts to the development mail sink (for example Mailpit) in P1–P8. A missing mailer must fail loudly, never drop mail silently.

## Internal authorize endpoint
One call per protected business request, replacing separate get-session, membership and permission calls from Spring.

```
POST /internal/authorize
Authorization: Bearer <service token>
Cookie: <session cookie forwarded unchanged>
{ "organizationCode": "ACME", "permissions": { "customer": ["update"] } }   // or "organizationId" instead of the code

200 { "allowed": true,  "userId": "...", "organizationId": "...", "organizationCode": "ACME", "sessionExpiresAt": "..." }
200 { "allowed": false, "reason": "not_member" | "missing_permission", "userId": "..." }
401 { "reason": "no_session" }
400 malformed request or unknown resource/action
```
Implementation (P4 part 2a): the authorization context below. Better Auth validates the session cookie (`auth.api.getSession` with `disableRefresh`, on a cache miss only); membership and roles come from our own queries; permissions are evaluated in process with Better Auth's access-control objects and its rules (1.7.30: `plugins/organization/has-permission.mjs`, `permission.mjs`, `roles.mjs`): a custom role adds to a built-in role of the same name, and a member's comma-separated role list is allowed when one role covers the whole request. `test/context.test.ts` compares every role, resource and action with Better Auth's `has-permission` (200 checks). Non-members get `not_member`, never 401; so does an unknown code. Codes are resolved through the cache (`codes`, cleared on any organization change). Exactly one of `organizationId` and `organizationCode` must be given (400 otherwise); the Spring apps send the code from their API paths. The endpoint never changes the session or the active organization. Unknown resources or actions are rejected, not treated as false.

## Internal effective-permissions endpoint
Navigation and record actions need to know what to show (see [FRONTEND](FRONTEND.md)); Spring exposes the result to the SPA as `GET /api/organizations/{org}/permissions`.

```
POST /internal/permissions
Authorization: Bearer <service token>
Cookie: <session cookie>
{ "organizationCode": "ACME" }   // or "organizationId"

200 { "userId": "...", "organizationId": "...", "permissions": { "customer": ["read", "update"], "project": ["read"] } }
```
Every pair of the static vocabulary is evaluated in process (no database access once cached). The result is a UI hint only and is never used to authorize a write.

## Internal context endpoint and GET /api/me
One call gives a SPA everything it needs at start and on navigation. Spring exposes it as `GET /api/me[?org=<slug>]` (`PlatformApiController`); signed out is `200 {"user": null}`, like Better Auth's get-session.

```
POST /internal/context
{ } | { "organizationId": "..." } | { "organizationSlug": "..." }

200 { "user": { "id", "email", "name", "platformRole" },
      "session": { "expiresAt", "refreshDue" },
      "organizations": [ { "id", "slug", "code", "name", "role"? } ],  // all of them for superusers
      "organization"?: { "id", "slug", "code", "name", "role" | "platformRole", "permissions" }
                     | { "id" | "slug", "reason": "not_member" } }
401 { "reason": "no_session" }
```
`refreshDue` is true when Better Auth would extend the session on the browser's next `get-session`; the SPA then calls it once (internal calls never refresh the session).

## Internal organization-admin endpoint
The account app's members and roles pages in one read, from the cache. Spring exposes it as `GET /api/organizations/{code}/administration` (account app only; excluded from the tenant interceptor like the permissions hint).

```
POST /internal/organization-admin
{ "organizationCode": "ACME" }

200 { "organization": { "id", "slug", "code", "name" }, "userId", "platformRole", "role" | null,
      "members": [ { "id", "userId", "role", "email", "name" } ],
      "invitations": [ { "id", "email", "role", "expiresAt" } ] | null,   // null: may not invite
      "canInvite", "canCancelInvitations", "canUpdateMembers", "canRemoveMembers",
      "catalog": { "resources", "roles", "canManageRoles", "assignable", "maxRoles" } }
200 { "reason": "not_member" }     // also for an unknown code
400 malformed code · 401 { "reason": "no_session" }
```
Superadmins get every right, superviewers none; members get what their role's permissions allow (`invitation:create`, `invitation:cancel`, `member:update`, `member:delete`). The catalog is `roleCatalog()` in `src/roles.ts`, shared with `/roles/catalog`. Writes stay on Better Auth's organization endpoints and the `/platform` routes.

## Authorization cache
`src/cache.ts`, `src/context.ts`; design and measurements in the Claude Doc "Fewer auth calls and SQL per page" and PROJECT-STATUS (P4 part 2a). Owner decision 2026-12-18: changes clear the cache through database notifications, so revocation stays immediate.

- **What is cached:** sessions (key: the signed cookie value; Better Auth validates it on a miss), each user's memberships, organizations, each organization's custom roles, organization codes (code → ID, for the API paths), each organization's members (with email and name) and pending invitations (for the organization-admin endpoint), and each email's open invitations (for `GET /api/me?invitations=true`, the account home page; index `invitation_email_idx`). Stored in `lru-cache` (no dependencies): least-recently-used order, at most 10,000 entries and 100,000 rows per kind (a list counts by its length), and a 5-minute backstop lifetime; session expiry is checked on every hit. Reverse indexes (session ID and user ID to cookies, organization to users) let a change evict without scanning.
- **Invalidation:** triggers on `session`, `user`, `member`, `organization`, `organizationRole` and `invitation` (`db/auth-notify.sql`) send `NOTIFY auth_cache` with the changed IDs on every insert, update, delete and truncate. The service listens on a dedicated connection and evicts only the affected entries: a custom-role edit clears that organization's roles, a membership change that user's memberships, a sign-out that session. Payloads carry IDs only, never session tokens, because any database role can `LISTEN`.
- **Barrier:** a notification reaches the listener a moment after its commit. Every request therefore first runs `SELECT 1` on the listening connection; Postgres delivers pending notifications before that answer, so a change committed before the request is always applied. Concurrent requests share one round trip. It reads no table. If it does not answer within 2 seconds, the cache is disabled, the connection is dropped and the listener reconnects; the request goes on without the cache.
- **A load that races a change** is not stored, so a stale value cannot be put back after its eviction. Each kind keeps an epoch and each key a version; a load is stored only if neither moved while it ran. Session loads are dropped on any session change, because the cookie of a session being loaded is not indexed yet. A change to one key does not hold back loads of others.
- **Listener lost:** the cache is emptied and disabled, `/health/ready` answers 503, requests are answered from the database, and the listener reconnects every second. After reconnecting the cache starts empty.
- **Several instances:** each instance listens and evicts on its own. The listening connection must reach Postgres directly; a transaction-pooling proxy does not pass `LISTEN` through.
- **Tests** (`test/context.test.ts`): parity with Better Auth; a warm request takes no pool connection; the very next request after each change type (sign-out, session expired or deleted, membership removed or re-roled, custom role edited or deleted, organization deleted, platform role changed); listener loss and reconnect.

## Permission model
Static permission vocabulary in code; dynamic role definitions per organization in Better Auth. Example roles: customer-editor, project-reader. Do not infer permissions from role names. Never reimplement Better Auth's role algorithm in Kotlin.

Built-in protections to rely on and test (verified in source, confirm in the pinned release):
- `createRole` refuses permissions the caller's own role lacks; `updateRole` performs a similar check. Test both.
- Pre-defined roles cannot be deleted; custom role names cannot shadow pre-defined ones.
- Updating member roles and leaving the organization refuse to leave it without an owner.

Role-management policy (P2, `src/access.ts` and `src/roles.ts`, details in ACCOUNTS-AND-TENANTS.md): owners manage roles (admins keep `ac: read` only); non-owners may assign or invite only with roles within their own permissions, never `owner`, because Better Auth checks that only for `owner`; renaming roles is refused; roles used by members or pending invitations cannot be deleted; unknown actions and the disabled `team` resource are refused; at most 20 custom roles per organization.

## References to verify at implementation
- https://www.better-auth.com/docs/adapters/postgresql
- https://www.better-auth.com/docs/plugins/organization
- https://www.better-auth.com/docs/concepts/session-management
- Source of record when docs are silent: `packages/better-auth/src/plugins/organization/` in the pinned tag.
