import type { IncomingMessage } from "node:http";
import { fromNodeHeaders } from "better-auth/node";
import { isAPIError } from "better-auth/api";
import { statements, type Auth } from "./auth.ts";

/**
 * Internal authorization endpoints, called only by the Spring apps with the service token
 * (AUTH-SERVICE.md). They read the session from the forwarded cookie and evaluate permissions for
 * the organization named in the request, never the session's active organization, and they never
 * change the session.
 */

type Permissions = Record<string, string[]>;
export type Reply = { status: number; body: unknown };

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

/** Only the session cookie travels on; nothing else from the inbound request reaches Better Auth. */
function sessionHeaders(req: IncomingMessage): Headers {
  const headers = new Headers();
  const cookie = fromNodeHeaders(req.headers).get("cookie");
  if (cookie) headers.set("cookie", cookie);
  return headers;
}

type PlatformRole = "user" | "superadmin" | "superviewer";
const platformRoleOf = (user: { platformRole?: unknown }): PlatformRole =>
  user.platformRole === "superadmin" || user.platformRole === "superviewer" ? user.platformRole : "user";

async function organizationExists(auth: Auth, organizationId: string): Promise<boolean> {
  const { adapter } = await auth.$context;
  return (await adapter.findOne({ model: "organization", where: [{ field: "id", value: organizationId }] })) !== null;
}

/** superadmin: every permission; superviewer: read actions only. Never membership-based. */
function platformGrants(role: PlatformRole, permissions: Permissions): boolean {
  if (role === "superadmin") return true;
  if (role === "superviewer") return Object.values(permissions).every((actions) => actions.every((a) => a === "read"));
  return false;
}

function auditPlatformAccess(userId: string, role: PlatformRole, organizationId: string, permissions: Permissions, allowed: boolean) {
  console.log(JSON.stringify({ audit: "platform-authorize", userId, platformRole: role, organizationId, permissions, allowed }));
}

/** true / false, or "not_member" when Better Auth reports the user is not in the organization. */
async function check(auth: Auth, headers: Headers, organizationId: string, permissions: Permissions) {
  try {
    const result = await auth.api.hasPermission({ headers, body: { organizationId, permissions } });
    return result.success === true;
  } catch (error) {
    // has-permission raises UNAUTHORIZED for non-members (verified in 1.7.30 source). The session
    // was validated just before, so this is "not a member", never "not logged in".
    if (isAPIError(error) && error.status === "UNAUTHORIZED") return "not_member" as const;
    throw error;
  }
}

export async function authorize(auth: Auth, req: IncomingMessage, body: unknown): Promise<Reply> {
  const input = (body ?? {}) as { organizationId?: unknown; permissions?: unknown };
  const organizationId = parseOrganizationId(input.organizationId);
  const permissions = parsePermissions(input.permissions);
  if (!organizationId || !permissions) return { status: 400, body: { reason: "bad_request" } };

  const headers = sessionHeaders(req);
  const session = await auth.api.getSession({ headers });
  if (!session) return { status: 401, body: { reason: "no_session" } };

  const userId = session.user.id;
  const role = platformRoleOf(session.user as { platformRole?: unknown });
  if (role !== "user") {
    // Superusers are not members; the organization must exist, and the platform role decides.
    if (!(await organizationExists(auth, organizationId))) {
      return { status: 200, body: { allowed: false, reason: "not_member", userId } };
    }
    const allowed = platformGrants(role, permissions);
    auditPlatformAccess(userId, role, organizationId, permissions, allowed);
    return allowed
      ? { status: 200, body: { allowed: true, userId, organizationId, platformRole: role, sessionExpiresAt: session.session.expiresAt } }
      : { status: 200, body: { allowed: false, reason: "missing_permission", userId } };
  }
  const result = await check(auth, headers, organizationId, permissions);
  if (result === "not_member") return { status: 200, body: { allowed: false, reason: "not_member", userId } };
  if (!result) return { status: 200, body: { allowed: false, reason: "missing_permission", userId } };
  return {
    status: 200,
    body: { allowed: true, userId, organizationId, sessionExpiresAt: session.session.expiresAt },
  };
}

/** Effective permissions for the UI. A hint only; every request is still authorized on its own. */
export async function permissions(auth: Auth, req: IncomingMessage, body: unknown): Promise<Reply> {
  const organizationId = parseOrganizationId((body as { organizationId?: unknown } | null)?.organizationId);
  if (!organizationId) return { status: 400, body: { reason: "bad_request" } };

  const headers = sessionHeaders(req);
  const session = await auth.api.getSession({ headers });
  if (!session) return { status: 401, body: { reason: "no_session" } };

  const role = platformRoleOf(session.user as { platformRole?: unknown });
  if (role !== "user") {
    if (!(await organizationExists(auth, organizationId))) {
      return { status: 200, body: { allowed: false, reason: "not_member", userId: session.user.id } };
    }
    const granted: Permissions = {};
    for (const [resource, actions] of Object.entries(vocabulary)) {
      const mine = actions.filter((action) => platformGrants(role, { [resource]: [action] }));
      if (mine.length) granted[resource] = [...mine];
    }
    return { status: 200, body: { userId: session.user.id, organizationId, platformRole: role, permissions: granted } };
  }

  const granted: Permissions = {};
  for (const [resource, actions] of Object.entries(vocabulary)) {
    for (const action of actions) {
      const result = await check(auth, headers, organizationId, { [resource]: [action] });
      if (result === "not_member") return { status: 200, body: { allowed: false, reason: "not_member", userId: session.user.id } };
      if (result) (granted[resource] ??= []).push(action);
    }
  }
  return { status: 200, body: { userId: session.user.id, organizationId, permissions: granted } };
}
