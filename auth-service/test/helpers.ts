import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { createApp, type AuthApp } from "../src/app.ts";
import type { PlatformRole } from "../src/auth.ts";
import { loadEnv, type Env } from "../src/env.ts";
import { addMember, ensureOrganization, provisionUser } from "../src/users.ts";
import { startMailSink } from "./mail-sink.ts";

/** The tests run against the throwaway database prepared by scripts/test.sh. */
export function testEnv(overrides: Partial<Env> = {}): Env {
  const env = { ...loadEnv(), ...overrides };
  if (!env.db.database.startsWith("saas_test_")) {
    throw new Error(`Tests must run against a saas_test_* database, not ${env.db.database}`);
  }
  return env;
}

export async function startApp(env: Env): Promise<{ app: AuthApp; url: string }> {
  const app = createApp(env);
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const { port } = app.server.address() as AddressInfo;
  // Ready once the cache's change listener is connected (as /health/ready reports it).
  for (let i = 0; i < 100 && !app.cache.enabled; i++) await new Promise((r) => setTimeout(r, 50));
  return { app, url: `http://127.0.0.1:${port}` };
}

export function clientAs(env: Env, user: string, password: string): pg.Client {
  return new pg.Client({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user,
    password,
  });
}

/** Cookie header built from a response's Set-Cookie headers (name=value pairs only). */
export function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((value) => value.split(";", 1)[0])
    .join("; ");
}

/** An auth service on a random port with an in-memory mail sink, plus browser-like helpers. */
export async function startHarness() {
  const sink = await startMailSink();
  const env = testEnv({ mailSinkUrl: sink.url });
  const { app, url } = await startApp(env);
  const origin = env.publicBaseUrl;

  // Better Auth rate-limits per client IP (x-real-ip, set by Spring in production). Each call gets
  // its own address here so the functional tests do not trip the limiter.
  const post = (path: string, body: unknown, cookie = "") =>
    fetch(`${url}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        "x-real-ip": randomIp(),
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });

  /**
   * A verified user (created directly: sign-up is invite-only), signed in; returns the cookie.
   * platformRole makes it a superadmin or superviewer.
   */
  async function verifiedUser(
    email: string,
    password = "correct horse battery staple",
    platformRole?: PlatformRole,
  ): Promise<string> {
    await provisionUser(app.auth, { email, name: email.split("@")[0] ?? email, password, platformRole });
    const signIn = await post("/sign-in/email", { email, password });
    if (signIn.status !== 200) throw new Error(`sign-in ${signIn.status}: ${await signIn.text()}`);
    return cookieFrom(signIn);
  }

  async function userId(email: string): Promise<string> {
    const ctx = await app.auth.$context;
    const found = await ctx.internalAdapter.findUserByEmail(email.toLowerCase());
    if (!found) throw new Error(`no user ${email}`);
    return found.user.id;
  }

  /** A new organization (unique slug) with the given user as its owner. */
  async function organizationOwnedBy(email: string, name: string): Promise<string> {
    const org = await ensureOrganization(app.auth, name, `${name}-${randomBytes(4).toString("hex")}`);
    await addMember(app.auth, org.id, await userId(email), "owner");
    return org.id;
  }

  const internal = (path: string, body: unknown, cookie = "") =>
    fetch(`${url}/internal${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.internalServiceToken}`,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });

  return {
    env,
    sink,
    app,
    url,
    post,
    internal,
    verifiedUser,
    userId,
    organizationOwnedBy,
    async close() {
      await app.close();
      await sink.close();
    },
  };
}

/** A random client address, as Spring sets in X-Real-IP for every /api/auth request. */
export function randomIp(): string {
  const b = randomBytes(3);
  return `10.${b[0]}.${b[1]}.${b[2]}`;
}

let counter = 0;
export const uniqueEmail = (prefix: string) => `${prefix}-${Date.now()}-${counter++}@example.test`;
