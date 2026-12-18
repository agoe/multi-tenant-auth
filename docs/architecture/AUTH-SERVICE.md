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
{ "organizationId": "org_...", "permissions": { "customer": ["update"] } }

200 { "allowed": true,  "userId": "...", "organizationId": "...", "sessionExpiresAt": "..." }
200 { "allowed": false, "reason": "not_member" | "missing_permission", "userId": "..." }
401 { "reason": "no_session" }
400 malformed request or unknown resource/action
```
Implementation uses only official server APIs: `auth.api.getSession({ headers })`, then `auth.api.hasPermission({ headers, body: { organizationId, permissions } })`. Verified in Better Auth source (main, December 2026): `has-permission` accepts `organizationId` and checks membership itself, raising an UNAUTHORIZED error for non-members. The endpoint must translate that into `not_member`, never into 401, so Spring does not confuse "not a member" with "not logged in". It must not call `setActiveOrganization` or change the session. Unknown resources or actions are rejected, not treated as false.

## Internal effective-permissions endpoint
Navigation and record actions need to know what to show (see [FRONTEND](FRONTEND.md)); Spring exposes the result to the SPA as `GET /api/organizations/{orgId}/permissions`.

```
POST /internal/permissions
Authorization: Bearer <service token>
Cookie: <session cookie>
{ "organizationId": "org_..." }

200 { "userId": "...", "organizationId": "...", "permissions": { "customer": ["read", "update"], "project": ["read"] } }
```
Better Auth's `has-permission` answers "all of these?", not "which of these?", so the endpoint checks each pair of the static vocabulary separately (a few dozen in-process checks; measure). The result is a UI hint only and is never used to authorize a write.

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
