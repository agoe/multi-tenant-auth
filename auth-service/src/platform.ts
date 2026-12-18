import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import type { Env } from "./env.ts";
import type { Mailer } from "./mailer.ts";

/**
 * Our own endpoints next to Better Auth's (verified against 1.7.30, see AUTH-SERVICE.md):
 *
 * - Invite-only accounts. Better Auth's sign-up is disabled, so a new user creates their account
 *   from a pending invitation: /invitation/details and /invitation/sign-up (no session needed;
 *   the invitation ID from the mailed link is the proof). The account app then accepts the
 *   invitation with Better Auth's own /organization/accept-invitation.
 * - Platform administration for superusers (user.platformRole). Better Auth's organization
 *   endpoints only work for members of the organization, and its create endpoint always makes the
 *   creator owner, so superadmins, who are never members, use /platform/* instead.
 *
 * Every /platform/* call is logged with the acting user and organization (no request contents).
 */

type Row = Record<string, unknown> & { id: string };
type Ctx = { context: { adapter: Adapter; session?: { user: { id: string; platformRole?: string | null } } } };
interface Adapter {
  findOne<T>(q: { model: string; where: Where[] }): Promise<T | null>;
  findMany<T>(q: { model: string; where?: Where[]; limit?: number; sortBy?: { field: string; direction: "asc" | "desc" } }): Promise<T[]>;
  create<T>(q: { model: string; data: Record<string, unknown> }): Promise<T>;
  update<T>(q: { model: string; where: Where[]; update: Record<string, unknown> }): Promise<T | null>;
  delete(q: { model: string; where: Where[] }): Promise<void>;
}
type Where = { field: string; value: string | number | boolean | Date | string[]; operator?: "eq" | "in" | "gt" | "lt" };

interface Invitation extends Row {
  organizationId: string;
  email: string;
  role: string | null;
  status: string;
  expiresAt: Date;
  inviterId: string;
}
interface Organization extends Row {
  name: string;
  slug: string;
  code: string;
  createdAt: Date;
}
interface Member extends Row {
  organizationId: string;
  userId: string;
  role: string;
  createdAt: Date;
}
interface User extends Row {
  email: string;
  name: string;
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** Organization code: exactly 4 letters A-Z, unique and immutable (db/auth-org-code.sql). */
const CODE = /^[A-Z]{4}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const BUILT_IN_ROLES = ["owner", "admin", "member"];
const INVITATION_TTL_MS = 48 * 60 * 60 * 1000; // same as auth.ts INVITATION_EXPIRES_IN_SECONDS

const bad = (code: string, message = code) => APIError.from("BAD_REQUEST", { code, message });
const roles = (value: string | null | undefined) => (value ?? "").split(",").map((r) => r.trim()).filter(Boolean);
const str = (value: unknown, max = 200) => (typeof value === "string" && value.length > 0 && value.length <= max ? value : null);

function audit(ctx: Ctx, action: string, organizationId?: string) {
  const user = ctx.context.session?.user;
  console.log(JSON.stringify({ audit: "platform", action, userId: user?.id, platformRole: user?.platformRole, organizationId }));
}

/** Throws unless the session user has one of the platform roles. */
function requirePlatformRole(ctx: Ctx, allowed: readonly string[]) {
  const role = ctx.context.session?.user.platformRole ?? "user";
  if (!allowed.includes(role)) throw APIError.from("FORBIDDEN", { code: "PLATFORM_ROLE_REQUIRED", message: "Platform role required" });
}

async function pendingInvitation(adapter: Adapter, id: unknown): Promise<Invitation> {
  const invitationId = typeof id === "string" && ID.test(id) ? id : null;
  const invitation = invitationId
    ? await adapter.findOne<Invitation>({ model: "invitation", where: [{ field: "id", value: invitationId }] })
    : null;
  if (!invitation || invitation.status !== "pending" || new Date(invitation.expiresAt) < new Date()) {
    throw bad("INVITATION_NOT_FOUND", "Invitation not found or expired");
  }
  return invitation;
}

async function organizationById(adapter: Adapter, id: unknown): Promise<Organization> {
  const organizationId = typeof id === "string" && ID.test(id) ? id : null;
  const org = organizationId
    ? await adapter.findOne<Organization>({ model: "organization", where: [{ field: "id", value: organizationId }] })
    : null;
  if (!org) throw bad("ORGANIZATION_NOT_FOUND", "Organization not found");
  return org;
}

/** A role is valid if it is built in or a dynamic role of that organization. */
async function assertRoleExists(adapter: Adapter, organizationId: string, role: unknown): Promise<string> {
  const name = str(role, 64);
  if (!name) throw bad("INVALID_ROLE");
  if (BUILT_IN_ROLES.includes(name)) return name;
  const dynamic = await adapter.findOne<Row>({
    model: "organizationRole",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "role", value: name },
    ],
  });
  if (!dynamic) throw bad("INVALID_ROLE", "Role does not exist in this organization");
  return name;
}

