import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements, memberAc, ownerAc } from "better-auth/plugins/organization/access";
import { Pool } from "pg";
import type { Env } from "./env.ts";
import { createMailer, type Mailer } from "./mailer.ts";

/** Static permission vocabulary. Dynamic roles per organization are stored by Better Auth. */
const crud = ["read", "create", "update", "delete"] as const;
export const statements = { ...defaultStatements, customer: crud, project: crud } as const;
export const ac = createAccessControl(statements);

const owner = ac.newRole({ ...ownerAc.statements, customer: [...crud], project: [...crud] });
const admin = ac.newRole({ ...adminAc.statements, customer: [...crud], project: [...crud] });
const member = ac.newRole({ ...memberAc.statements, customer: ["read"], project: ["read"] });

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
    // Verification and reset links point at baseURL, the account app (MULTI-APP).
    emailAndPassword: {
      enabled: true,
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
    rateLimit: { enabled: true },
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
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
