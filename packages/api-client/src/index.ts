// Typed same-origin client shared by every app's SPA. The browser talks only to its own app's
// Spring backend; auth calls go through that app's gateway allowlist (MULTI-APP.md).

/** Status policy (SPRING-SECURITY.md). 401 means: show sign-in. */
export class ApiError extends Error {
  readonly status: number;
  readonly reason: string;
  constructor(status: number, reason: string) {
    super(`${status} ${reason}`);
    this.status = status;
    this.reason = reason;
  }
}

/** The raw CSRF token from Spring's XSRF-TOKEN cookie (host-only, readable by this app's SPA). */
function csrfCookie(): string | undefined {
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith("XSRF-TOKEN="))
    ?.slice("XSRF-TOKEN=".length);
}

/**
 * The header Spring's SPA CSRF support expects: the cookie value, echoed. GET /api/csrf makes
 * Spring issue the cookie when there is none yet.
 */
async function csrfHeader(): Promise<Record<string, string>> {
  let token = csrfCookie();
  if (!token) {
    const res = await fetch("/api/csrf", { credentials: "same-origin" });
    if (!res.ok) throw new ApiError(res.status, "csrf_unavailable");
    token = csrfCookie();
  }
  if (!token) throw new ApiError(403, "csrf_unavailable");
  return { "X-XSRF-TOKEN": decodeURIComponent(token) };
}

async function reasonOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { reason?: string; code?: string; message?: string };
    return body.reason ?? body.code ?? body.message ?? "error";
  } catch {
    return "error";
  }
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", headers: { accept: "application/json" } });
  if (!res.ok) throw new ApiError(res.status, await reasonOf(res));
  return (await res.json()) as T;
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const send = async () =>
    fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", accept: "application/json", ...(await csrfHeader()) },
      body: JSON.stringify(body),
    });
  const res = await send();
  if (!res.ok) throw new ApiError(res.status, await reasonOf(res));
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export type PlatformRole = "user" | "superadmin" | "superviewer";

export interface Session {
  user: { id: string; email: string; name: string; emailVerified: boolean; platformRole?: PlatformRole | null };
  session: { expiresAt: string };
}

export const platformRoleOf = (session: Session): PlatformRole => session.user.platformRole ?? "user";
export const isSuperuser = (session: Session) => platformRoleOf(session) !== "user";

export interface Organization {
  id: string;
  name: string;
  slug: string;
}

export interface InvitationDetails {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  organizationName: string;
  organizationSlug: string;
  accountExists: boolean;
}

export interface MemberRow {
  id: string;
  userId: string;
  role: string;
  email: string | null;
  name: string | null;
}

export interface InvitationRow {
  id: string;
  email: string;
  role: string | null;
  expiresAt: string;
}

const q = encodeURIComponent;

export const auth = {
  /** null when signed out. */
  getSession: () => apiGet<Session | null>("/api/auth/get-session"),
  signIn: (email: string, password: string) => apiPost<unknown>("/api/auth/sign-in/email", { email, password }),
  signOut: () => apiPost<unknown>("/api/auth/sign-out", {}),
  /** Organizations the user is a member of. */
  listOrganizations: () => apiGet<Organization[]>("/api/auth/organization/list"),
  /** Every organization; superusers only. */
  platformOrganizations: () => apiGet<Organization[]>("/api/auth/platform/organizations"),
};

/** What the organization picker offers: every organization for superusers, memberships otherwise. */
export function accessibleOrganizations(session: Session): Promise<Organization[]> {
  return isSuperuser(session) ? auth.platformOrganizations() : auth.listOrganizations();
}

/** Invitation page (account app). */
export const invitations = {
  details: (id: string) => apiGet<InvitationDetails>(`/api/auth/invitation/details?id=${q(id)}`),
  /** Creates the account for the invited address and signs it in. */
  signUp: (invitationId: string, name: string, password: string) =>
    apiPost<unknown>("/api/auth/invitation/sign-up", { invitationId, name, password }),
  accept: (invitationId: string) => apiPost<unknown>("/api/auth/organization/accept-invitation", { invitationId }),
  reject: (invitationId: string) => apiPost<unknown>("/api/auth/organization/reject-invitation", { invitationId }),
  /** The signed-in user's open invitations (pending and not expired). */
  async mine(): Promise<UserInvitation[]> {
    const all = await apiGet<(UserInvitation & { status: string })[]>("/api/auth/organization/list-user-invitations");
    return all.filter((i) => i.status === "pending" && new Date(i.expiresAt) > new Date());
  },
};

export interface UserInvitation {
  id: string;
  organizationName: string;
  role: string | null;
  expiresAt: string;
}

export type Permission = Record<string, string[]>;

export interface RoleCatalog {
  /** Every resource and its actions that a custom role can grant. */
  resources: Permission;
  roles: { name: string; builtIn: boolean; permission: Permission; members: number }[];
  /** Create, edit and delete custom roles (owners, superadmins). */
  canManageRoles: boolean;
  /** Roles the caller may assign or invite with. */
  assignable: string[];
  maxRoles: number;
}

