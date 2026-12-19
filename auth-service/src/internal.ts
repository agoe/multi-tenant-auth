import type { IncomingMessage } from "node:http";
import { statements } from "./auth.ts";
import { AuthorizationContext, platformRoleOf, type PlatformRole } from "./context.ts";
import { CODE, SLUG } from "./org-rules.ts";
import { roleCatalog } from "./roles.ts";

/**
 * Internal authorization endpoints, called only by the Spring apps with the service token
 * (AUTH-SERVICE.md). They read the session from the forwarded cookie and evaluate permissions for
 * the organization named in the request, never the session's active organization, and they never
 * change the session. Everything comes from the authorization context (context.ts), which reads
 * through the cache.
 */

type Permissions = Record<string, string[]>;
export type Reply = { status: number; body: unknown };
export type InternalHandler = (ctx: AuthorizationContext, req: IncomingMessage, body: unknown) => Promise<Reply>;

const vocabulary: Record<string, readonly string[]> = statements;
const ORG_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Rejects unknown resources or actions instead of treating them as "not allowed". */
export function parsePermissions(value: unknown): Permissions | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0) return null;
  const result: Permissions = {};
  for (const [resource, actions] of entries) {
    const allowed = vocabulary[resource];
    if (!allowed || !Array.isArray(actions) || actions.length === 0) return null;
    for (const action of actions) {
      if (typeof action !== "string" || !allowed.includes(action)) return null;
    }
    result[resource] = actions as string[];
  }
  return result;
}

function parseOrganizationId(value: unknown): string | null {
  return typeof value === "string" && ORG_ID.test(value) ? value : null;
}

/**
 * The organization a request names: by ID, or by code (the Spring apps' API paths use the code).
 * "bad" for a malformed or ambiguous request; null for a well-formed code that names nothing.
 */
async function organizationOf(ctx: AuthorizationContext, input: { organizationId?: unknown; organizationCode?: unknown }) {
  const byId = input.organizationId != null;
  const byCode = input.organizationCode != null;
  if (byId === byCode) return "bad" as const;
  if (byId) return parseOrganizationId(input.organizationId) ?? ("bad" as const);
  const code = input.organizationCode;
  if (typeof code !== "string" || !CODE.test(code)) return "bad" as const;
  return ctx.organizationIdByCode(code);
}

function cookieOf(req: IncomingMessage): string | undefined {
  const value = req.headers.cookie;
  return Array.isArray(value) ? value.join("; ") : value;
}

function auditPlatformAccess(userId: string, role: PlatformRole, organizationId: string, permissions: Permissions, allowed: boolean) {
  console.log(JSON.stringify({ audit: "platform-authorize", userId, platformRole: role, organizationId, permissions, allowed }));
}

export const authorize: InternalHandler = async (ctx, req, body) => {
  const input = (body ?? {}) as { organizationId?: unknown; organizationCode?: unknown; permissions?: unknown };
  const permissions = parsePermissions(input.permissions);
  const organizationId = await organizationOf(ctx, input);
  if (organizationId === "bad" || !permissions) return { status: 400, body: { reason: "bad_request" } };

  const session = await ctx.session(cookieOf(req));
  if (!session) return { status: 401, body: { reason: "no_session" } };
  // An unknown code looks like an organization the user is not a member of.
  if (!organizationId) return { status: 200, body: { allowed: false, reason: "not_member" } };

  const userId = session.user.id;
  const sessionExpiresAt = session.session.expiresAt;
  const role = platformRoleOf(session.user);
  if (role !== "user") {
    // Superusers are not members; the organization must exist, and the platform role decides.
    const org = await ctx.organization(organizationId);
    if (!org) return { status: 200, body: { allowed: false, reason: "not_member", userId } };
    const allowed = AuthorizationContext.platformGrants(role, permissions);
    auditPlatformAccess(userId, role, organizationId, permissions, allowed);
    return allowed
      ? { status: 200, body: { allowed: true, userId, organizationId, organizationCode: org.code, platformRole: role, sessionExpiresAt } }
      : { status: 200, body: { allowed: false, reason: "missing_permission", userId } };
  }
  const memberRole = await ctx.memberRole(userId, organizationId);
  if (memberRole === null) return { status: 200, body: { allowed: false, reason: "not_member", userId } };
  if (!AuthorizationContext.allows(await ctx.roles(organizationId), memberRole, permissions)) {
    return { status: 200, body: { allowed: false, reason: "missing_permission", userId } };
  }
  // The organization's code is the tenant key of the business tables (MULTI-TENANCY.md).
  const org = await ctx.organization(organizationId);
  if (!org) return { status: 200, body: { allowed: false, reason: "not_member", userId } };
  return { status: 200, body: { allowed: true, userId, organizationId, organizationCode: org.code, sessionExpiresAt } };
};

