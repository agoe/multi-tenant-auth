import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { clientAs, cookieFrom, randomIp, startHarness, uniqueEmail } from "./helpers.ts";

/**
 * Superusers (platform roles), invite-only accounts and platform administration (platform.ts).
 */

let h: Awaited<ReturnType<typeof startHarness>>;
let superadmin: string; // cookies
let superviewer: string;
let ownerEmail: string;
let owner: string;
let orgId: string;

const PASSWORD = "correct horse battery staple";
const slug = (name: string) => `${name}-${randomBytes(4).toString("hex")}`;

async function json(res: Response) {
  return { status: res.status, body: (await res.json()) as Record<string, unknown> & Record<string, any> };
}

const get = (path: string, cookie = "") =>
  fetch(`${h.url}/api/auth${path}`, { headers: { "x-real-ip": randomIp(), ...(cookie ? { cookie } : {}) } });

const authorize = (cookie: string, organizationId: string, permissions: Record<string, string[]>) =>
  h.internal("/authorize", { organizationId, permissions }, cookie).then(json);

/** The invitation ID from the newest invitation mail to `email`. */
function invitationIdFor(email: string): string {
  const link = new URL(h.sink.linkFor(email, "Invitation to"));
  assert.equal(link.origin, h.env.publicBaseUrl, "invitation links open the account app");
  const match = link.pathname.match(/^\/invite\/([^/]+)$/);
  assert.ok(match, `invitation link path: ${link.pathname}`);
  return decodeURIComponent(match[1]!);
}

before(async () => {
  h = await startHarness();
  superadmin = await h.verifiedUser(uniqueEmail("superadmin"), PASSWORD, "superadmin");
  superviewer = await h.verifiedUser(uniqueEmail("superviewer"), PASSWORD, "superviewer");
  ownerEmail = uniqueEmail("owner");
  owner = await h.verifiedUser(ownerEmail);
  orgId = await h.organizationOwnedBy(ownerEmail, "tenant");
});

after(async () => {
  await h.close();
});

// --- Superusers in /internal/authorize -----------------------------------------------------------

test("superadmin: every permission in every organization, without being a member", async () => {
  for (const permissions of [{ customer: ["read"] }, { customer: ["delete"] }, { project: ["create", "update"] }, { member: ["delete"] }] as Record<string, string[]>[]) {
    const res = await authorize(superadmin, orgId, permissions);
    assert.equal(res.body.allowed, true, JSON.stringify(permissions));
    assert.equal(res.body.platformRole, "superadmin");
  }
  const list = await json(await get("/organization/list", superadmin));
  assert.deepEqual(list.body, [], "a superadmin is not a member of anything");
});

test("superviewer: read actions only", async () => {
  assert.equal((await authorize(superviewer, orgId, { customer: ["read"], project: ["read"] })).body.allowed, true);
  for (const permissions of [{ customer: ["create"] }, { project: ["delete"] }, { customer: ["read", "update"] }] as Record<string, string[]>[]) {
    const res = await authorize(superviewer, orgId, permissions);
    assert.deepEqual([res.body.allowed, res.body.reason], [false, "missing_permission"], JSON.stringify(permissions));
  }
  const perms = await json(await h.internal("/permissions", { organizationId: orgId }, superviewer));
  for (const actions of Object.values(perms.body.permissions as Record<string, string[]>)) {
    assert.deepEqual(actions, ["read"]);
  }
});

test("superusers get not_member for an organization that does not exist", async () => {
  for (const cookie of [superadmin, superviewer]) {
    const res = await authorize(cookie, "doesNotExist123", { customer: ["read"] });
    assert.deepEqual([res.body.allowed, res.body.reason], [false, "not_member"]);
  }
});