async function members(adapter: Adapter, organizationId: string): Promise<Member[]> {
  return adapter.findMany<Member>({ model: "member", where: [{ field: "organizationId", value: organizationId }] });
}

/** Last-owner rule: an organization always keeps at least one owner. */
async function assertKeepsAnOwner(adapter: Adapter, organizationId: string, changing: Member, newRoles: string[]) {
  if (!roles(changing.role).includes("owner") || newRoles.includes("owner")) return;
  const owners = (await members(adapter, organizationId)).filter((m) => roles(m.role).includes("owner"));
  if (owners.length <= 1) throw bad("LAST_OWNER", "An organization needs at least one owner");
}

async function memberOf(adapter: Adapter, organizationId: string, memberId: unknown): Promise<Member> {
  const id = typeof memberId === "string" && ID.test(memberId) ? memberId : null;
  const member = id ? await adapter.findOne<Member>({ model: "member", where: [{ field: "id", value: id }] }) : null;
  if (!member || member.organizationId !== organizationId) throw bad("MEMBER_NOT_FOUND", "Member not found");
  return member;
}

/** Creates a pending invitation, cancelling earlier pending ones for the same address, and mails it. */
async function invite(
  adapter: Adapter,
  options: { env: Env; mailer: Mailer },
  org: Organization,
  email: string,
  role: string,
  inviterId: string,
): Promise<Invitation> {
  const existingUser = await adapter.findOne<User>({ model: "user", where: [{ field: "email", value: email }] });
  if (existingUser) {
    const already = await adapter.findOne<Member>({
      model: "member",
      where: [
        { field: "organizationId", value: org.id },
        { field: "userId", value: existingUser.id },
      ],
    });
    if (already) throw bad("ALREADY_A_MEMBER", "This user is already a member");
  }
  const earlier = await adapter.findMany<Invitation>({
    model: "invitation",
    where: [
      { field: "organizationId", value: org.id },
      { field: "email", value: email },
      { field: "status", value: "pending" },
    ],
  });
  for (const inv of earlier) {
    await adapter.update({ model: "invitation", where: [{ field: "id", value: inv.id }], update: { status: "canceled" } });
  }
  const invitation = await adapter.create<Invitation>({
    model: "invitation",
    data: {
      organizationId: org.id,
      email,
      role,
      status: "pending",
      expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
      createdAt: new Date(),
      inviterId,
    },
  });
  await options.mailer(invitationMail(options.env, { id: invitation.id, email, organizationName: org.name, role }));
  return invitation;
}

/** The invitation link opens the account app (baseURL), like every other mail link. */
export function invitationMail(env: Env, inv: { id: string; email: string; organizationName: string; role: string }) {
  const url = `${env.publicBaseUrl}/invite/${encodeURIComponent(inv.id)}`;
  return {
    to: inv.email,
    subject: `Invitation to ${inv.organizationName}`,
    text: `You are invited to join ${inv.organizationName} as ${inv.role}. Accept within 48 hours: ${url}`,
  };
}

const publicOrg = (o: Organization) => ({ id: o.id, name: o.name, slug: o.slug, code: o.code, createdAt: o.createdAt });

