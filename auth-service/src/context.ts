import type { Pool } from "pg";
import { ac, orgRoles, statements } from "./access.ts";
import type { Auth } from "./auth.ts";
import type { AuthCache, CachedSession, InvitationRow, MembershipRow, OrganizationInvitationRow, OrganizationMemberRow, OrganizationRow, RoleRow } from "./cache.ts";

/**
 * The authorization context of a request (AUTH-SERVICE.md, "Authorization cache"): the session,
 * the user's organizations and, for one organization, the effective permissions. Read through
 * the cache with our own indexed queries; permissions are evaluated in process with the same
 * access control and the same rules as Better Auth's organization plugin (1.7.30 source:
 * plugins/organization/has-permission.mjs, permission.mjs, roles.mjs):
 *   - a custom role adds its permissions to a built-in role of the same name;
 *   - a member's role is a comma-separated list; a request is allowed when ONE role covers all of it.
 * test/context.test.ts compares the results with Better Auth's own has-permission endpoint.
 */

export type Permissions = Record<string, string[]>;
export type PlatformRole = "user" | "superadmin" | "superviewer";

export const platformRoleOf = (user: { platformRole?: unknown }): PlatformRole =>
  user.platformRole === "superadmin" || user.platformRole === "superviewer" ? user.platformRole : "user";

type Role = { authorize(request: Permissions): { success: boolean } };

const vocabulary = statements as unknown as Record<string, readonly string[]>;

/** Better Auth's parseRoleList: comma-separated, trimmed, empty entries dropped. */
const parseRoleList = (role: string) =>
  role
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);

export class AuthorizationContext {
  private readonly auth: Auth;
  private readonly pool: Pool;
  private readonly cache: AuthCache;

  constructor(auth: Auth, pool: Pool, cache: AuthCache) {
    this.auth = auth;
    this.pool = pool;
    this.cache = cache;
  }

  /** The session cookie's value is the cache key; Better Auth validates it on a miss. */
  async session(cookieHeader: string | undefined): Promise<CachedSession | null> {
    if (!cookieHeader) return null;
    // Every request starts here: apply all changes committed so far before reading the cache.
    await this.cache.sync();
    const { authCookies } = await this.auth.$context;
    const value = cookieValue(cookieHeader, authCookies.sessionToken.name);
    if (!value) return null;
    const session = await this.cache.through(
      this.cache.sessions,
      value,
      async () => {
        const headers = new Headers({ cookie: `${authCookies.sessionToken.name}=${value}` });
        // disableRefresh: internal calls never change the session; the browser's own get-session does.
        const result = (await this.auth.api.getSession({ headers, query: { disableRefresh: true } })) as CachedSession | null;
        if (!result) return false;
        return {
          session: { id: result.session.id, userId: result.session.userId, expiresAt: new Date(result.session.expiresAt) },
          user: { id: result.user.id, email: result.user.email, name: result.user.name, platformRole: result.user.platformRole },
        };
      },
      (s) => s !== false, // unknown cookies are not cached
    );
    if (!session) return null;
    if (session.session.expiresAt.getTime() <= Date.now()) {
      this.cache.sessions.delete(value);
      return null;
    }
    return session;
  }

  /** True when Better Auth would extend the session on the browser's next get-session call. */
  async refreshDue(session: CachedSession): Promise<boolean> {
    const { sessionConfig } = await this.auth.$context;
    const expiresAt = session.session.expiresAt.getTime();
    return expiresAt - sessionConfig.expiresIn * 1000 + sessionConfig.updateAge * 1000 <= Date.now();
  }

  memberships(userId: string): Promise<MembershipRow[]> {
    return this.cache.through(this.cache.memberships, userId, async () => {
      const { rows } = await this.pool.query<MembershipRow>(
        `SELECT m."organizationId", o.slug, o.code, o.name, m.role
           FROM member m JOIN organization o ON o.id = m."organizationId"
          WHERE m."userId" = $1 ORDER BY o.name, o.id`,
        [userId],
      );
      return rows;
    });
  }

  async organization(organizationId: string): Promise<OrganizationRow | null> {
    const found = await this.cache.through(this.cache.organizations, organizationId, async () => {
      const { rows } = await this.pool.query<OrganizationRow>("SELECT id, slug, code, name FROM organization WHERE id = $1", [organizationId]);
      return rows[0] ?? (false as const);
    });
    return found || null;
  }

  /** The ID of the organization with this code, or null. */
  async organizationIdByCode(code: string): Promise<string | null> {
    const found = await this.cache.through(this.cache.codes, code, async () => {
      const { rows } = await this.pool.query<{ id: string }>("SELECT id FROM organization WHERE code = $1", [code]);
      return rows[0]?.id ?? (false as const);
    });
    return found || null;
  }

  allOrganizations(): Promise<OrganizationRow[]> {
    return this.cache.through(this.cache.allOrganizations, "all", async () => {
      const { rows } = await this.pool.query<OrganizationRow>("SELECT id, slug, code, name FROM organization ORDER BY name, id");
      return rows;
    });
  }

