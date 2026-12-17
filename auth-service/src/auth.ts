import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements, memberAc, ownerAc } from "better-auth/plugins/organization/access";
import { Pool } from "pg";
import type { Env } from "./env.ts";
import { createMailer, type Mailer } from "./mailer.ts";
import { invitationMail, platform } from "./platform.ts";

/** Static permission vocabulary. Dynamic roles per organization are stored by Better Auth. */
const crud = ["read", "create", "update", "delete"] as const;
export const statements = { ...defaultStatements, customer: crud, project: crud } as const;
export const ac = createAccessControl(statements);

const owner = ac.newRole({ ...ownerAc.statements, customer: [...crud], project: [...crud] });
const admin = ac.newRole({ ...adminAc.statements, customer: [...crud], project: [...crud] });
const member = ac.newRole({ ...memberAc.statements, customer: ["read"], project: ["read"] });

/** Platform roles (user.platformRole), separate from roles inside an organization. */
export const PLATFORM_ROLES = ["user", "superadmin", "superviewer"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];
export const BUILT_IN_ORG_ROLES = ["owner", "admin", "member"] as const;

/** Invitations expire after 48 hours (decided 2026-12-17). */
export const INVITATION_EXPIRES_IN_SECONDS = 48 * 60 * 60;

/** Pool restricted to the `auth` schema through search_path (the CLI does not create it; db/setup.sql does). */
export function createPool(env: Env): Pool {
  return new Pool({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user: env.db.user,
    password: env.db.password,
    options: "-c search_path=auth",
    max: 10,
    connectionTimeoutMillis: 5_000,
  });
}

export function createAuth(env: Env, pool: Pool = createPool(env), mailer: Mailer = createMailer(env)) {
  return betterAuth({
    database: pool,
    secret: env.betterAuthSecret,
    baseURL: env.publicBaseUrl,
    trustedOrigins: env.trustedOrigins,
    telemetry: { enabled: false },
    user: {
      additionalFields: {
        // Set only by scripts/platform-user.sh and the seed, never through the API (input: false).
        platformRole: { type: "string", required: false, defaultValue: "user", input: false },
      },
    },
    // Verification and reset links point at baseURL, the account app (MULTI-APP).
    emailAndPassword: {
      enabled: true,
      // Invite-only: accounts are created from an invitation (platform.ts, /invitation/sign-up).
      disableSignUp: true,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await mailer({ to: user.email, subject: "Reset your password", text: `Reset your password: ${url}` });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url }) => {
        await mailer({ to: user.email, subject: "Verify your email address", text: `Verify your email address: ${url}` });
      },
    },
    // cookieCache deliberately not enabled: revocation must take effect on the next request.
    session: {},
    rateLimit: {
      enabled: true,
      // Same limit as Better Auth's built-in rule for /sign-up and /sign-in.
      customRules: {
        "/invitation/sign-up": { window: 10, max: 3 },
        "/invitation/details": { window: 10, max: 10 },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ["x-real-ip"] },
      // One login session for every app: the cookie is set for the shared parent domain.
      crossSubDomainCookies: { enabled: true, domain: env.cookieDomain },
    },
    plugins: [
      organization({
        ac,
        roles: { owner, admin, member },
        dynamicAccessControl: { enabled: true, maximumRolesPerOrganization: 20 },
        teams: { enabled: false },
        // Organizations are created by superadmins only, through /platform/organization/create,
        // which does not make the creator a member (Better Auth's create always would).
        allowUserToCreateOrganization: false,
        invitationExpiresIn: INVITATION_EXPIRES_IN_SECONDS,
        cancelPendingInvitationsOnReInvite: true,
        requireEmailVerificationOnInvitation: true,
        sendInvitationEmail: async ({ id, email, organization, role }) => {
          await mailer(invitationMail(env, { id, email, organizationName: organization.name, role }));
        },
      }),
      platform({ env, mailer }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

