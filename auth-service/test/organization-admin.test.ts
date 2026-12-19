import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { clientAs, randomIp, startHarness, uniqueEmail } from "./helpers.ts";

// /internal/organization-admin: the account app's members and roles pages in one cached read.
// Every change made through Better Auth must show on the next read (change notifications).

let h: Awaited<ReturnType<typeof startHarness>>;
let owner: string; // cookies
let reader: string; // custom role with project:read only
let outsider: string;
let superviewer: string;
let superadmin: string;
let orgId: string;
let code: string;
let readerEmail: string;

type Admin = {
  organization: { id: string; code: string };
  members: { id: string; userId: string; role: string; email: string; name: string }[];
  invitations: { id: string; email: string; role: string }[] | null;
  canInvite: boolean;
  canUpdateMembers: boolean;
  catalog: { roles: { name: string; members: number }[]; assignable: string[]; canManageRoles: boolean };
  reason?: string;
};

async function admin(cookie: string, organizationCode = code): Promise<{ status: number; body: Admin }> {
  const res = await h.internal("/organization-admin", { organizationCode }, cookie);
  return { status: res.status, body: (await res.json()) as Admin };
}
const get = (path: string, cookie: string) => fetch(`${h.url}/api/auth${path}`, { headers: { cookie, "x-real-ip": randomIp() } });

before(async () => {
  h = await startHarness();
  const ownerEmail = uniqueEmail("owner");
  owner = await h.verifiedUser(ownerEmail);
  readerEmail = uniqueEmail("reader");
  reader = await h.verifiedUser(readerEmail);
  outsider = await h.verifiedUser(uniqueEmail("outsider"));
  superviewer = await h.verifiedUser(uniqueEmail("superviewer"), undefined, "superviewer");
  superadmin = await h.verifiedUser(uniqueEmail("superadmin"), undefined, "superadmin");
  orgId = await h.organizationOwnedBy(ownerEmail, "admin");
  const role = await h.post("/organization/create-role", { organizationId: orgId, role: "project-reader", permission: { project: ["read"] } }, owner);
  assert.equal(role.status, 200, await role.clone().text());
  const db = clientAs(h.env, h.env.db.user, h.env.db.password);
  await db.connect();
  await db.query(
    `INSERT INTO member (id, "organizationId", "userId", role, "createdAt")
     SELECT $1, $2, id, 'project-reader', now() FROM "user" WHERE email = $3`,
    [randomBytes(16).toString("hex"), orgId, readerEmail],
  );
  code = (await db.query<{ code: string }>("SELECT code FROM organization WHERE id = $1", [orgId])).rows[0]!.code;
  await db.end();
});

after(async () => {
  await h.close();
});

test("an owner gets members with email and name, invitations, the role catalog and full rights", async () => {
  const { status, body } = await admin(owner);
  assert.equal(status, 200);
  assert.equal(body.organization.id, orgId);
  assert.deepEqual(body.members.map((m) => m.role).sort(), ["owner", "project-reader"]);
  assert.ok(body.members.some((m) => m.email === readerEmail && m.name.length > 0));
  assert.deepEqual(body.invitations, []);
  assert.equal(body.canInvite, true);
  assert.equal(body.canUpdateMembers, true);
  assert.equal(body.catalog.canManageRoles, true);
  assert.equal(body.catalog.roles.find((r) => r.name === "project-reader")?.members, 1);
});

test("the catalog is the same as Better Auth's /roles/catalog, for an owner and a plain member", async () => {
  for (const cookie of [owner, reader]) {
    const own = (await (await get(`/roles/catalog?organizationId=${orgId}`, cookie)).json()) as unknown;
    assert.deepEqual((await admin(cookie)).body.catalog, own);
  }
});

test("a member without invitation rights sees members, but no invitations and no rights", async () => {
  const { status, body } = await admin(reader);
  assert.equal(status, 200);
  assert.equal(body.members.length, 2);
  assert.equal(body.invitations, null);
  assert.deepEqual([body.canInvite, body.canUpdateMembers, body.catalog.canManageRoles, body.catalog.assignable], [false, false, false, []]);
});

test("superusers see everything; only the superadmin may change", async () => {
  const viewer = (await admin(superviewer)).body;
  assert.deepEqual([viewer.invitations, viewer.canInvite, viewer.catalog.canManageRoles], [[], false, false]);
  const sa = (await admin(superadmin)).body;
  assert.deepEqual([sa.canInvite, sa.canUpdateMembers, sa.catalog.canManageRoles], [true, true, true]);
});

test("outsiders, unknown codes, no session and malformed codes", async () => {
  assert.deepEqual(await admin(outsider), { status: 200, body: { reason: "not_member" } as Admin });
  assert.deepEqual(await admin(owner, "Q8Q8"), { status: 200, body: { reason: "not_member" } as Admin });
  assert.equal((await admin("")).status, 401);
  assert.equal((await admin(owner, "acme")).status, 400);
});

test("invitations, role changes and new roles show on the next read (cache eviction)", async () => {
  await admin(owner); // warm
  const email = uniqueEmail("invitee");
  const invite = await h.post("/organization/invite-member", { organizationId: orgId, email, role: "member" }, owner);
  assert.equal(invite.status, 200, await invite.clone().text());
  const invited = (await admin(owner)).body.invitations!;
  const invitation = invited.find((i) => i.email === email);
  assert.ok(invitation, "new invitation listed");
  assert.equal((await h.post("/organization/cancel-invitation", { invitationId: invitation.id }, owner)).status, 200);
  assert.equal((await admin(owner)).body.invitations!.some((i) => i.email === email), false);

  const target = (await admin(owner)).body.members.find((m) => m.email === readerEmail)!;
  assert.equal((await h.post("/organization/update-member-role", { organizationId: orgId, memberId: target.id, role: "member" }, owner)).status, 200);
  assert.equal((await admin(owner)).body.members.find((m) => m.id === target.id)?.role, "member");
  // The demoted member's own view changes too.
  assert.equal((await admin(reader)).body.catalog.roles.find((r) => r.name === "project-reader")?.members, 0);

  assert.equal((await h.post("/organization/create-role", { organizationId: orgId, role: "auditor", permission: { customer: ["read"] } }, owner)).status, 200);
  assert.ok((await admin(owner)).body.catalog.roles.some((r) => r.name === "auditor"));
});