/** Effective permissions for the UI. A hint only; every request is still authorized on its own. */
export const permissions: InternalHandler = async (ctx, req, body) => {
  const organizationId = await organizationOf(ctx, (body ?? {}) as { organizationId?: unknown; organizationCode?: unknown });
  if (organizationId === "bad") return { status: 400, body: { reason: "bad_request" } };
  const session = await ctx.session(cookieOf(req));
  if (!session) return { status: 401, body: { reason: "no_session" } };
  const scoped = organizationId ? await organizationScope(ctx, session.user, organizationId) : null;
  if (!scoped) return { status: 200, body: { allowed: false, reason: "not_member", userId: session.user.id } };
  return { status: 200, body: { userId: session.user.id, organizationId, ...scoped } };
};

/** Role and permissions in one organization; null when the user may not open it. */
async function organizationScope(
  ctx: AuthorizationContext,
  user: { id: string; platformRole?: unknown },
  organizationId: string,
): Promise<{ platformRole?: PlatformRole; role?: string; permissions: Permissions } | null> {
  const platformRole = platformRoleOf(user);
  if (platformRole !== "user") {
    if (!(await ctx.organization(organizationId))) return null;
    return { platformRole, permissions: AuthorizationContext.platformEffective(platformRole) };
  }
  const role = await ctx.memberRole(user.id, organizationId);
  if (role === null) return null;
  return { role, permissions: AuthorizationContext.effective(await ctx.roles(organizationId), role) };
}

/**
 * Everything a SPA needs at start, in one call (Spring's GET /api/me): the user, the session's
 * expiry and whether the browser should refresh it, the organizations the user can open
 * (all of them for superusers), and, for the requested organization, role and permissions.
 */
export const context: InternalHandler = async (ctx, req, body) => {
  // The organization by ID, or by slug (the SPA has the slug from its URL).
  const input = (body ?? {}) as { organizationId?: unknown; organizationSlug?: unknown; invitations?: unknown };
  const byId = input.organizationId != null;
  const bySlug = input.organizationSlug != null;
  const organizationId = byId ? parseOrganizationId(input.organizationId) : null;
  const slug = bySlug && typeof input.organizationSlug === "string" && SLUG.test(input.organizationSlug) ? input.organizationSlug : null;
  if (input.invitations !== undefined && typeof input.invitations !== "boolean") return { status: 400, body: { reason: "bad_request" } };
  if ((byId && !organizationId) || (bySlug && !slug) || (byId && bySlug)) return { status: 400, body: { reason: "bad_request" } };

  const session = await ctx.session(cookieOf(req));
  if (!session) return { status: 401, body: { reason: "no_session" } };
  const platformRole = platformRoleOf(session.user);
  const organizations =
    platformRole === "user"
      ? (await ctx.memberships(session.user.id)).map((m) => ({ id: m.organizationId, slug: m.slug, code: m.code, name: m.name, role: m.role }))
      : (await ctx.allOrganizations()).map((o) => ({ id: o.id, slug: o.slug, code: o.code, name: o.name }));
  let organization: unknown = undefined;
  if (organizationId || slug) {
    // A slug resolves only among the organizations this user can open: unknown and foreign look alike.
    const target = organizationId ?? organizations.find((o) => o.slug === slug)?.id;
    const scoped = target ? await organizationScope(ctx, session.user, target) : null;
    const known = organizations.find((o) => o.id === target);
    organization = scoped
      ? { id: target, slug: known?.slug, code: known?.code, name: known?.name, ...scoped }
      : { ...(organizationId ? { id: organizationId } : { slug }), reason: "not_member" };
  }
  return {
    status: 200,
    body: {
      user: { id: session.user.id, email: session.user.email, name: session.user.name, platformRole },
      session: { expiresAt: session.session.expiresAt, refreshDue: await ctx.refreshDue(session) },
      organizations,
      ...(organization ? { organization } : {}),
      // Open invitations to the user's email, for the account app's home page (on request).
      ...(input.invitations === true
        ? {
            invitations: (await ctx.invitations(session.user.email)).map((i) => ({
              id: i.id,
              role: i.role,
              organizationName: i.organizationName,
              expiresAt: new Date(i.expiresAt).toISOString(),
            })),
          }
        : {}),
    },
  };
};

