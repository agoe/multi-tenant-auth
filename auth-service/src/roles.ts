import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, createAuthMiddleware, getSessionFromCtx, sessionMiddleware } from "better-auth/api";
import {
  BUILT_IN_ORG_ROLES,
  builtInPermission,
  MAX_ROLES_PER_ORGANIZATION,
  type Permission,
  ROLE_RESOURCES,
  statements,
} from "./access.ts";

/**
 * Role-management policy around Better Auth's dynamic access control (verified against
 * better-auth 1.7.30, plugins/organization/routes/crud-access-control.mjs and crud-members.mjs).
 *
 * Better Auth already: requires `ac` permissions for create/update/delete-role; refuses to create
 * or update a role with permissions the caller lacks; refuses to delete pre-defined roles or roles
 * assigned to members; caps roles per organization; lets only owners assign or invite the owner
 * role. What it leaves open, and this plugin closes:
 *
 * - Assigning or inviting with a custom role that has more permissions than the caller (an admin
 *   could otherwise hand out `ac:create` or `organization:delete`). Non-owners may only assign
 *   roles whose permissions are a subset of their own.
 * - Renaming a role: members keep the old name and would silently lose, or later regain,
 *   permissions. Renaming is refused; create a new role and reassign instead.
 * - Deleting a role that pending invitations still name. Refused like a role assigned to members.
 * - Unknown actions in a role (Better Auth checks resources only) and the disabled `team` resource.
 *
 * It also adds /roles/catalog (the vocabulary and the organization's roles, with what the caller
 * may do) and superadmin role endpoints under /platform, since superadmins are not members.
 */

type Where = { field: string; value: string | string[]; operator?: "eq" | "in" };
interface Adapter {
  findOne<T>(q: { model: string; where: Where[] }): Promise<T | null>;
  findMany<T>(q: { model: string; where?: Where[] }): Promise<T[]>;
  create<T>(q: { model: string; data: Record<string, unknown> }): Promise<T>;
  update<T>(q: { model: string; where: Where[]; update: Record<string, unknown> }): Promise<T | null>;
  delete(q: { model: string; where: Where[] }): Promise<void>;
}
interface RoleRow {
  id: string;
  organizationId: string;
  role: string;
  permission: string;
}
interface MemberRow {
  id: string;
  userId: string;
  role: string;
}
interface InvitationRow {
  id: string;
  role: string | null;
  status: string;
  expiresAt: Date;
}
type SessionUser = { id: string; platformRole?: string | null };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const ROLE_NAME = /^[a-z][a-z0-9-]{0,39}$/;

const bad = (code: string, message = code) => APIError.from("BAD_REQUEST", { code, message });
const forbidden = (code: string, message = code) => APIError.from("FORBIDDEN", { code, message });
export const roleList = (value: string | string[] | null | undefined) =>
  (Array.isArray(value) ? value : (value ?? "").split(","))
    .map((r) => r.trim())
    .filter(Boolean);

/** Validates a permission map against the vocabulary: known resources and actions, no duplicates. */
export function validPermission(value: unknown): Permission {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad("INVALID_PERMISSION");
  const result: Permission = {};
  for (const [resource, actions] of Object.entries(value as Record<string, unknown>)) {
    const allowed = (statements as Record<string, readonly string[]>)[resource];
    if (!allowed || !(ROLE_RESOURCES as string[]).includes(resource)) throw bad("INVALID_RESOURCE", `Unknown resource ${resource}`);
    if (!Array.isArray(actions) || actions.some((a) => typeof a !== "string" || !allowed.includes(a))) {
      throw bad("INVALID_ACTION", `Unknown action for ${resource}`);
    }
    if (actions.length) result[resource] = [...new Set(actions as string[])];
  }
  return result;
}

async function customRoles(adapter: Adapter, organizationId: string): Promise<RoleRow[]> {
  return adapter.findMany<RoleRow>({ model: "organizationRole", where: [{ field: "organizationId", value: organizationId }] });
}

/** Union of the permissions of a role list in one organization (unknown names add nothing). */
async function permissionOf(adapter: Adapter, organizationId: string, names: string[], cache?: RoleRow[]): Promise<Permission> {
  const custom = cache ?? (await customRoles(adapter, organizationId));
  const union: Record<string, Set<string>> = {};
  for (const name of names) {
    const fixed = builtInPermission(name);
    const row = fixed ? null : custom.find((r) => r.role === name);
    const perm: Permission = fixed ?? (row ? (JSON.parse(row.permission) as Permission) : {});
    for (const [resource, actions] of Object.entries(perm)) for (const a of actions) (union[resource] ??= new Set()).add(a);
  }
  return Object.fromEntries(Object.entries(union).map(([k, v]) => [k, [...v]]));
}

