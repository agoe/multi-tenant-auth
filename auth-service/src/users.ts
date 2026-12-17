import type { Auth, PlatformRole } from "./auth.ts";

/**
 * Creates a verified email-and-password user, or updates an existing one, outside the HTTP API
 * (sign-up is disabled: accounts come from invitations). Used by the seed, scripts/platform-user.sh
 * and tests. Returns the user ID.
 */
export async function provisionUser(
  auth: Auth,
  input: { email: string; name: string; password?: string; platformRole?: PlatformRole },
): Promise<{ id: string; created: boolean }> {
  const ctx = await auth.$context;
  const email = input.email.toLowerCase();
  const existing = await ctx.internalAdapter.findUserByEmail(email);
  let id: string;
  let created = false;
  if (existing) {
    id = existing.user.id;
  } else {
    if (!input.password) throw new Error(`${email} does not exist and no password was given`);
    const user = await ctx.internalAdapter.createUser({ email, name: input.name, emailVerified: true }, { method: "email-password" });
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: await ctx.password.hash(input.password),
    });
    id = user.id;
    created = true;
  }
  if (input.platformRole) {
    await ctx.adapter.update({ model: "user", where: [{ field: "id", value: id }], update: { platformRole: input.platformRole } });
  }
  return { id, created };
}

/** Adds an existing user to an organization with a role, without an invitation (seed and tests). */
export async function addMember(auth: Auth, organizationId: string, userId: string, role: string): Promise<void> {
  const ctx = await auth.$context;
  const existing = await ctx.adapter.findOne({
    model: "member",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "userId", value: userId },
    ],
  });
  if (!existing) {
    await ctx.adapter.create({ model: "member", data: { organizationId, userId, role, createdAt: new Date() } });
  }
}

/** Creates an organization without making anyone a member, or returns the existing one by slug. */
export async function ensureOrganization(auth: Auth, name: string, slug: string): Promise<{ id: string; created: boolean }> {
  const ctx = await auth.$context;
  const existing = await ctx.adapter.findOne<{ id: string }>({ model: "organization", where: [{ field: "slug", value: slug }] });
  if (existing) return { id: existing.id, created: false };
  const org = await ctx.adapter.create<Record<string, unknown>, { id: string }>({
    model: "organization",
    data: { name, slug, createdAt: new Date() },
  });
  return { id: org.id, created: true };
}