/** Custom roles of one organization: Better Auth's endpoints for members, /platform for superadmins. */
export const roles = (session: Session) => {
  const platform = isSuperuser(session);
  return {
    catalog: (organizationId: string) => apiGet<RoleCatalog>(`/api/auth/roles/catalog?organizationId=${q(organizationId)}`),
    create: (organizationId: string, role: string, permission: Permission) =>
      platform
        ? apiPost("/api/auth/platform/organization/create-role", { organizationId, role, permission })
        : apiPost("/api/auth/organization/create-role", { organizationId, role, permission }),
    update: (organizationId: string, role: string, permission: Permission) =>
      platform
        ? apiPost("/api/auth/platform/organization/update-role", { organizationId, role, permission })
        : apiPost("/api/auth/organization/update-role", { organizationId, roleName: role, data: { permission } }),
    remove: (organizationId: string, role: string) =>
      platform
        ? apiPost("/api/auth/platform/organization/delete-role", { organizationId, role })
        : apiPost("/api/auth/organization/delete-role", { organizationId, roleName: role }),
  };
};

/** Member administration of one organization, the same shape for members and superadmins. */
export interface OrganizationAdmin {
  /** invitations is null when the user may see the members but not manage them (a plain member). */
  list(organizationId: string): Promise<{ members: MemberRow[]; invitations: InvitationRow[] | null }>;
  invite(organizationId: string, email: string, role: string): Promise<unknown>;
  updateRole(organizationId: string, memberId: string, role: string): Promise<unknown>;
  remove(organizationId: string, memberId: string): Promise<unknown>;
  cancelInvitation(invitationId: string): Promise<unknown>;
}

/**
 * Members use Better Auth's organization endpoints, which check their own permissions. Pending
 * invitations are fetched only for owners and admins; any other role sees the members read-only
 * (a 403 for a custom role is treated the same way).
 */
const memberAdmin = (session: Session): OrganizationAdmin => ({
  async list(organizationId) {
    const members = await apiGet<{
      members: { id: string; userId: string; role: string; user: { email: string; name: string } }[];
    }>(`/api/auth/organization/list-members?organizationId=${q(organizationId)}`);
    const own = members.members.find((m) => m.userId === session.user.id)?.role ?? "";
    const manages = own.split(",").some((r) => r === "owner" || r === "admin");
    const invitations = manages
      ? await apiGet<(InvitationRow & { status: string })[]>(
          `/api/auth/organization/list-invitations?organizationId=${q(organizationId)}`,
        ).catch((e: unknown) => {
          if (e instanceof ApiError && e.status === 403) return null;
          throw e;
        })
      : null;
    return {
      members: members.members.map((m) => ({ id: m.id, userId: m.userId, role: m.role, email: m.user.email, name: m.user.name })),
      invitations: invitations && invitations.filter((i) => i.status === "pending" && new Date(i.expiresAt) > new Date()),
    };
  },
  invite: (organizationId, email, role) => apiPost("/api/auth/organization/invite-member", { organizationId, email, role }),
  updateRole: (organizationId, memberId, role) =>
    apiPost("/api/auth/organization/update-member-role", { organizationId, memberId, role }),
  remove: (organizationId, memberId) =>
    apiPost("/api/auth/organization/remove-member", { organizationId, memberIdOrEmail: memberId }),
  cancelInvitation: (invitationId) => apiPost("/api/auth/organization/cancel-invitation", { invitationId }),
});

/** Superadmins are not members; they use the platform endpoints (superviewers may only list). */
const platformAdmin: OrganizationAdmin = {
  list: (organizationId) =>
    apiGet<{ members: MemberRow[]; invitations: InvitationRow[] }>(`/api/auth/platform/organization/members?organizationId=${q(organizationId)}`),
  invite: (organizationId, email, role) => apiPost("/api/auth/platform/organization/invite", { organizationId, email, role }),
  updateRole: (organizationId, memberId, role) =>
    apiPost("/api/auth/platform/organization/update-member-role", { organizationId, memberId, role }),
  remove: (organizationId, memberId) => apiPost("/api/auth/platform/organization/remove-member", { organizationId, memberId }),
  cancelInvitation: (invitationId) => apiPost("/api/auth/platform/organization/cancel-invitation", { invitationId }),
};

export const organizationAdmin = (session: Session): OrganizationAdmin => (isSuperuser(session) ? platformAdmin : memberAdmin(session));

/** Superadmins only: creates an organization and invites its first owner. */
export const createOrganization = (name: string, slug: string, ownerEmail: string) =>
  apiPost<{ organization: Organization; invitationId: string }>("/api/auth/platform/organization/create", { name, slug, ownerEmail });

/** The central account app's origin, derived from this app's host (<app>.<domain> -> account.<domain>). */
export function accountOrigin(): string {
  const { protocol, host } = window.location;
  return `${protocol}//${host.replace(/^[^.]+\./, "account.")}`;
}
