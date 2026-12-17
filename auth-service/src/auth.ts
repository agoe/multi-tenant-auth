import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements, memberAc, ownerAc } from "better-auth/plugins/organization/access";
import { Pool } from "pg";
import type { Env } from "./env.ts";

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

export function createAuth(env: Env, pool: Pool = createPool(env)) {
  return betterAuth({
    database: pool,
    secret: env.betterAuthSecret,
    baseURL: env.publicBaseUrl,
    trustedOrigins: [env.publicBaseUrl],
    telemetry: { enabled: false },
    // P1 adds email verification and password reset through the mail sink.
    emailAndPassword: { enabled: true },
    // cookieCache deliberately not enabled: revocation must take effect on the next request.
    session: {},
    rateLimit: { enabled: true },
    advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip"] } },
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
