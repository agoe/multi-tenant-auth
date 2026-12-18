import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { addMember } from "../src/users.ts";
import { randomIp, startHarness, uniqueEmail } from "./helpers.ts";

/**
 * Custom roles and the role-management policy (roles.ts): owners manage roles, admins assign only
 * roles within their own permissions, no renames, no deleting roles in use, superadmin endpoints.
 */

let h: Awaited<ReturnType<typeof startHarness>>;
let orgId: string;
let owner: string; // cookies
let admin: string;
let member: string;
let memberEmail: string;
let superadmin: string;
let superviewer: string;
let outsider: string;

type Json = Record<string, any>;
async function json(res: Response) {
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
}
const get = (path: string, cookie: string) =>
  fetch(`${h.url}/api/auth${path}`, { headers: { "x-real-ip": randomIp(), cookie } }).then(json);
const post = (path: string, body: unknown, cookie: string) => h.post(path, body, cookie).then(json);
const catalog = (cookie: string) => get(`/roles/catalog?organizationId=${orgId}`, cookie);
const memberId = async (email: string) => {
  const list = await get(`/organization/list-members?organizationId=${orgId}`, owner);
  return (list.body.members as Json[]).find((m) => m.user.email === email)!.id as string;
};

before(async () => {
  h = await startHarness();
  const ownerEmail = uniqueEmail("owner");
  owner = await h.verifiedUser(ownerEmail);
  orgId = await h.organizationOwnedBy(ownerEmail, "roles");
  for (const [role, set] of [
    ["admin", (c: string) => (admin = c)],
    ["member", (c: string) => (member = c)],
  ] as const) {
    const email = uniqueEmail(role);
    if (role === "member") memberEmail = email;
    set(await h.verifiedUser(email));
    await addMember(h.app.auth, orgId, await h.userId(email), role);
  }
  superadmin = await h.verifiedUser(uniqueEmail("superadmin"), undefined, "superadmin");
  superviewer = await h.verifiedUser(uniqueEmail("superviewer"), undefined, "superviewer");
  outsider = await h.verifiedUser(uniqueEmail("outsider"));
});

after(async () => {
  await h.close();
});

test("owners create custom roles; admins and members cannot", async () => {
  const created = await post(
    "/organization/create-role",
    { organizationId: orgId, role: "customer-editor", permission: { customer: ["read", "update"] } },
    owner,
  );
  assert.equal(created.status, 200, JSON.stringify(created.body));
  for (const cookie of [admin, member]) {
    const res = await post("/organization/create-role", { organizationId: orgId, role: "x-role", permission: { customer: ["read"] } }, cookie);
    assert.equal(res.status, 403, JSON.stringify(res.body));
  }
  const roles = (await catalog(owner)).body.roles as Json[];
  assert.deepEqual(
    roles.find((r) => r.name === "customer-editor"),
    { name: "customer-editor", builtIn: false, permission: { customer: ["read", "update"] }, members: 0 },
  );
});

test("role definitions: unknown actions, the team resource, bad names and renames are refused", async () => {
  const cases: [string, Json][] = [
    ["/organization/create-role", { organizationId: orgId, role: "bad-action", permission: { customer: ["fly"] } }],
    ["/organization/create-role", { organizationId: orgId, role: "teams", permission: { team: ["create"] } }],
    ["/organization/create-role", { organizationId: orgId, role: "Bad Name", permission: { customer: ["read"] } }],
    ["/organization/update-role", { organizationId: orgId, roleName: "customer-editor", data: { roleName: "renamed" } }],
    ["/organization/update-role", { organizationId: orgId, roleName: "customer-editor", data: { permission: { customer: ["fly"] } } }],
  ];
  for (const [path, body] of cases) {
    const res = await post(path, body, owner);
    assert.equal(res.status, 400, `${path} ${JSON.stringify(body)}: ${JSON.stringify(res.body)}`);
  }
});

test("admins may assign only roles within their own permissions; never owner", async () => {
  await post("/organization/create-role", { organizationId: orgId, role: "role-manager", permission: { ac: ["create", "read", "update", "delete"] } }, owner);
  const target = await memberId(memberEmail);
  const escalate = await post("/organization/update-member-role", { organizationId: orgId, memberId: target, role: "role-manager" }, admin);
  assert.equal(escalate.status, 403);
  assert.equal(escalate.body.code, "ROLE_EXCEEDS_YOUR_PERMISSIONS");
  const invite = await post("/organization/invite-member", { organizationId: orgId, email: uniqueEmail("x"), role: "role-manager" }, admin);
  assert.equal(invite.status, 403);
  const asOwner = await post("/organization/update-member-role", { organizationId: orgId, memberId: target, role: "owner" }, admin);
  assert.equal(asOwner.status, 403);

  const fine = await post("/organization/update-member-role", { organizationId: orgId, memberId: target, role: "customer-editor" }, admin);
  assert.equal(fine.status, 200, JSON.stringify(fine.body));
  // Owners may assign anything.
  const byOwner = await post("/organization/update-member-role", { organizationId: orgId, memberId: target, role: "member" }, owner);
  assert.equal(byOwner.status, 200);
});