const offered = (p: Permission): Permission =>
  Object.fromEntries(Object.entries(p).filter(([r, actions]) => (ROLE_RESOURCES as string[]).includes(r) && actions.length));

/** "resource:action" entries of `wanted` that `held` lacks. */
export function missing(wanted: Permission, held: Permission): string[] {
  return Object.entries(wanted).flatMap(([r, actions]) => actions.filter((a) => !held[r]?.includes(a)).map((a) => `${r}:${a}`));
}

async function membership(adapter: Adapter, organizationId: string, userId: string): Promise<MemberRow | null> {
  return adapter.findOne<MemberRow>({
    model: "member",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "userId", value: userId },
    ],
  });
}

async function pendingInvitationsWithRole(adapter: Adapter, organizationId: string, role: string): Promise<InvitationRow[]> {
  const pending = await adapter.findMany<InvitationRow>({
    model: "invitation",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "status", value: "pending" },
    ],
  });
  return pending.filter((i) => new Date(i.expiresAt) >= new Date() && roleList(i.role).includes(role));
}

async function assertNotInUse(adapter: Adapter, organizationId: string, role: string) {
  const members = await adapter.findMany<MemberRow>({ model: "member", where: [{ field: "organizationId", value: organizationId }] });
  if (members.some((m) => roleList(m.role).includes(role))) throw bad("ROLE_IS_ASSIGNED_TO_MEMBERS", "The role is assigned to members");
  if ((await pendingInvitationsWithRole(adapter, organizationId, role)).length) {
    throw bad("ROLE_IS_USED_BY_INVITATIONS", "Pending invitations use this role; cancel them first");
  }
}

const organizationIdOf = (body: Record<string, unknown> | undefined, active: unknown): string | null => {
  const id = body?.organizationId ?? active;
  return typeof id === "string" && ID.test(id) ? id : null;
};

const isOwner = (m: MemberRow) => roleList(m.role).includes("owner");

/** Union of the permissions of a role list, from the organization's custom role rows. */
function heldPermission(custom: Pick<RoleRow, "role" | "permission">[], names: string[]): Permission {
  const union: Record<string, Set<string>> = {};
  for (const name of names) {
    const fixed = builtInPermission(name);
    const row = fixed ? null : custom.find((r) => r.role === name);
    const perm: Permission = fixed ?? (row ? (JSON.parse(row.permission) as Permission) : {});
    for (const [resource, actions] of Object.entries(perm)) for (const a of actions) (union[resource] ??= new Set()).add(a);
  }
  return Object.fromEntries(Object.entries(union).map(([k, v]) => [k, [...v]]));
}

export interface RoleCatalog {
  resources: Permission;
  roles: { name: string; builtIn: boolean; permission: Permission; members: number }[];
  canManageRoles: boolean;
  assignable: string[];
  maxRoles: number;
}

/**
 * The roles of one organization and what the caller may do with them: the vocabulary, every role
 * with its permissions and member count, whether the caller manages roles, and the roles the
 * caller may assign or invite with (owners: all; other managers: roles within their own
 * permissions, never owner; superadmins: all; superviewers and plain members: none). Shared by
 * /roles/catalog and the cached /internal/organization-admin.
 */
