import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { statements } from "../src/auth.ts";
import { clientAs, randomIp, startHarness, uniqueEmail } from "./helpers.ts";

let h: Awaited<ReturnType<typeof startHarness>>;
let owner: string; // cookie
let outsider: string;
let viewer: string; // member with a custom role that grants project:read only
let orgId: string;
let otherOrgId: string;

async function json(res: Response) {
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}


async function activeOrganization(cookie: string): Promise<string | null> {
  const res = await fetch(`${h.url}/api/auth/get-session`, { headers: { cookie, "x-real-ip": randomIp() } });
  const body = (await res.json()) as { session: { activeOrganizationId: string | null } };
  return body.session.activeOrganizationId;
}

before(async () => {
  h = await startHarness();
  const ownerEmail = uniqueEmail("owner");
  owner = await h.verifiedUser(ownerEmail);
  outsider = await h.verifiedUser(uniqueEmail("outsider"));
  const viewerEmail = uniqueEmail("viewer");
  viewer = await h.verifiedUser(viewerEmail);
  orgId = await h.organizationOwnedBy(ownerEmail, "acme");
  otherOrgId = await h.organizationOwnedBy(ownerEmail, "other");

  const role = await h.post(
    "/organization/create-role",
    { organizationId: orgId, role: "project-reader", permission: { project: ["read"] } },
    owner,
  );
  assert.equal(role.status, 200, await role.clone().text());

  // Membership with the custom role, inserted directly (invitations are tested in invitation.test.ts).
  const db = clientAs(h.env, h.env.db.user, h.env.db.password);
  await db.connect();
  await db.query(
    `INSERT INTO member (id, "organizationId", "userId", role, "createdAt")
     SELECT $1, $2, id, 'project-reader', now() FROM "user" WHERE email = $3`,
    [randomBytes(16).toString("hex"), orgId, viewerEmail],
  );
  await db.end();
});

after(async () => {
  await h.close();
});

test("the session cookie is shared across apps: parent domain, Secure, __Secure- prefix", async () => {
  const res = await h.post("/sign-in/email", { email: uniqueEmail("x"), password: "nope-nope-nope" });
  assert.equal(res.status, 401);
  const email = uniqueEmail("cookie");
  await h.verifiedUser(email);
  const signIn = await h.post("/sign-in/email", { email, password: "correct horse battery staple" });
  const session = signIn.headers.getSetCookie().find((c) => c.includes("session_token="));
  assert.ok(session, "session cookie set");
  assert.match(session, /^__Secure-/);
  assert.match(session, new RegExp(`Domain=${h.env.cookieDomain.replace(".", "\\.")}`, "i"));
  assert.match(session, /Secure/);
  assert.match(session, /HttpOnly/);
  assert.match(session, /SameSite=Lax/i);
});

test("reset links point at the account app (baseURL)", async () => {
  const email = uniqueEmail("links");
  await h.verifiedUser(email);
  const reset = await h.post("/request-password-reset", { email, redirectTo: `${h.env.publicBaseUrl}/reset-password` });
  assert.equal(reset.status, 200);
  assert.ok(h.sink.linkFor(email, "Reset").startsWith(`${h.env.publicBaseUrl}/api/auth/reset-password/`));
});

test("sign-up is disabled: accounts come from invitations only", async () => {
  const res = await h.post("/sign-up/email", { email: uniqueEmail("signup"), password: "correct horse battery staple", name: "u" });
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as { code: string }).code, "EMAIL_PASSWORD_SIGN_UP_DISABLED");
});

test("organization/create is closed to everyone, superadmins included", async () => {
  const email = uniqueEmail("creator");
  const admin = await h.verifiedUser(email, undefined, "superadmin");
  const res = await h.post("/organization/create", { name: "x", slug: `x-${randomBytes(4).toString("hex")}` }, admin);
  assert.equal(res.status, 403);
});

test("an unverified user cannot sign in", async () => {
  const email = uniqueEmail("unverified");
  await h.verifiedUser(email);
  const db = clientAs(h.env, h.env.db.user, h.env.db.password);
  await db.connect();
  await db.query('UPDATE "user" SET "emailVerified" = false WHERE email = $1', [email]);
  await db.end();
  const res = await h.post("/sign-in/email", { email, password: "correct horse battery staple" });
  assert.equal(res.status, 403);
});

test("authorize: no session is 401", async () => {
  const res = await json(await h.internal("/authorize", { organizationId: orgId, permissions: { customer: ["read"] } }));
  assert.deepEqual(res, { status: 401, body: { reason: "no_session" } });
});

test("authorize: owner is allowed", async () => {
  const res = await json(await h.internal("/authorize", { organizationId: orgId, permissions: { customer: ["update", "delete"] } }, owner));
  assert.equal(res.status, 200);
  assert.equal(res.body.allowed, true);
  assert.equal(res.body.organizationId, orgId);
});

test("authorize: a non-member and a forged organization ID are not_member, never 401", async () => {
  for (const [cookie, org] of [
    [outsider, orgId],
    [owner, "forged-organization-id"],
  ] as const) {
    const res = await json(await h.internal("/authorize", { organizationId: org, permissions: { customer: ["read"] } }, cookie));
    assert.equal(res.status, 200);
    assert.equal(res.body.allowed, false);
    assert.equal(res.body.reason, "not_member");
  }
});