export function platform(options: { env: Env; mailer: Mailer }) {
  const SUPERUSERS = ["superadmin", "superviewer"] as const;
  const SUPERADMIN = ["superadmin"] as const;

  return {
    id: "platform",
    endpoints: {
      invitationDetails: createAuthEndpoint("/invitation/details", { method: "GET" }, async (ctx) => {
        const adapter = ctx.context.adapter as unknown as Adapter;
        const invitation = await pendingInvitation(adapter, (ctx.query as { id?: unknown } | undefined)?.id);
        const org = await organizationById(adapter, invitation.organizationId);
        const user = await adapter.findOne<User>({ model: "user", where: [{ field: "email", value: invitation.email.toLowerCase() }] });
        return ctx.json({
          id: invitation.id,
          email: invitation.email,
          role: invitation.role,
          expiresAt: invitation.expiresAt,
          organizationName: org.name,
          organizationSlug: org.slug,
          accountExists: user !== null,
        });
      }),

      invitationSignUp: createAuthEndpoint("/invitation/sign-up", { method: "POST" }, async (ctx) => {
        const adapter = ctx.context.adapter as unknown as Adapter;
        const body = (ctx.body ?? {}) as { invitationId?: unknown; name?: unknown; password?: unknown };
        const invitation = await pendingInvitation(adapter, body.invitationId);
        const name = str(body.name, 100)?.trim();
        if (!name) throw bad("INVALID_NAME");
        const password = typeof body.password === "string" ? body.password : "";
        const { minPasswordLength, maxPasswordLength } = ctx.context.password.config;
        if (password.length < minPasswordLength) throw bad("PASSWORD_TOO_SHORT", "Password too short");
        if (password.length > maxPasswordLength) throw bad("PASSWORD_TOO_LONG", "Password too long");

        const email = invitation.email.toLowerCase();
        if (await ctx.context.internalAdapter.findUserByEmail(email)) {
          throw APIError.from("CONFLICT", { code: "ACCOUNT_EXISTS", message: "An account exists; sign in to accept" });
        }
        // The invitation link was mailed to this address, which proves it: the account starts verified.
        const user = await ctx.context.internalAdapter.createUser({ email, name, emailVerified: true }, { method: "email-password" });
        await ctx.context.internalAdapter.linkAccount({
          userId: user.id,
          providerId: "credential",
          accountId: user.id,
          password: await ctx.context.password.hash(password),
        });
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ user: { id: user.id, email: user.email, name: user.name } });
      }),

      platformOrganizations: createAuthEndpoint(
        "/platform/organizations",
        { method: "GET", use: [sessionMiddleware] },
        async (ctx) => {
          requirePlatformRole(ctx as unknown as Ctx, SUPERUSERS);
          const adapter = ctx.context.adapter as unknown as Adapter;
          const orgs = await adapter.findMany<Organization>({ model: "organization", sortBy: { field: "name", direction: "asc" } });
          return ctx.json(orgs.map(publicOrg));
        },
      ),

      platformCreateOrganization: createAuthEndpoint(
        "/platform/organization/create",
        { method: "POST", use: [sessionMiddleware] },
        async (ctx) => {
          const c = ctx as unknown as Ctx;
          requirePlatformRole(c, SUPERADMIN);
          const adapter = ctx.context.adapter as unknown as Adapter;
          const body = (ctx.body ?? {}) as { name?: unknown; slug?: unknown; code?: unknown; ownerEmail?: unknown };
          const name = str(body.name, 100)?.trim();
          const slug = str(body.slug, 63);
          const ownerEmail = str(body.ownerEmail, 254)?.toLowerCase();
          if (!name) throw bad("INVALID_NAME");
          if (!slug || !SLUG.test(slug)) throw bad("INVALID_SLUG", "Slug: lowercase letters, digits and dashes");
          if (!ownerEmail || !EMAIL.test(ownerEmail)) throw bad("INVALID_EMAIL");
          // Optional: without one, the database suggests a code from the name (db/auth-org-code.sql).
          const code = body.code == null || body.code === "" ? undefined : str(body.code, 4)?.toUpperCase();
          if (body.code != null && body.code !== "" && (!code || !CODE.test(code))) throw bad("INVALID_CODE", "Code: exactly 4 letters A-Z");
          if (code && (await adapter.findOne({ model: "organization", where: [{ field: "code", value: code }] }))) {
            throw bad("CODE_TAKEN", "Code already in use");
          }
          if (await adapter.findOne({ model: "organization", where: [{ field: "slug", value: slug }] })) {
            throw bad("SLUG_TAKEN", "Slug already in use");
          }
          const org = await adapter.create<Organization>({ model: "organization", data: { name, slug, ...(code ? { code } : {}), createdAt: new Date() } });
          audit(c, "organization.create", org.id);
          const invitation = await invite(adapter, options, org, ownerEmail, "owner", ctx.context.session.user.id);
          return ctx.json({ organization: publicOrg(org), invitationId: invitation.id });
        },
      ),

      platformMembers: createAuthEndpoint(
        "/platform/organization/members",
        { method: "GET", use: [sessionMiddleware] },
        async (ctx) => {
          const c = ctx as unknown as Ctx;
          requirePlatformRole(c, SUPERUSERS);
          const adapter = ctx.context.adapter as unknown as Adapter;
          const org = await organizationById(adapter, (ctx.query as { organizationId?: unknown } | undefined)?.organizationId);
          audit(c, "members.list", org.id);
          const list = await members(adapter, org.id);
          const users = list.length
            ? await adapter.findMany<User>({ model: "user", where: [{ field: "id", value: list.map((m) => m.userId), operator: "in" }] })
            : [];
          const byId = new Map(users.map((u) => [u.id, u]));
          const invitations = await adapter.findMany<Invitation>({
            model: "invitation",
            where: [
              { field: "organizationId", value: org.id },
              { field: "status", value: "pending" },
            ],
          });
          return ctx.json({
            organization: publicOrg(org),
            members: list.map((m) => ({
              id: m.id,
              userId: m.userId,
              role: m.role,
              createdAt: m.createdAt,
              email: byId.get(m.userId)?.email ?? null,
              name: byId.get(m.userId)?.name ?? null,
            })),
            invitations: invitations
              .filter((i) => new Date(i.expiresAt) >= new Date())
              .map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt })),
          });
        },
      ),

      platformInvite: createAuthEndpoint(
        "/platform/organization/invite",
        { method: "POST", use: [sessionMiddleware] },
        async (ctx) => {
          const c = ctx as unknown as Ctx;
          requirePlatformRole(c, SUPERADMIN);
          const adapter = ctx.context.adapter as unknown as Adapter;
          const body = (ctx.body ?? {}) as { organizationId?: unknown; email?: unknown; role?: unknown };
          const org = await organizationById(adapter, body.organizationId);
          const email = str(body.email, 254)?.toLowerCase();
          if (!email || !EMAIL.test(email)) throw bad("INVALID_EMAIL");
          const role = await assertRoleExists(adapter, org.id, body.role);
          audit(c, "member.invite", org.id);
          const invitation = await invite(adapter, options, org, email, role, ctx.context.session.user.id);
          return ctx.json({ id: invitation.id, email, role, expiresAt: invitation.expiresAt });
        },
      ),

      platformUpdateMemberRole: createAuthEndpoint(
        "/platform/organization/update-member-role",
        { method: "POST", use: [sessionMiddleware] },
        async (ctx) => {
          const c = ctx as unknown as Ctx;
          requirePlatformRole(c, SUPERADMIN);
          const adapter = ctx.context.adapter as unknown as Adapter;
          const body = (ctx.body ?? {}) as { organizationId?: unknown; memberId?: unknown; role?: unknown };
          const org = await organizationById(adapter, body.organizationId);
          const member = await memberOf(adapter, org.id, body.memberId);
          const role = await assertRoleExists(adapter, org.id, body.role);
          await assertKeepsAnOwner(adapter, org.id, member, [role]);
          audit(c, "member.update-role", org.id);
          await adapter.update({ model: "member", where: [{ field: "id", value: member.id }], update: { role } });
          return ctx.json({ id: member.id, role });
        },
      ),

      platformRemoveMember: createAuthEndpoint(
        "/platform/organization/remove-member",
        { method: "POST", use: [sessionMiddleware] },
        async (ctx) => {
          const c = ctx as unknown as Ctx;
          requirePlatformRole(c, SUPERADMIN);
          const adapter = ctx.context.adapter as unknown as Adapter;
          const body = (ctx.body ?? {}) as { organizationId?: unknown; memberId?: unknown };
          const org = await organizationById(adapter, body.organizationId);
          const member = await memberOf(adapter, org.id, body.memberId);
          await assertKeepsAnOwner(adapter, org.id, member, []);
          audit(c, "member.remove", org.id);
          await adapter.delete({ model: "member", where: [{ field: "id", value: member.id }] });
          return ctx.json({ removed: member.id });
        },
      ),

      platformCancelInvitation: createAuthEndpoint(
        "/platform/organization/cancel-invitation",
        { method: "POST", use: [sessionMiddleware] },
        async (ctx) => {
          const c = ctx as unknown as Ctx;
          requirePlatformRole(c, SUPERADMIN);
          const adapter = ctx.context.adapter as unknown as Adapter;
          const invitation = await pendingInvitation(adapter, (ctx.body as { invitationId?: unknown } | undefined)?.invitationId);
          audit(c, "invitation.cancel", invitation.organizationId);
          await adapter.update({ model: "invitation", where: [{ field: "id", value: invitation.id }], update: { status: "canceled" } });
          return ctx.json({ canceled: invitation.id });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
