import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import pg from "pg";
import { statements } from "../src/auth.ts";
import { clientAs, randomIp, startHarness, uniqueEmail } from "./helpers.ts";

/**
 * The authorization context and its cache (AUTH-SERVICE.md, "Authorization cache"):
 *   - our permission evaluation gives Better Auth's answer for every role, resource and action;
 *   - a warm request reads no table;
 *   - every kind of change applies on the very next request.
 */

let h: Awaited<ReturnType<typeof startHarness>>;
let db: pg.Client;
let ownerEmail: string;
let owner: string;
let orgId: string;

const vocabulary = statements as unknown as Record<string, readonly string[]>;
const id = () => randomBytes(16).toString("hex");

async function authorize(cookie: string, organizationId: string, permissions: Record<string, string[]>) {
  const res = await h.internal("/authorize", { organizationId, permissions }, cookie);
  return { status: res.status, body: (await res.json()) as { allowed?: boolean; reason?: string } };
}

async function context(cookie: string, organizationId?: string) {
  const res = await h.internal("/context", organizationId ? { organizationId } : {}, cookie);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** A signed-in member of orgId with the given role string; returns cookie and user ID. */
async function member(role: string): Promise<{ cookie: string; userId: string; email: string }> {
  const email = uniqueEmail("m");
  const cookie = await h.verifiedUser(email);
  const userId = await h.userId(email);
  await db.query(`INSERT INTO member (id, "organizationId", "userId", role, "createdAt") VALUES ($1, $2, $3, $4, now())`, [
    id(),
    orgId,
    userId,
    role,
  ]);
  return { cookie, userId, email };
}

/** Counts connection checkouts from the service's pool while fn runs (every query takes one). */
async function poolCheckouts(fn: () => Promise<unknown>): Promise<number> {
  let count = 0;
  const onAcquire = () => count++;
  h.app.pool.on("acquire", onAcquire);
  try {
    await fn();
  } finally {
    h.app.pool.off("acquire", onAcquire);
  }
  return count;
}

before(async () => {
  h = await startHarness();
  db = clientAs(h.env, h.env.db.user, h.env.db.password);
  await db.connect();
  ownerEmail = uniqueEmail("owner");
  owner = await h.verifiedUser(ownerEmail);
  orgId = await h.organizationOwnedBy(ownerEmail, "ctx");
  // Custom roles: a new one, and one named like a built-in role (Better Auth merges those).
  for (const [role, permission] of [
    ["project-reader", { project: ["read"] }],
    ["customer-editor", { customer: ["read", "update"] }],
    ["member", { project: ["update"] }],
  ] as const) {
    await db.query(`INSERT INTO "organizationRole" (id, "organizationId", role, permission, "createdAt") VALUES ($1, $2, $3, $4, now())`, [
      id(),
      orgId,
      role,
      JSON.stringify(permission),
    ]);
  }
});

after(async () => {
  await db.end();
  await h.close();
});

test("permission evaluation matches Better Auth for every role, resource and action", async () => {
  const roles = ["owner", "admin", "member", "project-reader", "customer-editor", "member,project-reader", "project-reader, customer-editor", "nonexistent"];
  const requests: Record<string, string[]>[] = [];
  for (const [resource, actions] of Object.entries(vocabulary)) for (const action of actions) requests.push({ [resource]: [action] });
  requests.push({ customer: ["read", "update"] }, { customer: ["read"], project: ["read"] }, { project: ["read", "update"] });

  let compared = 0;
  for (const role of roles) {
    const m = await member(role);
    for (const permissions of requests) {
      const ours = await authorize(m.cookie, orgId, permissions);
      const theirs = await h.post("/organization/has-permission", { organizationId: orgId, permissions }, m.cookie);
      const expected = theirs.status === 200 && ((await theirs.json()) as { success?: boolean }).success === true;
      assert.equal(ours.status, 200);
      assert.equal(ours.body.allowed === true, expected, `role "${role}", ${JSON.stringify(permissions)}`);
      compared++;
    }
  }
  assert.equal(compared, 200, `compared ${compared}`); // 8 roles x 25 requests
});

test("a warm request reads no table, only the change barrier", async () => {
  const m = await member("customer-editor");
  await authorize(m.cookie, orgId, { customer: ["read"] }); // warm
  const checkouts = await poolCheckouts(() => authorize(m.cookie, orgId, { customer: ["update"] }));
  assert.equal(checkouts, 0);
  const contextCheckouts = await poolCheckouts(() => context(m.cookie, orgId));
  assert.equal(contextCheckouts, 0);
});

test("context: user, organizations, role and permissions in one call", async () => {
  const m = await member("customer-editor");
  const { status, body } = await context(m.cookie, orgId);
  assert.equal(status, 200);
  assert.equal((body.user as { email: string }).email, m.email.toLowerCase());
  assert.equal((body.user as { platformRole: string }).platformRole, "user");
  assert.deepEqual(
    (body.organizations as { id: string; role: string }[]).map((o) => [o.id, o.role]),
    [[orgId, "customer-editor"]],
  );
  const org = body.organization as { role: string; code: string; permissions: Record<string, string[]> };
  assert.equal(org.role, "customer-editor");
  assert.match(org.code, /^[A-Z][A-Z0-9]{3}$/);
  assert.equal((body.organizations as { code: string }[])[0]!.code, org.code);
  assert.deepEqual(org.permissions.customer, ["read", "update"]);
  assert.equal(typeof (body.session as { refreshDue: boolean }).refreshDue, "boolean");

  const bySlug = (await context(m.cookie)).body.organizations as { id: string; slug: string }[];
  const slugged = await h.internal("/context", { organizationSlug: bySlug[0]!.slug }, m.cookie);
  assert.equal(((await slugged.json()) as { organization: { id: string; role: string } }).organization.id, orgId);
  const unknownSlug = await h.internal("/context", { organizationSlug: "no-such-org" }, m.cookie);
  assert.equal(((await unknownSlug.json()) as { organization: { reason: string } }).organization.reason, "not_member");

  const other = await h.organizationOwnedBy(ownerEmail, "ctx-other");
  assert.equal(((await context(m.cookie, other)).body.organization as { reason: string }).reason, "not_member");
  assert.equal((await context("")).status, 401);
  assert.equal((await h.internal("/context", { organizationId: "bad id!" }, m.cookie)).status, 400);
});

test("context for a superviewer lists every organization with read permissions", async () => {
  const email = uniqueEmail("sv");
  const cookie = await h.verifiedUser(email, undefined, "superviewer");
  const { body } = await context(cookie, orgId);
  assert.ok((body.organizations as { id: string }[]).some((o) => o.id === orgId));
  const org = body.organization as { platformRole: string; permissions: Record<string, string[]> };
  assert.equal(org.platformRole, "superviewer");
  assert.ok(Object.values(org.permissions).every((actions) => actions.every((a) => a === "read")));
});

/** Warms the cache, runs the change, and checks the very next request. */
async function changeAppliesOnNextRequest(
  cookie: string,
  permissions: Record<string, string[]>,
  before: boolean | 401,
  change: () => Promise<unknown>,
  after: boolean | 401 | "not_member",
) {
  const first = await authorize(cookie, orgId, permissions);
  const second = await authorize(cookie, orgId, permissions); // served from the cache
  for (const r of [first, second]) {
    if (before === 401) assert.equal(r.status, 401);
    else assert.equal(r.body.allowed, before);
  }
  await change();
  const next = await authorize(cookie, orgId, permissions);
  if (after === 401) assert.equal(next.status, 401, JSON.stringify(next.body));
  else if (after === "not_member") assert.equal(next.body.reason, "not_member");
  else assert.equal(next.body.allowed, after, JSON.stringify(next.body));
}

test("revocation: sign-out", async () => {
  const m = await member("member");
  await changeAppliesOnNextRequest(m.cookie, { customer: ["read"] }, true, async () => {
    const res = await fetch(`${h.url}/api/auth/sign-out`, {
      method: "POST",
      headers: { cookie: m.cookie, origin: h.env.publicBaseUrl, "x-real-ip": randomIp(), "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(res.status, 200);
  }, 401);
});

test("revocation: session expired or deleted in the database", async () => {
  const a = await member("member");
  await changeAppliesOnNextRequest(a.cookie, { customer: ["read"] }, true, () =>
    db.query(`UPDATE session SET "expiresAt" = now() - interval '1 minute' WHERE "userId" = $1`, [a.userId]),
  401);
  const b = await member("member");
  await changeAppliesOnNextRequest(b.cookie, { customer: ["read"] }, true, () => db.query(`DELETE FROM session WHERE "userId" = $1`, [b.userId]), 401);
});

test("revocation: membership removed, and role changed", async () => {
  const a = await member("member");
  await changeAppliesOnNextRequest(a.cookie, { customer: ["read"] }, true, () =>
    db.query(`DELETE FROM member WHERE "userId" = $1 AND "organizationId" = $2`, [a.userId, orgId]),
  "not_member");
  const b = await member("member");
  await changeAppliesOnNextRequest(b.cookie, { customer: ["delete"] }, false, () =>
    db.query(`UPDATE member SET role = 'admin' WHERE "userId" = $1 AND "organizationId" = $2`, [b.userId, orgId]),
  true);
});

test("revocation: custom role edited through Better Auth, and deleted", async () => {
  await db.query(`INSERT INTO "organizationRole" (id, "organizationId", role, permission, "createdAt") VALUES ($1, $2, 'temp-role', $3, now())`, [
    id(),
    orgId,
    JSON.stringify({ customer: ["read"] }),
  ]);
  const m = await member("temp-role");
  await changeAppliesOnNextRequest(m.cookie, { customer: ["update"] }, false, async () => {
    const res = await h.post(
      "/organization/update-role",
      { organizationId: orgId, roleName: "temp-role", data: { permission: { customer: ["read", "update"] } } },
      owner,
    );
    assert.equal(res.status, 200, await res.clone().text());
  }, true);
  await changeAppliesOnNextRequest(m.cookie, { customer: ["read"] }, true, () =>
    db.query(`DELETE FROM "organizationRole" WHERE "organizationId" = $1 AND role = 'temp-role'`, [orgId]),
  false);
});

test("revocation: organization deleted, and platform role changed", async () => {
  const email = uniqueEmail("solo");
  const cookie = await h.verifiedUser(email);
  const solo = await h.organizationOwnedBy(email, "solo");
  const check = () => authorize(cookie, solo, { customer: ["read"] });
  assert.equal((await check()).body.allowed, true);
  assert.equal((await check()).body.allowed, true);
  await db.query(`DELETE FROM member WHERE "organizationId" = $1`, [solo]);
  await db.query(`DELETE FROM organization WHERE id = $1`, [solo]);
  assert.equal((await check()).body.reason, "not_member");

  const m = await member("member");
  await changeAppliesOnNextRequest(m.cookie, { customer: ["delete"] }, false, () =>
    db.query(`UPDATE "user" SET "platformRole" = 'superadmin' WHERE id = $1`, [m.userId]),
  true);
});

test("open invitations come with the context on request, from the cache, and follow every change", async () => {
  const email = uniqueEmail("invitee");
  const invitee = await h.verifiedUser(email);
  const invitations = async () => {
    const res = await h.internal("/context", { invitations: true }, invitee);
    assert.equal(res.status, 200);
    return ((await res.json()) as { invitations: { id: string; organizationName: string; role: string }[] }).invitations;
  };
  assert.deepEqual(await invitations(), []);
  assert.equal(((await (await h.internal("/context", {}, invitee)).json()) as Record<string, unknown>).invitations, undefined, "only on request");
  assert.equal((await h.internal("/context", { invitations: "yes" }, invitee)).status, 400);

  const invite = async () => {
    const res = await h.post("/organization/invite-member", { email, role: "member", organizationId: orgId }, owner);
    assert.equal(res.status, 200);
    return ((await res.json()) as { id: string }).id;
  };
  const first = await invite();
  assert.deepEqual((await invitations()).map((i) => [i.id, i.role]), [[first, "member"]]);
  assert.equal(await poolCheckouts(invitations), 0, "warm: no table read");

  await db.query(`UPDATE organization SET name = 'Renamed for invitations' WHERE id = $1`, [orgId]);
  assert.equal((await invitations())[0]?.organizationName, "Renamed for invitations");

  assert.equal((await h.post("/organization/cancel-invitation", { invitationId: first }, owner)).status, 200);
  assert.deepEqual(await invitations(), []);

  const second = await invite();
  assert.deepEqual((await invitations()).map((i) => i.id), [second]);
  await db.query(`UPDATE invitation SET "expiresAt" = now() - interval '1 minute' WHERE id = $1`, [second]);
  assert.deepEqual(await invitations(), [], "expired");
  await db.query(`UPDATE invitation SET "expiresAt" = now() + interval '1 day' WHERE id = $1`, [second]);
  assert.equal((await invitations()).length, 1);
  assert.equal((await h.post("/organization/reject-invitation", { invitationId: second }, invitee)).status, 200);
  assert.deepEqual(await invitations(), []);
});

test("a lost listener connection empties and disables the cache until it reconnects", async () => {
  const m = await member("member");
  await authorize(m.cookie, orgId, { customer: ["read"] });
  assert.ok(h.app.cache.enabled);
  await db.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query = 'SELECT 1' OR query = 'LISTEN auth_cache'`);
  for (let i = 0; i < 40 && h.app.cache.enabled; i++) await new Promise((r) => setTimeout(r, 25));
  // While down: no cache, and readiness says so; requests are still answered from the database.
  const ready = await fetch(`${h.url}/health/ready`);
  if (!h.app.cache.enabled) assert.equal(ready.status, 503);
  assert.equal(h.app.cache.sessions.size, 0);
  assert.equal((await authorize(m.cookie, orgId, { customer: ["read"] })).body.allowed, true);
  for (let i = 0; i < 100 && !h.app.cache.enabled; i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(h.app.cache.enabled, "listener reconnected");
  assert.equal((await fetch(`${h.url}/health/ready`)).status, 200);
});