/**
 * The account app's members and roles pages in one read (Spring's GET /api/account/organizations/{org}):
 * the organization, its members with email and name, its pending invitations (only for those who
 * may invite: superusers and members with invitation:create; null otherwise), the role catalog,
 * and what the caller may do. Served from the cache; changes still go through Better Auth's
 * endpoints and the /platform endpoints, which check their own permissions.
 */
export const organizationAdmin: InternalHandler = async (ctx, req, body) => {
  const input = (body ?? {}) as { organizationCode?: unknown };
  const code = input.organizationCode;
  if (typeof code !== "string" || !CODE.test(code)) return { status: 400, body: { reason: "bad_request" } };
  const session = await ctx.session(cookieOf(req));
  if (!session) return { status: 401, body: { reason: "no_session" } };
  const organizationId = await ctx.organizationIdByCode(code);
  const org = organizationId ? await ctx.organization(organizationId) : null;
  if (!organizationId || !org) return { status: 200, body: { reason: "not_member" } };

  const platformRole = platformRoleOf(session.user);
  const memberRole = platformRole === "user" ? await ctx.memberRole(session.user.id, organizationId) : null;
  if (platformRole === "user" && memberRole === null) return { status: 200, body: { reason: "not_member" } };

  const [members, custom, roles] = await Promise.all([
    ctx.organizationMembers(organizationId),
    ctx.customRoles(organizationId),
    ctx.roles(organizationId),
  ]);
  const can = (request: Permissions) =>
    platformRole === "user" ? AuthorizationContext.allows(roles, memberRole!, request) : AuthorizationContext.platformGrants(platformRole, request);
  const seesInvitations = platformRole !== "user" || can({ invitation: ["create"] });
  const invitations = seesInvitations ? await ctx.organizationInvitations(organizationId) : null;
  const catalog = roleCatalog(
    custom,
    members.map((m) => m.role),
    { platformRole, memberRole },
  );
  return {
    status: 200,
    body: {
      organization: { id: org.id, slug: org.slug, code: org.code, name: org.name },
      userId: session.user.id,
      platformRole,
      role: memberRole,
      members: members.map((m) => ({ id: m.id, userId: m.userId, role: m.role, email: m.email, name: m.name })),
      invitations: invitations?.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: new Date(i.expiresAt).toISOString() })) ?? null,
      canInvite: platformRole === "superadmin" || (platformRole === "user" && can({ invitation: ["create"] })),
      canCancelInvitations: platformRole === "superadmin" || (platformRole === "user" && can({ invitation: ["cancel"] })),
      canUpdateMembers: platformRole === "superadmin" || (platformRole === "user" && can({ member: ["update"] })),
      canRemoveMembers: platformRole === "superadmin" || (platformRole === "user" && can({ member: ["delete"] })),
      catalog,
    },
  };
};