test("the catalog tells each caller what they may do", async () => {
  const forOwner = (await catalog(owner)).body;
  assert.equal(forOwner.canManageRoles, true);
  assert.ok(forOwner.assignable.includes("owner") && forOwner.assignable.includes("role-manager"));
  assert.deepEqual(Object.keys(forOwner.resources).sort(), ["ac", "customer", "invitation", "member", "organization", "project"]);

  const forAdmin = (await catalog(admin)).body;
  assert.equal(forAdmin.canManageRoles, false);
  assert.ok(forAdmin.assignable.includes("customer-editor") && forAdmin.assignable.includes("member"));
  assert.ok(!forAdmin.assignable.includes("owner") && !forAdmin.assignable.includes("role-manager"));

  const forMember = (await catalog(member)).body;
  assert.deepEqual([forMember.canManageRoles, forMember.assignable], [false, []]);

  assert.equal((await catalog(superadmin)).body.canManageRoles, true);
  const forViewer = (await catalog(superviewer)).body;
  assert.deepEqual([forViewer.canManageRoles, forViewer.assignable], [false, []]);

  assert.equal((await catalog(outsider)).status, 403);
});

test("a role change takes effect on the next request", async () => {
  const target = await memberId(memberEmail);
  await post("/organization/update-member-role", { organizationId: orgId, memberId: target, role: "customer-editor" }, owner);
  const allowed = await json(await h.internal("/authorize", { organizationId: orgId, permissions: { customer: ["update"] } }, member));
  assert.equal(allowed.body.allowed, true);
  await post("/organization/update-member-role", { organizationId: orgId, memberId: target, role: "member" }, owner);
  const denied = await json(await h.internal("/authorize", { organizationId: orgId, permissions: { customer: ["update"] } }, member));
  assert.deepEqual([denied.body.allowed, denied.body.reason], [false, "missing_permission"]);
});

test("a role in use by members or pending invitations cannot be deleted; built-in roles never", async () => {
  const target = await memberId(memberEmail);
  await post("/organization/update-member-role", { organizationId: orgId, memberId: target, role: "customer-editor" }, owner);
  const inUse = await post("/organization/delete-role", { organizationId: orgId, roleName: "customer-editor" }, owner);
  assert.equal(inUse.status, 400);
  await post("/organization/update-member-role", { organizationId: orgId, memberId: target, role: "member" }, owner);

  const invited = await post("/organization/invite-member", { organizationId: orgId, email: uniqueEmail("inv"), role: "customer-editor" }, owner);
  assert.equal(invited.status, 200, JSON.stringify(invited.body));
  const byInvitation = await post("/organization/delete-role", { organizationId: orgId, roleName: "customer-editor" }, owner);
  assert.equal(byInvitation.status, 400);
  assert.equal(byInvitation.body.code, "ROLE_IS_USED_BY_INVITATIONS");
  await post("/organization/cancel-invitation", { invitationId: invited.body.id }, owner);
  assert.equal((await post("/organization/delete-role", { organizationId: orgId, roleName: "customer-editor" }, owner)).status, 200);

  assert.equal((await post("/organization/delete-role", { organizationId: orgId, roleName: "admin" }, owner)).status, 400);
});

test("superadmins manage roles through /platform; nobody else may", async () => {
  const create = { organizationId: orgId, role: "project-reader", permission: { project: ["read"] } };
  for (const cookie of [superviewer, owner, member]) {
    assert.equal((await post("/platform/organization/create-role", create, cookie)).status, 403);
  }
  assert.equal((await post("/platform/organization/create-role", create, superadmin)).status, 200);
  assert.equal((await post("/platform/organization/create-role", create, superadmin)).body.code, "ROLE_NAME_IS_ALREADY_TAKEN");
  assert.equal(
    (await post("/platform/organization/create-role", { ...create, role: "admin" }, superadmin)).body.code,
    "ROLE_NAME_IS_ALREADY_TAKEN",
  );
  const updated = await post(
    "/platform/organization/update-role",
    { organizationId: orgId, role: "project-reader", permission: { project: ["read", "update"] } },
    superadmin,
  );
  assert.deepEqual(updated.body, { role: "project-reader", permission: { project: ["read", "update"] } });
  assert.equal((await post("/platform/organization/update-role", { organizationId: orgId, role: "owner", permission: {} }, superadmin)).status, 400);

  const target = await memberId(memberEmail);
  await post("/platform/organization/update-member-role", { organizationId: orgId, memberId: target, role: "project-reader" }, superadmin);
  assert.equal((await post("/platform/organization/delete-role", { organizationId: orgId, role: "project-reader" }, superadmin)).status, 400);
  await post("/platform/organization/update-member-role", { organizationId: orgId, memberId: target, role: "member" }, superadmin);
  assert.equal((await post("/platform/organization/delete-role", { organizationId: orgId, role: "project-reader" }, superadmin)).status, 200);
});