test("platformRole cannot be set through the API", async () => {
  const email = uniqueEmail("climber");
  const cookie = await h.verifiedUser(email);
  const res = await h.post("/update-user", { name: "x", platformRole: "superadmin" }, cookie);
  assert.notEqual(res.status, 200, "update-user must reject platformRole");
  const after = await authorize(cookie, orgId, { customer: ["read"] });
  assert.equal(after.body.reason, "not_member");
});

// --- Platform organization list and creation -----------------------------------------------------

test("/platform/organizations: all organizations for superusers, 403 for everyone else", async () => {
  for (const cookie of [superadmin, superviewer]) {
    const res = await json(await get("/platform/organizations", cookie));
    assert.equal(res.status, 200);
    assert.ok((res.body as unknown as { id: string }[]).some((o) => o.id === orgId));
  }
  assert.equal((await get("/platform/organizations", owner)).status, 403);
  assert.equal((await get("/platform/organizations")).status, 401);
});

test("superadmin creates an organization: no members, and the owner gets an invitation", async () => {
  const email = uniqueEmail("new-owner");
  const s = slug("created");
  const res = await json(await h.post("/platform/organization/create", { name: "Created Org", slug: s, ownerEmail: email }, superadmin));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const id = res.body.organization.id as string;
  const members = await json(await get(`/platform/organization/members?organizationId=${id}`, superadmin));
  assert.deepEqual(members.body.members, []);
  assert.equal(members.body.invitations.length, 1);
  assert.equal(members.body.invitations[0].role, "owner");
  assert.equal(invitationIdFor(email), res.body.invitationId);

  const again = await h.post("/platform/organization/create", { name: "Dup", slug: s, ownerEmail: email }, superadmin);
  assert.equal(again.status, 400);
  const badSlug = await h.post("/platform/organization/create", { name: "Bad", slug: "Bad Slug!", ownerEmail: email }, superadmin);
  assert.equal(badSlug.status, 400);
  const viewerTry = await h.post("/platform/organization/create", { name: "V", slug: slug("v"), ownerEmail: email }, superviewer);
  assert.equal(viewerTry.status, 403);
  const ownerTry = await h.post("/platform/organization/create", { name: "O", slug: slug("o"), ownerEmail: email }, owner);
  assert.equal(ownerTry.status, 403);
});

test("organization codes: given or suggested from the name, a letter then letters or digits, unique, never changed", async () => {
  const email = uniqueEmail("code-owner");
  // A letter first, then letters or digits, e.g. K2X9.
  const any = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const code = String.fromCharCode(65 + Math.floor(Math.random() * 26)) + Array.from({ length: 2 }, () => any[Math.floor(Math.random() * 36)]).join("") + String(Math.floor(Math.random() * 10));
  const given = await json(await h.post("/platform/organization/create", { name: "Coded", slug: slug("coded"), code: code.toLowerCase(), ownerEmail: email }, superadmin));
  assert.equal(given.status, 200, JSON.stringify(given.body));
  assert.equal(given.body.organization.code, code, "upper-cased");
  const taken = await h.post("/platform/organization/create", { name: "Coded 2", slug: slug("coded"), code, ownerEmail: email }, superadmin);
  assert.equal(taken.status, 400);
  for (const bad of ["ABC", "ABCDE", "1BCD", "ÄBCD", "A-CD"]) {
    const res = await h.post("/platform/organization/create", { name: "Bad code", slug: slug("bad"), code: bad, ownerEmail: email }, superadmin);
    assert.equal(res.status, 400, bad);
  }
  // Without a code, the database suggests one from the name; a second one with the same name differs.
  const first = await json(await h.post("/platform/organization/create", { name: "Zylophon Werke", slug: slug("z"), ownerEmail: email }, superadmin));
  const second = await json(await h.post("/platform/organization/create", { name: "Zylophon Werke", slug: slug("z"), ownerEmail: email }, superadmin));
  assert.match(first.body.organization.code, /^ZYL[A-Z0-9]$/);
  assert.match(second.body.organization.code, /^ZYL[A-Z0-9]$/);
  // A name that starts with digits: the code starts at the first letter.
  const digits = await json(await h.post("/platform/organization/create", { name: "4Wheels", slug: slug("w"), ownerEmail: email }, superadmin));
  assert.match(digits.body.organization.code, /^WHE[A-Z0-9]$/);
  assert.notEqual(first.body.organization.code, second.body.organization.code);
  // Immutable and well-formed in the database itself.
  const db = clientAs(h.env, h.env.db.user, h.env.db.password);
  await db.connect();
  try {
    await assert.rejects(db.query(`UPDATE organization SET code = 'QQQQ' WHERE id = $1`, [given.body.organization.id]), /cannot be changed/);
    for (const bad of ["abcd", "1ABC"]) {
      await assert.rejects(db.query(`INSERT INTO organization (id, name, slug, code, "createdAt") VALUES ($1, 'x', $2, $3, now())`, [
        randomBytes(12).toString("hex"),
        slug("raw"),
        bad,
      ]));
    }
  } finally {
    await db.end();
  }
});