export function roleCatalog(
  custom: Pick<RoleRow, "role" | "permission">[],
  memberRoles: string[],
  caller: { platformRole: string; memberRole: string | null },
): RoleCatalog {
  const count = (role: string) => memberRoles.filter((m) => roleList(m).includes(role)).length;
  const all = [
    // Teams are disabled, so the built-in roles' team actions are not shown.
    ...BUILT_IN_ORG_ROLES.map((name) => ({ name, builtIn: true, permission: offered(builtInPermission(name)!) })),
    ...custom
      .map((r) => ({ name: r.role, builtIn: false, permission: JSON.parse(r.permission) as Permission }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  ].map((r) => ({ ...r, members: count(r.name) }));

  let canManageRoles = caller.platformRole === "superadmin";
  let assignable: string[] = caller.platformRole === "superadmin" ? all.map((r) => r.name) : [];
  if (caller.memberRole !== null && caller.platformRole !== "superadmin" && caller.platformRole !== "superviewer") {
    const names = roleList(caller.memberRole);
    const held = heldPermission(custom, names);
    canManageRoles = ["create", "update", "delete"].every((a) => held.ac?.includes(a));
    if (names.includes("owner")) assignable = all.map((r) => r.name);
    else if (held.member?.includes("update") || held.invitation?.includes("create")) {
      assignable = all.filter((r) => r.name !== "owner" && missing(r.permission, held).length === 0).map((r) => r.name);
    }
  }
  const resources = Object.fromEntries(ROLE_RESOURCES.map((r) => [r, [...(statements as Record<string, readonly string[]>)[r]!]]));
  return { resources, roles: all, canManageRoles, assignable, maxRoles: MAX_ROLES_PER_ORGANIZATION };
}

export function rolePolicy() {
  return {
    id: "role-policy",
    hooks: {
      before: [
        {
          matcher: (ctx: { path?: string }) =>
            ctx.path === "/organization/update-member-role" || ctx.path === "/organization/invite-member",
          handler: createAuthMiddleware(async (ctx) => {
            const session = await getSessionFromCtx(ctx);
            if (!session) return; // Better Auth answers 401 itself
            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const organizationId = organizationIdOf(body, (session.session as { activeOrganizationId?: unknown }).activeOrganizationId);
            if (!organizationId) return; // Better Auth refuses
            const adapter = ctx.context.adapter as unknown as Adapter;
            const caller = await membership(adapter, organizationId, session.user.id);
            if (!caller || isOwner(caller)) return; // non-members are refused by Better Auth
            const custom = await customRoles(adapter, organizationId);
            const target = await permissionOf(adapter, organizationId, roleList(body.role as string | string[]), custom);
            const held = await permissionOf(adapter, organizationId, roleList(caller.role), custom);
            const lacking = missing(target, held);
            if (lacking.length) {
              throw forbidden("ROLE_EXCEEDS_YOUR_PERMISSIONS", `You cannot assign a role with permissions you lack: ${lacking.join(", ")}`);
            }
          }),
        },
        {
          matcher: (ctx: { path?: string }) => ctx.path === "/organization/create-role" || ctx.path === "/organization/update-role",
          handler: createAuthMiddleware(async (ctx) => {
            const body = (ctx.body ?? {}) as { role?: unknown; permission?: unknown; data?: { roleName?: unknown; permission?: unknown } };
            if (ctx.path === "/organization/create-role") {
              if (typeof body.role !== "string" || !ROLE_NAME.test(body.role)) throw bad("INVALID_ROLE_NAME", "Role names: lowercase letters, digits and dashes");
              validPermission(body.permission);
            } else {
              if (body.data?.roleName !== undefined) throw bad("ROLE_RENAME_NOT_SUPPORTED", "Roles cannot be renamed; create a new role instead");
              if (body.data?.permission !== undefined) validPermission(body.data.permission);
            }
          }),
        },
        {
          matcher: (ctx: { path?: string }) => ctx.path === "/organization/delete-role",
          handler: createAuthMiddleware(async (ctx) => {
            const session = await getSessionFromCtx(ctx);
            if (!session) return;
            const body = (ctx.body ?? {}) as { roleName?: unknown; roleId?: unknown; organizationId?: unknown };
            const organizationId = organizationIdOf(body, (session.session as { activeOrganizationId?: unknown }).activeOrganizationId);
            if (!organizationId) return;
            const adapter = ctx.context.adapter as unknown as Adapter;
            const custom = await customRoles(adapter, organizationId);
            const row = custom.find((r) => r.role === body.roleName || r.id === body.roleId);
            if (row && (await pendingInvitationsWithRole(adapter, organizationId, row.role)).length) {
              throw bad("ROLE_IS_USED_BY_INVITATIONS", "Pending invitations use this role; cancel them first");
            }
          }),
        },
      ],
    },
    endpoints: {
      roleCatalog: createAuthEndpoint("/roles/catalog", { method: "GET", use: [sessionMiddleware] }, async (ctx) => {
        const adapter = ctx.context.adapter as unknown as Adapter;
        const user = ctx.context.session.user as SessionUser;
        const organizationId = organizationIdOf(ctx.query as Record<string, unknown> | undefined, null);
        if (!organizationId) throw bad("ORGANIZATION_NOT_FOUND");
        const org = await adapter.findOne<{ id: string }>({ model: "organization", where: [{ field: "id", value: organizationId }] });
        const platformRole = user.platformRole ?? "user";
        const superuser = platformRole === "superadmin" || platformRole === "superviewer";
        const caller = org && !superuser ? await membership(adapter, organizationId, user.id) : null;
        if (!org || (!superuser && !caller)) throw forbidden("NOT_A_MEMBER", "Not a member of this organization");

        const custom = await customRoles(adapter, organizationId);
        const members = await adapter.findMany<MemberRow>({ model: "member", where: [{ field: "organizationId", value: organizationId }] });
        return ctx.json(roleCatalog(custom, members.map((m) => m.role), { platformRole, memberRole: caller?.role ?? null }));
      }),

      platformCreateRole: createAuthEndpoint("/platform/organization/create-role", { method: "POST", use: [sessionMiddleware] }, async (ctx) => {
        const { adapter, organizationId } = await superadminTarget(ctx);
        const body = (ctx.body ?? {}) as { role?: unknown; permission?: unknown };
        const name = typeof body.role === "string" ? body.role.trim().toLowerCase() : "";
        if (!ROLE_NAME.test(name)) throw bad("INVALID_ROLE_NAME", "Role names: lowercase letters, digits and dashes");
        const permission = validPermission(body.permission);
        const custom = await customRoles(adapter, organizationId);
        if ((BUILT_IN_ORG_ROLES as readonly string[]).includes(name) || custom.some((r) => r.role === name)) {
          throw bad("ROLE_NAME_IS_ALREADY_TAKEN", "A role with this name exists");
        }
        if (custom.length >= MAX_ROLES_PER_ORGANIZATION) throw bad("TOO_MANY_ROLES", "Too many roles");
        audit(ctx, "role.create", organizationId);
        await adapter.create({
          model: "organizationRole",
          data: { organizationId, role: name, permission: JSON.stringify(permission), createdAt: new Date() },
        });
        return ctx.json({ role: name, permission });
      }),

      platformUpdateRole: createAuthEndpoint("/platform/organization/update-role", { method: "POST", use: [sessionMiddleware] }, async (ctx) => {
        const { adapter, organizationId } = await superadminTarget(ctx);
        const body = (ctx.body ?? {}) as { role?: unknown; permission?: unknown };
        const permission = validPermission(body.permission);
        const row = (await customRoles(adapter, organizationId)).find((r) => r.role === body.role);
        if (!row) throw bad("ROLE_NOT_FOUND", "Custom role not found (built-in roles cannot be changed)");
        audit(ctx, "role.update", organizationId);
        await adapter.update({
          model: "organizationRole",
          where: [{ field: "id", value: row.id }],
          update: { permission: JSON.stringify(permission), updatedAt: new Date() },
        });
        return ctx.json({ role: row.role, permission });
      }),

      platformDeleteRole: createAuthEndpoint("/platform/organization/delete-role", { method: "POST", use: [sessionMiddleware] }, async (ctx) => {
        const { adapter, organizationId } = await superadminTarget(ctx);
        const role = (ctx.body as { role?: unknown } | undefined)?.role;
        const row = (await customRoles(adapter, organizationId)).find((r) => r.role === role);
        if (!row) throw bad("ROLE_NOT_FOUND", "Custom role not found (built-in roles cannot be deleted)");
        await assertNotInUse(adapter, organizationId, row.role);
        audit(ctx, "role.delete", organizationId);
        await adapter.delete({ model: "organizationRole", where: [{ field: "id", value: row.id }] });
        return ctx.json({ deleted: row.role });
      }),
    },
  } satisfies BetterAuthPlugin;
}

type EndpointCtx = { body?: unknown; context: { adapter: unknown; session: { user: unknown } } };

async function superadminTarget(ctx: EndpointCtx): Promise<{ adapter: Adapter; organizationId: string }> {
  const user = ctx.context.session.user as SessionUser;
  if ((user.platformRole ?? "user") !== "superadmin") throw forbidden("PLATFORM_ROLE_REQUIRED", "Platform role required");
  const adapter = ctx.context.adapter as Adapter;
  const organizationId = organizationIdOf(ctx.body as Record<string, unknown> | undefined, null);
  const org = organizationId
    ? await adapter.findOne<{ id: string }>({ model: "organization", where: [{ field: "id", value: organizationId }] })
    : null;
  if (!org) throw bad("ORGANIZATION_NOT_FOUND", "Organization not found");
  return { adapter, organizationId: org.id };
}

function audit(ctx: EndpointCtx, action: string, organizationId: string) {
  const user = ctx.context.session.user as SessionUser;
  console.log(JSON.stringify({ audit: "platform", action, userId: user.id, platformRole: user.platformRole, organizationId }));
}