  /** Open invitations to this email that have not expired, soonest expiry first. */
  async invitations(email: string): Promise<InvitationRow[]> {
    const rows = await this.cache.through(this.cache.invitations, email.toLowerCase(), async () => {
      const { rows } = await this.pool.query<InvitationRow>(
        `SELECT i.id, i.role, o.name AS "organizationName", i."expiresAt"
           FROM invitation i JOIN organization o ON o.id = i."organizationId"
          WHERE i.email = $1 AND i.status = 'pending'
          ORDER BY i."expiresAt", i.id`,
        [email.toLowerCase()],
      );
      return rows;
    });
    const now = Date.now();
    return rows.filter((i) => new Date(i.expiresAt).getTime() > now);
  }

  /** The organization's members with email and name, by email. */
  organizationMembers(organizationId: string): Promise<OrganizationMemberRow[]> {
    return this.cache.through(this.cache.organizationMembers, organizationId, async () => {
      const { rows } = await this.pool.query<OrganizationMemberRow>(
        `SELECT m.id, m."userId", m.role, u.email, u.name
           FROM member m JOIN "user" u ON u.id = m."userId"
          WHERE m."organizationId" = $1 ORDER BY u.email, m.id`,
        [organizationId],
      );
      return rows;
    });
  }

  /** The organization's pending invitations that have not expired, by email. */
  async organizationInvitations(organizationId: string): Promise<OrganizationInvitationRow[]> {
    const rows = await this.cache.through(this.cache.organizationInvitations, organizationId, async () => {
      const { rows } = await this.pool.query<OrganizationInvitationRow>(
        `SELECT id, email, role, "expiresAt" FROM invitation
          WHERE "organizationId" = $1 AND status = 'pending' ORDER BY email, id`,
        [organizationId],
      );
      return rows;
    });
    const now = Date.now();
    return rows.filter((i) => new Date(i.expiresAt).getTime() > now);
  }

  /** The custom role rows of an organization (role name and its permission JSON). */
  customRoles(organizationId: string): Promise<RoleRow[]> {
    return this.roleRows(organizationId);
  }

  private roleRows(organizationId: string): Promise<RoleRow[]> {
    return this.cache.through(this.cache.roles, organizationId, async () => {
      const { rows } = await this.pool.query<RoleRow>('SELECT role, permission FROM "organizationRole" WHERE "organizationId" = $1', [
        organizationId,
      ]);
      return rows;
    });
  }

  /** Built-in roles, with the organization's custom roles merged in as Better Auth does. */
  async roles(organizationId: string): Promise<Record<string, Role>> {
    const roles: Record<string, Role> = { ...(orgRoles as unknown as Record<string, Role>) };
    for (const { role, permission } of await this.roleRows(organizationId)) {
      const parsed = JSON.parse(permission) as unknown;
      if (!isPermissions(parsed)) throw new Error("invalid permissions of a custom role");
      const base = (orgRoles as unknown as Record<string, { statements: Permissions }>)[role]?.statements ?? {};
      const merged: Permissions = { ...base };
      for (const [resource, actions] of Object.entries(parsed)) merged[resource] = [...new Set([...(merged[resource] ?? []), ...actions])];
      roles[role] = ac.newRole(merged as never) as unknown as Role;
    }
    return roles;
  }

  /** The member's role in the organization, or null when not a member. */
  async memberRole(userId: string, organizationId: string): Promise<string | null> {
    return (await this.memberships(userId)).find((m) => m.organizationId === organizationId)?.role ?? null;
  }

  /** Better Auth's rule: one of the member's roles must cover the whole request. */
  static allows(roles: Record<string, Role>, memberRole: string, request: Permissions): boolean {
    return parseRoleList(memberRole).some((r) => roles[r]?.authorize(request).success === true);
  }

  /** Every resource and action the role list grants, for the UI hint and /api/me. */
  static effective(roles: Record<string, Role>, memberRole: string): Permissions {
    const granted: Permissions = {};
    for (const [resource, actions] of Object.entries(vocabulary)) {
      const mine = actions.filter((action) => AuthorizationContext.allows(roles, memberRole, { [resource]: [action] }));
      if (mine.length) granted[resource] = [...mine];
    }
    return granted;
  }

  /** superadmin: every permission; superviewer: read actions only. Never membership-based. */
  static platformGrants(role: PlatformRole, request: Permissions): boolean {
    if (role === "superadmin") return true;
    if (role === "superviewer") return Object.values(request).every((actions) => actions.every((a) => a === "read"));
    return false;
  }

  static platformEffective(role: PlatformRole): Permissions {
    const granted: Permissions = {};
    for (const [resource, actions] of Object.entries(vocabulary)) {
      const mine = actions.filter((action) => AuthorizationContext.platformGrants(role, { [resource]: [action] }));
      if (mine.length) granted[resource] = [...mine];
    }
    return granted;
  }
}

function isPermissions(value: unknown): value is Permissions {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((actions) => Array.isArray(actions) && actions.every((a) => typeof a === "string"))
  );
}

/** The raw value of one cookie in a Cookie header (no decoding: it is the cache key as sent). */
function cookieValue(header: string, name: string): string | null {
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim() || null;
  }
  return null;
}