test("slugs start with a letter, at creation, on rename and in the database", async () => {
  const email = uniqueEmail("slug-owner");
  const digitFirst = await h.post("/platform/organization/create", { name: "Digits", slug: `9${slug("x")}`, ownerEmail: email }, superadmin);
  assert.equal(digitFirst.status, 400);
  // An owner renaming through Better Auth gets the same rule.
  const rename = await h.post("/organization/update", { organizationId: orgId, data: { slug: `1${slug("x")}` } }, owner);
  assert.equal(rename.status, 400, await rename.clone().text());
  const ok = await h.post("/organization/update", { organizationId: orgId, data: { slug: slug("renamed") } }, owner);
  assert.equal(ok.status, 200, await ok.clone().text());
  const db = clientAs(h.env, h.env.db.user, h.env.db.password);
  await db.connect();
  try {
    await assert.rejects(db.query(`UPDATE organization SET slug = '2fast' WHERE id = $1`, [orgId]), /organization_slug_format/);
  } finally {
    await db.end();
  }
});

// --- Invite-only accounts ------------------------------------------------------------------------

test("a new user signs up from an invitation, starts verified, and becomes a member on accept", async () => {
  const email = uniqueEmail("invitee");
  const invite = await h.post("/organization/invite-member", { organizationId: orgId, email, role: "member" }, owner);
  assert.equal(invite.status, 200, await invite.clone().text());
  const invitationId = invitationIdFor(email);

  const details = await json(await get(`/invitation/details?id=${invitationId}`));
  assert.equal(details.status, 200);
  assert.equal(details.body.email, email);
  assert.equal(details.body.role, "member");
  assert.equal(details.body.accountExists, false);
  assert.ok(details.body.organizationSlug);

  const signUp = await h.post("/invitation/sign-up", { invitationId, name: "Invitee", password: PASSWORD });
  assert.equal(signUp.status, 200, await signUp.clone().text());
  const cookie = cookieFrom(signUp);
  assert.match(cookie, /session_token=/);

  const accept = await h.post("/organization/accept-invitation", { invitationId }, cookie);
  assert.equal(accept.status, 200, await accept.clone().text());
  assert.equal((await authorize(cookie, orgId, { customer: ["read"] })).body.allowed, true);
  assert.equal((await authorize(cookie, orgId, { customer: ["delete"] })).body.reason, "missing_permission");

  // The invitation is used up, and the account signs in with its password.
  assert.equal((await h.post("/invitation/sign-up", { invitationId, name: "Again", password: PASSWORD })).status, 400);
  assert.equal((await get(`/invitation/details?id=${invitationId}`)).status, 400);
  assert.equal((await h.post("/sign-in/email", { email, password: PASSWORD })).status, 200);
});

