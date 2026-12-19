// Typed same-origin client shared by every app's SPA. The browser talks only to its own app's
// Spring backend; auth calls go through that app's gateway allowlist (MULTI-APP.md).

/** Status policy (SPRING-SECURITY.md). 401 means: show sign-in. */
export class ApiError extends Error {
  readonly status: number;
  readonly reason: string;
  /** The parsed error body, e.g. { errors } for 422 or { currentVersion } for 409. */
  readonly body: Record<string, unknown>;
  constructor(status: number, reason: string, body: Record<string, unknown> = {}) {
    super(`${status} ${reason}`);
    this.status = status;
    this.reason = reason;
    this.body = body;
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

async function errorOf(res: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch {
    // not JSON
  }
  const reason = [body.reason, body.code, body.message].find((v): v is string => typeof v === "string") ?? "error";
  return new ApiError(res.status, reason, body);
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", headers: { accept: "application/json" } });
  if (!res.ok) throw await errorOf(res);
  return (await res.json()) as T;
}

async function apiWrite<T>(method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: {
      accept: "application/json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(await csrfHeader()),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw await errorOf(res);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export const apiPost = <T>(path: string, body: unknown) => apiWrite<T>("POST", path, body);
export const apiPut = <T>(path: string, body: unknown) => apiWrite<T>("PUT", path, body);
export const apiDelete = <T = null>(path: string) => apiWrite<T>("DELETE", path);

/** 422 field errors, e.g. { name: "required" }. */
export const fieldErrorsOf = (e: unknown): Record<string, string> =>
  e instanceof ApiError && e.status === 422 && e.body.errors && typeof e.body.errors === "object"
    ? (e.body.errors as Record<string, string>)
    : {};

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
  /** Unique, immutable 4-character code, e.g. ACME. */
  code: string;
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
/** `code`: a letter then 3 letters or digits, or empty for a suggestion from the name. */
export const createOrganization = (name: string, slug: string, code: string, ownerEmail: string) =>
  apiPost<{ organization: Organization; invitationId: string }>("/api/auth/platform/organization/create", {
    name,
    slug,
    ...(code ? { code } : {}),
    ownerEmail,
  });

/** The central account app's origin, derived from this app's host (<app>.<domain> -> account.<domain>). */
export function accountOrigin(): string {
  const { protocol, host } = window.location;
  return `${protocol}//${host.replace(/^[^.]+\./, "account.")}`;
}

/** Effective permissions in an organization: a UI hint, every request is authorized on its own. */
export const can = (permissions: Permission | undefined, resource: string, action: string) =>
  permissions?.[resource]?.includes(action) ?? false;

export interface Contact {
  name: string;
  email: string | null;
  phone: string | null;
}

/** A list row. One customer read on its own also carries its contacts. */
export interface Customer {
  id: string;
  name: string;
  email: string | null;
  /** A value of the demo catalogue's industries, or null. */
  industry: string | null;
  contacts?: Contact[];
  /** A string so JavaScript never rounds it; send it back unchanged. */
  version: string;
  createdAt: string;
}

export interface CustomerInput {
  name: string;
  email: string | null;
  industry: string | null;
  /** Omitted: keep the contacts as they are. */
  contacts?: Contact[];
  version?: string;
}

export type CustomerSort = "name" | "createdAt" | "industry";
export interface ListQuery<S extends string> {
  q?: string;
  page?: number;
  size?: number;
  sort?: S;
  dir?: "asc" | "desc";
}

/** `org`: the organization's code (e.g. ACME), as in every business API path. */
export const customers = (org: string) => {
  const base = `/api/organizations/${encodeURIComponent(org)}/customers`;
  return {
    list: ({ q = "", page = 0, size = 50, sort, dir }: ListQuery<CustomerSort> = {}) => {
      const query = new URLSearchParams({ q, page: String(page), size: String(size) });
      if (sort) query.set("sort", sort);
      if (dir) query.set("dir", dir);
      return apiGet<{ items: Customer[]; total: number }>(`${base}?${query}`);
    },
    get: (id: string) => apiGet<Customer>(`${base}/${encodeURIComponent(id)}`),
    create: (input: CustomerInput) => apiPost<Customer>(base, input),
    update: (id: string, input: CustomerInput) => apiPut<Customer>(`${base}/${encodeURIComponent(id)}`, input),
    remove: (id: string, version: string) => apiDelete(`${base}/${encodeURIComponent(id)}?version=${encodeURIComponent(version)}`),
  };
};

export type ProjectStatus = "active" | "archived";

export interface Project {
  id: string;
  customerId: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  /** Money as a decimal string with a point ("12500.00"), or null. */
  budget: string | null;
  /** Only when one project is read on its own. */
  labels?: string[];
  /** A string so JavaScript never rounds it; send it back unchanged. */
  version: string;
  createdAt: string;
}

export interface ProjectInput {
  name: string;
  description: string | null;
  status: ProjectStatus;
  budget: string | null;
  /** Omitted: keep the labels as they are. */
  labels?: string[];
  /** Create only: a project stays with its customer. */
  customerId?: string;
  version?: string;
}

/** `org`: the organization's code, as in every business API path. */
export const projects = (org: string) => {
  const base = `/api/organizations/${encodeURIComponent(org)}/projects`;
  return {
    list: (filter: { customerId?: string; q?: string } = {}, page = 0, size = 50) => {
      const query = new URLSearchParams({ q: filter.q ?? "", page: String(page), size: String(size) });
      if (filter.customerId) query.set("customerId", filter.customerId);
      return apiGet<{ items: Project[]; total: number }>(`${base}?${query}`);
    },
    get: (id: string) => apiGet<Project>(`${base}/${encodeURIComponent(id)}`),
    create: (input: ProjectInput) => apiPost<Project>(base, input),
    update: (id: string, input: ProjectInput) => apiPut<Project>(`${base}/${encodeURIComponent(id)}`, input),
    remove: (id: string, version: string) => apiDelete(`${base}/${encodeURIComponent(id)}?version=${encodeURIComponent(version)}`),
  };
};

/** GET /api/me: one call at start (and per navigation) instead of get-session, the organization list and the permissions hint. */
export interface Me {
  /** null when signed out. */
  user: { id: string; email: string; name: string; platformRole: PlatformRole } | null;
  session: { expiresAt: string; refreshDue: boolean };
  organizations: (Organization & { role?: string })[];
  organization?:
    | (Organization & { role?: string; platformRole?: PlatformRole; permissions: Permission })
    | { id?: string; slug?: string; reason: "not_member" };
  /** Only when asked for: open invitations to the user's email. */
  invitations?: UserInvitation[];
}

export interface Start {
  session: Session;
  organizations: Organization[];
  /** The organization of `slug`, when the user may open it. */
  organization: Organization | null;
  /** UI hint for that organization; every request is still authorized on the server. */
  permissions: Permission;
  /** Open invitations to the user's email, when asked for (else empty). */
  invitations: UserInvitation[];
}

/** Signed out: null. */
export async function start(slug?: string, options: { invitations?: boolean } = {}): Promise<Start | null> {
  const query = new URLSearchParams();
  if (slug) query.set("org", slug);
  if (options.invitations) query.set("invitations", "true");
  const me = await apiGet<Me>(query.size ? `/api/me?${query}` : "/api/me");
  if (!me.user) return null;
  // Better Auth extends a session only on the browser's own get-session; ask for it when due.
  if (me.session.refreshDue) void auth.getSession().catch(() => undefined);
  const scoped = me.organization && "permissions" in me.organization ? me.organization : null;
  return {
    session: {
      user: { ...me.user, emailVerified: true },
      session: { expiresAt: me.session.expiresAt },
    },
    organizations: me.organizations.map(({ id, name, slug: s, code }) => ({ id, name, slug: s, code })),
    organization: scoped ? { id: scoped.id, name: scoped.name, slug: scoped.slug, code: scoped.code } : null,
    permissions: scoped?.permissions ?? {},
    invitations: me.invitations ?? [],
  };
}

