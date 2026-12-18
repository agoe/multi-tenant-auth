import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { randomIp, startHarness, uniqueEmail } from "./helpers.ts";

/** P3 hardening in the auth service: log hygiene, body limits, rate limits, session expiry. */

let h: Awaited<ReturnType<typeof startHarness>>;
const PASSWORD = "correct horse battery staple";

before(async () => {
  h = await startHarness();
});

after(async () => {
  await h.close();
});

/** POST from one fixed client address, so the rate limiter sees the same client every time. */
const postFrom = (ip: string, path: string, body: unknown, cookie = "") =>
  fetch(`${h.url}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: h.env.publicBaseUrl, "x-real-ip": ip, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

/** Runs fn and returns everything written through console.log, warn and error meanwhile. */
async function captureLogs(fn: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  const saved = { log: console.log, warn: console.warn, error: console.error };
  for (const level of ["log", "warn", "error"] as const) {
    console[level] = (...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === "string" ? a : a instanceof Error ? `${a.message} ${a.stack}` : JSON.stringify(a))).join(" "));
    };
  }
  try {
    await fn();
  } finally {
    Object.assign(console, saved);
  }
  return lines.join("\n");
}

test("no passwords, cookies, tokens, secrets or email addresses in the logs", async () => {
  const email = uniqueEmail("logs");
  let cookie = "";
  const logs = await captureLogs(async () => {
    cookie = await h.verifiedUser(email, PASSWORD);
    await h.post("/sign-in/email", { email, password: "wrong password 123" });
    await h.post("/sign-in/email", { email: uniqueEmail("nobody"), password: PASSWORD });
    await h.post("/request-password-reset", { email, redirectTo: `${h.env.publicBaseUrl}/reset-password` });
    const orgId = await h.organizationOwnedBy(email, "logs");
    // Better Auth logs errors for these with details (user, role, missing permissions).
    await h.post("/organization/create-role", { organizationId: orgId, role: "r", permission: { nothing: ["x"] } }, cookie);
    await h.post("/organization/update-member-role", { organizationId: orgId, memberId: "unknown", role: "member" }, cookie);
    await h.internal("/authorize", { organizationId: orgId, permissions: { customer: ["read"] } }, cookie);
    await fetch(`${h.url}/internal/authorize`, { method: "POST", headers: { authorization: "Bearer wrong" } });
  });
  assert.ok(logs.length > 0, "something was logged (the audit line at least)");
  const sessionToken = decodeURIComponent(cookie.split("=")[1]!.split(";")[0]!);
  const forbidden: Record<string, string> = {
    password: PASSWORD,
    wrongPassword: "wrong password 123",
    sessionToken: sessionToken.split(".")[0]!,
    betterAuthSecret: h.env.betterAuthSecret,
    serviceToken: h.env.internalServiceToken,
    email,
  };
  for (const [name, value] of Object.entries(forbidden)) {
    assert.ok(value.length >= 8, `${name} is a real value`);
    assert.ok(!logs.includes(value), `${name} appears in the logs`);
  }
  const resetToken = new URL(h.sink.linkFor(email, "Reset your password")).pathname.split("/").pop()!;
  assert.ok(!logs.includes(resetToken), "the reset token appears in the logs");
});

test("request bodies: over 64 KiB is 413, chunked (no declared length) is 411", async () => {
  const big = await fetch(`${h.url}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": randomIp() },
    body: JSON.stringify({ email: "a@example.test", password: "x".repeat(70 * 1024) }),
  });
  assert.equal(big.status, 413);

  const status = await new Promise<number>((resolve, reject) => {
    const url = new URL(`${h.url}/api/auth/sign-in/email`);
    const req = request(
      { host: url.hostname, port: url.port, path: url.pathname, method: "POST", headers: { "content-type": "application/json" } },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("error", reject);
    req.write("{");
    req.end('"email":"a@example.test","password":"x"}');
  });
  assert.equal(status, 411);
});

test("rate limits per client address: password reset 3 per minute, invitations 10 per minute", async () => {
  const resetIp = randomIp();
  const resets: number[] = [];
  for (let i = 0; i < 4; i++) {
    resets.push((await postFrom(resetIp, "/request-password-reset", { email: uniqueEmail("r"), redirectTo: `${h.env.publicBaseUrl}/r` })).status);
  }
  assert.deepEqual(resets, [200, 200, 200, 429]);

  const ownerEmail = uniqueEmail("owner");
  const owner = await h.verifiedUser(ownerEmail);
  const orgId = await h.organizationOwnedBy(ownerEmail, "limits");
  const inviteIp = randomIp();
  const invites: number[] = [];
  for (let i = 0; i < 11; i++) {
    invites.push((await postFrom(inviteIp, "/organization/invite-member", { organizationId: orgId, email: uniqueEmail("i"), role: "member" }, owner)).status);
  }
  assert.deepEqual(invites, [...Array(10).fill(200), 429]);
  // Another client address is not affected.
  assert.equal((await postFrom(randomIp(), "/organization/invite-member", { organizationId: orgId, email: uniqueEmail("i"), role: "member" }, owner)).status, 200);
});

test("an expired session is rejected by get-session and /internal/authorize", async () => {
  const email = uniqueEmail("expiry");
  const cookie = await h.verifiedUser(email);
  const orgId = await h.organizationOwnedBy(email, "expiry");
  assert.equal((await h.internal("/authorize", { organizationId: orgId, permissions: { customer: ["read"] } }, cookie)).status, 200);

  await h.app.pool.query(`UPDATE session SET "expiresAt" = now() - interval '1 minute' WHERE "userId" = $1`, [await h.userId(email)]);
  const session = await fetch(`${h.url}/api/auth/get-session`, { headers: { cookie, "x-real-ip": randomIp() } });
  assert.equal(await session.text(), "null");
  const authorize = await h.internal("/authorize", { organizationId: orgId, permissions: { customer: ["read"] } }, cookie);
  assert.equal(authorize.status, 401);
  assert.equal(((await authorize.json()) as { reason: string }).reason, "no_session");
});