test("an existing account cannot be re-created from an invitation; it signs in and accepts", async () => {
  const email = uniqueEmail("existing");
  const cookie = await h.verifiedUser(email);
  await h.post("/organization/invite-member", { organizationId: orgId, email, role: "admin" }, owner);
  const invitationId = invitationIdFor(email);
  assert.equal((await json(await get(`/invitation/details?id=${invitationId}`))).body.accountExists, true);
  const signUp = await h.post("/invitation/sign-up", { invitationId, name: "Hijack", password: "a different password" });
  assert.equal(signUp.status, 409);
  const accept = await h.post("/organization/accept-invitation", { invitationId }, cookie);
  assert.equal(accept.status, 200, await accept.clone().text());
  assert.equal((await authorize(cookie, orgId, { customer: ["delete"] })).body.allowed, true);
});

test("only the invited address can accept", async () => {
  const email = uniqueEmail("intended");
  await h.post("/organization/invite-member", { organizationId: orgId, email, role: "member" }, owner);
  const invitationId = invitationIdFor(email);
  const other = await h.verifiedUser(uniqueEmail("other"));
  const accept = await h.post("/organization/accept-invitation", { invitationId }, other);
  assert.equal(accept.status, 403);
});

test("invitation sign-up rejects expired, cancelled and unknown invitations and short passwords", async () => {
  const email = uniqueEmail("expired");
  await h.post("/organization/invite-member", { organizationId: orgId, email, role: "member" }, owner);
  const expiredId = invitationIdFor(email);
  const db = clientAs(h.env, h.env.db.user, h.env.db.password);
  await db.connect();
  await db.query(`UPDATE invitation SET "expiresAt" = now() - interval '1 minute' WHERE id = $1`, [expiredId]);
  await db.end();
  assert.equal((await get(`/invitation/details?id=${expiredId}`)).status, 400);
  assert.equal((await h.post("/invitation/sign-up", { invitationId: expiredId, name: "x", password: PASSWORD })).status, 400);

  const email2 = uniqueEmail("cancelled");
  await h.post("/organization/invite-member", { organizationId: orgId, email: email2, role: "member" }, owner);
  const cancelledId = invitationIdFor(email2);
  assert.equal((await h.post("/platform/organization/cancel-invitation", { invitationId: cancelledId }, superadmin)).status, 200);
  assert.equal((await h.post("/invitation/sign-up", { invitationId: cancelledId, name: "x", password: PASSWORD })).status, 400);

  assert.equal((await h.post("/invitation/sign-up", { invitationId: "nope", name: "x", password: PASSWORD })).status, 400);

  const email3 = uniqueEmail("short");
  await h.post("/organization/invite-member", { organizationId: orgId, email: email3, role: "member" }, owner);
  const shortId = invitationIdFor(email3);
  assert.equal((await h.post("/invitation/sign-up", { invitationId: shortId, name: "x", password: "short" })).status, 400);
});

test("invitations expire after 48 hours", async () => {
  const email = uniqueEmail("ttl");
  const before = Date.now();
  await h.post("/organization/invite-member", { organizationId: orgId, email, role: "member" }, owner);
  const details = await json(await get(`/invitation/details?id=${invitationIdFor(email)}`));
  const ttl = new Date(details.body.expiresAt).getTime() - before;
  assert.ok(Math.abs(ttl - 48 * 3600 * 1000) < 60_000, `ttl ${ttl}`);
});

test("one user can belong to several organizations through invitations", async () => {
  const email = uniqueEmail("multi");
  const secondOwnerEmail = uniqueEmail("owner2");
  const secondOwner = await h.verifiedUser(secondOwnerEmail);
  const secondOrg = await h.organizationOwnedBy(secondOwnerEmail, "second");

  await h.post("/organization/invite-member", { organizationId: orgId, email, role: "member" }, owner);
  const first = invitationIdFor(email);
  const cookie = cookieFrom(await h.post("/invitation/sign-up", { invitationId: first, name: "Multi", password: PASSWORD }));
  assert.equal((await h.post("/organization/accept-invitation", { invitationId: first }, cookie)).status, 200);

  await h.post("/organization/invite-member", { organizationId: secondOrg, email, role: "member" }, secondOwner);
  const second = invitationIdFor(email);
  assert.notEqual(second, first);
  assert.equal((await h.post("/organization/accept-invitation", { invitationId: second }, cookie)).status, 200);

  const list = (await json(await get("/organization/list", cookie))).body as unknown as { id: string }[];
  assert.deepEqual(new Set(list.map((o) => o.id)), new Set([orgId, secondOrg]));
});