test("authorize by organization code (the Spring apps' API paths): same answers as by ID", async () => {
  const db = clientAs(h.env, h.env.db.user, h.env.db.password);
  await db.connect();
  const code = (await db.query<{ code: string }>("SELECT code FROM organization WHERE id = $1", [orgId])).rows[0]!.code;
  await db.end();
  const allowed = await json(await h.internal("/authorize", { organizationCode: code, permissions: { customer: ["read"] } }, owner));
  assert.deepEqual([allowed.status, allowed.body.allowed, allowed.body.organizationId, allowed.body.organizationCode], [200, true, orgId, code]);
  const outsiders = await json(await h.internal("/authorize", { organizationCode: code, permissions: { customer: ["read"] } }, outsider));
  assert.deepEqual([outsiders.body.allowed, outsiders.body.reason], [false, "not_member"]);
  // An unknown code looks like any organization the user is not a member of.
  const unknown = await json(await h.internal("/authorize", { organizationCode: "Q9Q9", permissions: { customer: ["read"] } }, owner));
  assert.deepEqual([unknown.status, unknown.body.allowed, unknown.body.reason], [200, false, "not_member"]);
  assert.equal((await h.internal("/authorize", { organizationCode: "Q9Q9", permissions: { customer: ["read"] } })).status, 401);
  // Created under that code later: the cached "no such code" is dropped by the change notification.
  const db2 = clientAs(h.env, h.env.db.user, h.env.db.password);
  await db2.connect();
  const newId = randomBytes(12).toString("hex");
  await db2.query(`INSERT INTO organization (id, name, slug, code, "createdAt") VALUES ($1, 'Q', $2, 'Q9Q9', now())`, [newId, `q-${newId}`]);
  await db2.query(
    `INSERT INTO member (id, "organizationId", "userId", role, "createdAt")
     SELECT $1, $2, "userId", 'owner', now() FROM member WHERE "organizationId" = $3 AND role = 'owner' LIMIT 1`,
    [randomBytes(12).toString("hex"), newId, orgId],
  );
  await db2.end();
  const created = await json(await h.internal("/authorize", { organizationCode: "Q9Q9", permissions: { customer: ["read"] } }, owner));
  assert.deepEqual([created.body.allowed, created.body.organizationId], [true, newId]);
  const perms = await json(await h.internal("/permissions", { organizationCode: code }, viewer));
  assert.deepEqual(perms.body.permissions, { project: ["read"] });
});

test("authorize: a dynamic role without the permission is missing_permission", async () => {
  const denied = await json(await h.internal("/authorize", { organizationId: orgId, permissions: { customer: ["read"] } }, viewer));
  assert.deepEqual([denied.body.allowed, denied.body.reason], [false, "missing_permission"]);
  const allowed = await json(await h.internal("/authorize", { organizationId: orgId, permissions: { project: ["read"] } }, viewer));
  assert.equal(allowed.body.allowed, true);
});

test("authorize: unknown resources, actions and malformed bodies are 400", async () => {
  for (const body of [
    { organizationId: orgId, permissions: { invoice: ["read"] } },
    { organizationId: orgId, permissions: { customer: ["export"] } },
    { organizationId: orgId, permissions: {} },
    { organizationId: "", permissions: { customer: ["read"] } },
    { organizationId: "has spaces", permissions: { customer: ["read"] } },
    { permissions: { customer: ["read"] } },
    { organizationCode: "acme", permissions: { customer: ["read"] } },
    { organizationCode: "1ACM", permissions: { customer: ["read"] } },
    { organizationCode: "ACMEX", permissions: { customer: ["read"] } },
    { organizationId: orgId, organizationCode: "ACME", permissions: { customer: ["read"] } },
  ]) {
    assert.equal((await h.internal("/authorize", body, owner)).status, 400, JSON.stringify(body));
  }
});

test("authorize uses the organization in the request and never changes the active organization", async () => {
  const before = await activeOrganization(owner);
  for (const org of [orgId, otherOrgId]) {
    const res = await json(await h.internal("/authorize", { organizationId: org, permissions: { project: ["delete"] } }, owner));
    assert.equal(res.body.allowed, true);
  }
  assert.equal(await activeOrganization(owner), before);
});

test("permissions matches authorize for every vocabulary pair", async () => {
  for (const cookie of [owner, viewer]) {
    const res = await json(await h.internal("/permissions", { organizationId: orgId }, cookie));
    assert.equal(res.status, 200);
    const granted = res.body.permissions as Record<string, string[]>;
    for (const [resource, actions] of Object.entries(statements)) {
      for (const action of actions) {
        const single = await json(
          await h.internal("/authorize", { organizationId: orgId, permissions: { [resource]: [action] } }, cookie),
        );
        assert.equal(granted[resource]?.includes(action) ?? false, single.body.allowed, `${resource}:${action}`);
      }
    }
  }
  const viewerPerms = await json(await h.internal("/permissions", { organizationId: orgId }, viewer));
  assert.deepEqual(viewerPerms.body.permissions, { project: ["read"] });
});

test("permissions for a non-member is not_member", async () => {
  const res = await json(await h.internal("/permissions", { organizationId: orgId }, outsider));
  assert.equal(res.body.reason, "not_member");
});

test("sign-out revokes the session on the next authorize", async () => {
  const email = uniqueEmail("revoke");
  const cookie = await h.verifiedUser(email);
  const org = await h.organizationOwnedBy(email, "revoke");
  assert.equal((await h.internal("/authorize", { organizationId: org, permissions: { customer: ["read"] } }, cookie)).status, 200);
  const out = await h.post("/sign-out", {}, cookie);
  assert.equal(out.status, 200);
  assert.equal((await h.internal("/authorize", { organizationId: org, permissions: { customer: ["read"] } }, cookie)).status, 401);
});
