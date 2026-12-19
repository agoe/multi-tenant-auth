import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { Pool } from "pg";
import type { Env } from "./env.ts";
import { logSql } from "./devlog.ts";
import { createMailer, type Mailer } from "./mailer.ts";
import { ac, MAX_ROLES_PER_ORGANIZATION, orgRoles } from "./access.ts";
import { invitationMail, platform } from "./platform.ts";
import { SLUG } from "./org-rules.ts";
import { APIError } from "better-auth/api";
import { rolePolicy } from "./roles.ts";

export { ac, BUILT_IN_ORG_ROLES, statements } from "./access.ts";

/** Platform roles (user.platformRole), separate from roles inside an organization. */
export const PLATFORM_ROLES = ["user", "superadmin", "superviewer"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

/** Invitations expire after 48 hours (decided 2026-12-17). */
export const INVITATION_EXPIRES_IN_SECONDS = 48 * 60 * 60;

/** Pool restricted to the `auth` schema through search_path (the CLI does not create it; db/setup.sql does). */
export function createPool(env: Env): Pool {
  const pool = new Pool({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user: env.db.user,
    password: env.db.password,
    options: "-c search_path=auth",
    max: 10,
    connectionTimeoutMillis: 5_000,
  });
  if (env.devLogSql) logSql(pool);
  return pool;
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
    // Messages only: the extra arguments Better Auth passes (user IDs, emails, roles, database
    // errors with values) never reach the log. Errors are reduced to their name and code.
    logger: {
      level: "warn",
      log: (level, message, ...args) => {
        const errors = args
          .filter((a): a is Error & { code?: unknown } => a instanceof Error)
          .map((e) => (e.code ? `${e.name}(${String(e.code)})` : e.name));
        const line = `[better-auth] ${level}: ${message}${errors.length ? ` [${errors.join(", ")}]` : ""}`;
        (level === "error" ? console.error : console.warn)(line);
      },
    },
    // cookieCache deliberately not enabled: revocation must take effect on the next request.
    session: {},
    rateLimit: {
      enabled: true,
      // Same limit as Better Auth's built-in rule for /sign-up and /sign-in.
      // Memory storage: one auth-service process. Several instances need shared storage
      // (Better Auth secondaryStorage) before they can share the limits.
      customRules: {
        "/invitation/sign-up": { window: 10, max: 3 },
        "/invitation/details": { window: 10, max: 10 },
        // Every invitation sends a mail.
        "/organization/invite-member": { window: 60, max: 10 },
        "/platform/organization/invite": { window: 60, max: 10 },
        "/platform/organization/create": { window: 60, max: 10 },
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
        // A unique, immutable 4-character code per organization (db/auth-org-code.sql enforces it and
        // suggests one from the name when an insert has none). Set only by the platform endpoint.
        schema: { organization: { additionalFields: { code: { type: "string", required: false, input: false } } } },
        roles: orgRoles,
        dynamicAccessControl: { enabled: true, maximumRolesPerOrganization: MAX_ROLES_PER_ORGANIZATION },
        teams: { enabled: false },
        // Organizations are created by superadmins only, through /platform/organization/create,
        // which does not make the creator a member (Better Auth's create always would).
        allowUserToCreateOrganization: false,
        invitationExpiresIn: INVITATION_EXPIRES_IN_SECONDS,
        cancelPendingInvitationsOnReInvite: true,
        requireEmailVerificationOnInvitation: true,
        // Owners may rename an organization through Better Auth; its slug keeps our format.
        organizationHooks: {
          beforeUpdateOrganization: async ({ organization: data }) => {
            const slug = (data as { slug?: unknown }).slug;
            if (slug !== undefined && (typeof slug !== "string" || !SLUG.test(slug))) {
              throw APIError.from("BAD_REQUEST", { code: "INVALID_SLUG", message: "Slug: a lowercase letter first, then lowercase letters, digits and dashes" });
            }
          },
        },
        sendInvitationEmail: async ({ id, email, organization, role }) => {
          await mailer(invitationMail(env, { id, email, organizationName: organization.name, role }));
        },
      }),
      platform({ env, mailer }),
      rolePolicy(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