// --- Platform member administration --------------------------------------------------------------

test("superadmin administers members of an organization it does not belong to", async () => {
  const org = await h.organizationOwnedBy(ownerEmail, "admin");
  const email = uniqueEmail("managed");
  const invited = await json(await h.post("/platform/organization/invite", { organizationId: org, email, role: "member" }, superadmin));
  assert.equal(invited.status, 200, JSON.stringify(invited.body));
  const invitationId = invitationIdFor(email);
  const cookie = cookieFrom(await h.post("/invitation/sign-up", { invitationId, name: "Managed", password: PASSWORD }));
  assert.equal((await h.post("/organization/accept-invitation", { invitationId }, cookie)).status, 200);

  const list = await json(await get(`/platform/organization/members?organizationId=${org}`, superadmin));
  const managed = list.body.members.find((m: { email: string }) => m.email === email);
  const ownerMember = list.body.members.find((m: { email: string }) => m.email === ownerEmail);
  assert.ok(managed && ownerMember);

  const promote = await h.post("/platform/organization/update-member-role", { organizationId: org, memberId: managed.id, role: "admin" }, superadmin);
  assert.equal(promote.status, 200);
  assert.equal((await authorize(cookie, org, { customer: ["delete"] })).body.allowed, true);

  // Last-owner rule: the only owner can be neither demoted nor removed.
  const demote = await h.post("/platform/organization/update-member-role", { organizationId: org, memberId: ownerMember.id, role: "member" }, superadmin);
  assert.equal(demote.status, 400);
  const removeOwner = await h.post("/platform/organization/remove-member", { organizationId: org, memberId: ownerMember.id }, superadmin);
  assert.equal(removeOwner.status, 400);

  const unknownRole = await h.post("/platform/organization/update-member-role", { organizationId: org, memberId: managed.id, role: "god" }, superadmin);
  assert.equal(unknownRole.status, 400);
  const foreignMember = await h.post("/platform/organization/remove-member", { organizationId: orgId, memberId: managed.id }, superadmin);
  assert.equal(foreignMember.status, 400, "a member ID from another organization is not found");

  const remove = await h.post("/platform/organization/remove-member", { organizationId: org, memberId: managed.id }, superadmin);
  assert.equal(remove.status, 200);
  assert.equal((await authorize(cookie, org, { customer: ["read"] })).body.reason, "not_member");

  const already = await h.post("/platform/organization/invite", { organizationId: org, email: ownerEmail, role: "member" }, superadmin);
  assert.equal(already.status, 400, "an existing member cannot be invited");
});

test("superviewer can list members but not change anything; members cannot use /platform", async () => {
  assert.equal((await get(`/platform/organization/members?organizationId=${orgId}`, superviewer)).status, 200);
  const email = uniqueEmail("nope");
  for (const [path, body] of [
    ["/platform/organization/invite", { organizationId: orgId, email, role: "member" }],
    ["/platform/organization/update-member-role", { organizationId: orgId, memberId: "x", role: "member" }],
    ["/platform/organization/remove-member", { organizationId: orgId, memberId: "x" }],
    ["/platform/organization/cancel-invitation", { invitationId: "x" }],
  ] as const) {
    assert.equal((await h.post(path, body, superviewer)).status, 403, path);
    assert.equal((await h.post(path, body, owner)).status, 403, path);
  }
  assert.equal((await get(`/platform/organization/members?organizationId=${orgId}`, owner)).status, 403);
});
