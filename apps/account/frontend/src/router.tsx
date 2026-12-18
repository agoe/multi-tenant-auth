import { useState, type FormEvent, type ReactNode } from "react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import {
  ApiError,
  apiPost,
  auth,
  createOrganization,
  invitations,
  organizationAdmin,
  platformRoleOf,
  roles,
  start,
  type Organization,
  type Permission,
  type RoleCatalog,
  type Session,
  type UserInvitation,
} from "@saas/api-client";
import { OrganizationPicker, PlatformBadge, SignInForm } from "@saas/ui";

/**
 * Central account app (TanStack Router, code-based routes): sign-in, password recovery, the
 * invitation page (the only way to get an account), organization member and role
 * administration and, for superadmins, creating organizations. Every mail link opens this app.
 * Deliberately unstyled until the UI library is chosen (P5).
 */

const rootRoute = createRootRoute({
  component: () => (
    <main>
      <h1>Account</h1>
      <Outlet />
    </main>
  ),
});

function errorText(e: unknown): string {
  if (!(e instanceof ApiError)) return "Failed.";
  const known: Record<string, string> = {
    LAST_OWNER: "An organization needs at least one owner.",
    ALREADY_A_MEMBER: "This user is already a member.",
    SLUG_TAKEN: "This slug is already in use.",
    INVALID_SLUG: "Slug: a lowercase letter first, then lowercase letters, digits and dashes.",
    INVITATION_NOT_FOUND: "This invitation is invalid, used or expired.",
    ACCOUNT_EXISTS: "An account exists for this address. Sign in to accept.",
    ROLE_EXCEEDS_YOUR_PERMISSIONS: "You can only assign roles that do not exceed your own permissions.",
    ROLE_IS_ASSIGNED_TO_MEMBERS: "Members have this role. Give them another role first.",
    ROLE_IS_USED_BY_INVITATIONS: "Pending invitations use this role. Cancel them first.",
    ROLE_NAME_IS_ALREADY_TAKEN: "A role with this name exists.",
    INVALID_ROLE_NAME: "Role names: lowercase letters, digits and dashes, starting with a letter.",
    TOO_MANY_ROLES: "This organization has the maximum number of roles.",
    YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER: "You are not allowed to change this member.",
    YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER: "You are not allowed to remove this member.",
  };
  return known[e.reason] ?? (e.status === 403 ? "You are not allowed to do this." : `Failed (${e.status} ${e.reason}).`);
}

/** Runs a form action and shows its result or error. */
function useAction(action: (form: FormData) => Promise<string | void>) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    setMessage(null);
    try {
      const result = await action(new FormData(formElement));
      if (result) setMessage(result);
      formElement.reset();
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return { message, busy, onSubmit };
}

const field = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** stay: sign out without leaving the page (the invitation page then offers joining). */
function UserBar({ session, stay = false }: { session: Session; stay?: boolean }) {
  const router = useRouter();
  const navigate = useNavigate();
  return (
    <p>
      Signed in as {session.user.email} <PlatformBadge role={platformRoleOf(session)} />{" "}
      <button
        type="button"
        onClick={async () => {
          await auth.signOut().catch(() => undefined);
          if (!stay) await navigate({ to: "/" });
          await router.invalidate();
        }}
      >
        Sign out
      </button>
    </p>
  );
}

// --- Home ----------------------------------------------------------------------------------------

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  loader: async () => {
    // One call: session, organizations and open invitations.
    const started = await start(undefined, { invitations: true }).catch(() => null);
    if (!started) return { session: null, organizations: [] as Organization[], pending: [] as UserInvitation[] };
    return { session: started.session, organizations: started.organizations, pending: started.invitations };
  },
  component: Home,
});

function Home() {
  const { session, organizations, pending } = indexRoute.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  if (!session) {
    return (
      <>
        <SignInForm
          onSignIn={async (email, password) => {
            await auth.signIn(email, password);
            await router.invalidate();
          }}
        />
        <p>
          <Link to="/forgot-password">Forgot password?</Link> · Accounts are created from an invitation.
        </p>
      </>
    );
  }
  return (
    <>
      <UserBar session={session} />
      {pending.length > 0 && <PendingInvitations pending={pending} />}
      <OrganizationPicker
        organizations={organizations}
        platformRole={platformRoleOf(session)}
        onSelect={(org) => void navigate({ to: "/o/$slug/members", params: { slug: org.slug } })}
      />
      {platformRoleOf(session) === "superadmin" && <CreateOrganization />}
    </>
  );
}

function PendingInvitations({ pending }: { pending: UserInvitation[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <section>
      <h2>Your invitations</h2>
      <ul aria-label="Your invitations">
        {pending.map((i) => (
          <li key={i.id}>
            {i.organizationName} ({i.role}){" "}
            <Link to="/invite/$invitationId" params={{ invitationId: i.id }}>
              Open invitation to {i.organizationName}
            </Link>{" "}
            <button
              type="button"
              onClick={async () => {
                setError(null);
                try {
                  await invitations.reject(i.id);
                  await router.invalidate();
                } catch (e) {
                  setError(errorText(e));
                }
              }}
            >
              Decline invitation to {i.organizationName}
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function CreateOrganization() {
  const router = useRouter();
  const { message, busy, onSubmit } = useAction(async (form) => {
    const name = field(form, "name");
    const result = await createOrganization(name, field(form, "slug"), field(form, "code").toUpperCase(), field(form, "ownerEmail"));
    await router.invalidate();
    return `Created ${result.organization.name} (${result.organization.code}). The owner invitation was sent.`;
  });
  return (
    <section>
      <h2>New organization</h2>
      <form onSubmit={onSubmit}>
        <label>
          Name <input name="name" required maxLength={100} />
        </label>
        <label>
          Slug <input name="slug" required pattern="[a-z]([a-z0-9-]*[a-z0-9])?" maxLength={63} />
        </label>
        <label>
          Code (4 characters: a letter A-Z, then letters or digits; fixed once created; leave empty for a suggestion){" "}
          <input name="code" pattern="[A-Za-z][A-Za-z0-9]{3}" minLength={4} maxLength={4} autoComplete="off" />
        </label>
        <label>
          Owner email <input name="ownerEmail" type="email" required />
        </label>
        <button type="submit" disabled={busy}>
          Create organization
        </button>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

// --- Password recovery ---------------------------------------------------------------------------

const forgotRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forgot-password",
  component: function ForgotPassword() {
    const { message, busy, onSubmit } = useAction(async (form) => {
      await apiPost("/api/auth/request-password-reset", {
        email: field(form, "email"),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      return "If the address belongs to an account, a reset link is on its way.";
    });
    return (
      <section>
        <h2>Forgot password</h2>
        <form onSubmit={onSubmit}>
          <label>
            Email <input name="email" type="email" required autoComplete="email" />
          </label>
          <button type="submit" disabled={busy}>
            Send reset link
          </button>
        </form>
        {message && <p role="status">{message}</p>}
      </section>
    );
  },
});

const resetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset-password",
  validateSearch: (search: Record<string, unknown>): { token?: string; error?: string } => ({
    ...(typeof search.token === "string" ? { token: search.token } : {}),
    ...(typeof search.error === "string" ? { error: search.error } : {}),
  }),
  component: function ResetPassword() {
    const { token, error } = resetRoute.useSearch();
    const { message, busy, onSubmit } = useAction(async (form) => {
      await apiPost("/api/auth/reset-password", { token, newPassword: String(form.get("password")) });
      return "Password changed. All sessions were signed out; sign in again.";
    });
    if (error || !token) return <p role="alert">This reset link is invalid or has expired.</p>;
    return (
      <section>
        <h2>Choose a new password</h2>
        <form onSubmit={onSubmit}>
          <label>
            New password <input name="password" type="password" required minLength={8} autoComplete="new-password" />
          </label>
          <button type="submit" disabled={busy}>
            Change password
          </button>
        </form>
        {message && <p role="status">{message}</p>}
        <p>
          <Link to="/">Sign in</Link>
        </p>
      </section>
    );
  },
});

// --- Invitation ----------------------------------------------------------------------------------

const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$invitationId",
  loader: async ({ params }) => {
    const [details, session] = await Promise.all([
      invitations.details(params.invitationId).catch(() => null),
      start()
        .then((s) => s?.session ?? null)
        .catch(() => null),
    ]);
    return { details, session };
  },
  component: Invitation,
});

function Invitation() {
  const { details, session } = inviteRoute.useLoaderData();
  const { invitationId } = inviteRoute.useParams();
  const router = useRouter();
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!details) return <p role="alert">This invitation is invalid, used or expired.</p>;
  if (done) {
    return (
      <p role="status">
        {done} <Link to="/">Continue</Link>
      </p>
    );
  }

  const accept = async () => {
    setError(null);
    try {
      await invitations.accept(invitationId);
      setDone(`You joined ${details.organizationName}.`);
    } catch (e) {
      setError(errorText(e));
    }
  };

  let body: ReactNode;
  if (session && session.user.email.toLowerCase() === details.email.toLowerCase()) {
    const decline = async () => {
      setError(null);
      try {
        await invitations.reject(invitationId);
        setDone(`You declined the invitation to ${details.organizationName}.`);
      } catch (e) {
        setError(errorText(e));
      }
    };
    body = (
      <p>
        <button type="button" onClick={accept}>
          Accept invitation
        </button>{" "}
        <button type="button" onClick={decline}>
          Decline
        </button>
      </p>
    );
  } else if (session) {
    body = (
      <p role="alert">
        You are signed in as {session.user.email}, but this invitation is for {details.email}. Sign out to continue with the
        invited address.
      </p>
    );
  } else if (details.accountExists) {
    body = (
      <>
        <p>An account for {details.email} already exists. Sign in to accept the invitation.</p>
        <SignInForm
          email={details.email}
          onSignIn={async (email, password) => {
            await auth.signIn(email, password);
            await router.invalidate();
          }}
        />
      </>
    );
  } else {
    body = <InvitationSignUp invitationId={invitationId} email={details.email} onSignedUp={accept} />;
  }

  return (
    <section>
      <h2>Invitation to {details.organizationName}</h2>
      <p>
        For {details.email}, as {details.role}. Valid until {new Date(details.expiresAt).toLocaleString()}.
      </p>
      {session && <UserBar session={session} stay />}
      {body}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function InvitationSignUp({
  invitationId,
  email,
  onSignedUp,
}: {
  invitationId: string;
  email: string;
  onSignedUp: () => Promise<void>;
}) {
  const { message, busy, onSubmit } = useAction(async (form) => {
    await invitations.signUp(invitationId, field(form, "name"), String(form.get("password")));
    await onSignedUp();
  });
  return (
    <form onSubmit={onSubmit}>
      <p>Create your account for {email}:</p>
      {/* The email field tells password managers which username to save with the password;
          without it they store the name as the username. */}
      <label>
        Email <input name="email" type="email" value={email} readOnly autoComplete="username" />
      </label>
      <label>
        Name (shown to other members) <input name="name" required autoComplete="name" maxLength={100} />
      </label>
      <label>
        Password <input name="password" type="password" required minLength={8} autoComplete="new-password" />
      </label>
      <button type="submit" disabled={busy}>
        Create account and join
      </button>
      {message && <p role="alert">{message}</p>}
    </form>
  );
}

// --- Organization members ------------------------------------------------------------------------

const membersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/o/$slug/members",
  loader: async ({ params }) => {
    const started = await start(params.slug).catch(() => null);
    if (!started) throw redirect({ to: "/" });
    const { session, organization } = started;
    const admin = organizationAdmin(session);
    const [list, catalog] = organization
      ? await Promise.all([
          admin.list(organization.id).catch((e: unknown) => ({ error: errorText(e) })),
          roles(session)
            .catalog(organization.id)
            .catch(() => null),
        ])
      : [null, null];
    return { session, organization, list, catalog };
  },
  component: Members,
});

/** Links between the pages of one organization. */
function OrganizationNav({ slug }: { slug: string }) {
  return (
    <p>
      <Link to="/">All organizations</Link> ·{" "}
      <Link to="/o/$slug/members" params={{ slug }}>
        Members
      </Link>{" "}
      ·{" "}
      <Link to="/o/$slug/roles" params={{ slug }}>
        Roles
      </Link>
    </p>
  );
}

function Members() {
  const { session, organization, list, catalog } = membersRoute.useLoaderData();
  const assignable = catalog?.assignable ?? [];
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const admin = organizationAdmin(session);
  const superviewer = platformRoleOf(session) === "superviewer";
  // A plain member sees the members but may not manage them.
  const plainMember = !!list && !("error" in list) && list.invitations === null;
  const readOnly = superviewer || plainMember;

  const invite = useAction(async (form) => {
    await admin.invite(organization!.id, field(form, "email"), field(form, "role"));
    await router.invalidate();
    return "Invitation sent.";
  });

  if (!organization) return <p role="alert">This organization does not exist, or you are not a member.</p>;
  const run = (fn: () => Promise<unknown>) => async () => {
    setError(null);
    try {
      await fn();
      await router.invalidate();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <UserBar session={session} />
      <OrganizationNav slug={organization.slug} />
      <h2>{organization.name}: members</h2>
      {superviewer && <p>Read-only view.</p>}
      {plainMember && <p>Only owners and admins of {organization.name} can invite or manage members.</p>}
      {error && <p role="alert">{error}</p>}
      {list && "error" in list ? (
        <p role="alert">{list.error}</p>
      ) : (
        list && (
          <>
            <table>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Name</th>
                  <th>Role</th>
                  {!readOnly && <th />}
                </tr>
              </thead>
              <tbody>
                {list.members.map((m) => {
                  // Your own role and membership are not changed here (that is "leave", not "remove").
                  const self = m.userId === session.user.id;
                  // Nobody changes a member whose role they could not assign (an admin and an owner).
                  const editable = !readOnly && !self && assignable.includes(m.role);
                  return (
                    <tr key={m.id}>
                      <td>
                        {m.email}
                        {self && " (you)"}
                      </td>
                      <td>{m.name}</td>
                      <td>
                        {!editable ? (
                          m.role
                        ) : (
                          <select
                            aria-label={`Role of ${m.email}`}
                            value={m.role}
                            onChange={(e) => void run(() => admin.updateRole(organization.id, m.id, e.target.value))()}
                          >
                            {assignable.map((r) => (
                              <option key={r}>{r}</option>
                            ))}
                          </select>
                        )}
                      </td>
                      {!readOnly && (
                        <td>
                          {editable && (
                            <button type="button" onClick={run(() => admin.remove(organization.id, m.id))}>
                              Remove {m.email}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {list.invitations && (
              <>
                <h3>Pending invitations</h3>
                {list.invitations.length === 0 && <p>None.</p>}
                <ul aria-label="Pending invitations">
                  {list.invitations.map((i) => (
                    <li key={i.id}>
                      {i.email} ({i.role}){" "}
                      {!readOnly && (
                        <button type="button" onClick={run(() => admin.cancelInvitation(i.id))}>
                          Cancel invitation for {i.email}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )
      )}
      {!readOnly && list && !("error" in list) && (
        <form onSubmit={invite.onSubmit}>
          <h3>Invite</h3>
          <label>
            Email <input name="email" type="email" required />
          </label>
          <label>
            Role{" "}
            <select name="role" defaultValue="member">
              {assignable.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={invite.busy}>
            Send invitation
          </button>
          {invite.message && <p role="status">{invite.message}</p>}
        </form>
      )}
    </>
  );
}

// --- Organization roles --------------------------------------------------------------------------

const rolesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/o/$slug/roles",
  loader: async ({ params }) => {
    const started = await start(params.slug).catch(() => null);
    if (!started) throw redirect({ to: "/" });
    const { session, organization } = started;
    const catalog = organization
      ? await roles(session)
          .catalog(organization.id)
          .catch((e: unknown) => ({ error: errorText(e) }))
      : null;
    return { session, organization, catalog };
  },
  component: Roles,
});

/** Better Auth calls role management "ac" (access control). */
const resourceLabel = (resource: string) => (resource === "ac" ? "roles" : resource);

const describe = (permission: Permission) =>
  Object.entries(permission)
    .filter(([, actions]) => actions.length > 0)
    .map(([resource, actions]) => `${resourceLabel(resource)}: ${actions.join(", ")}`)
    .join("; ") || "no permissions";

/** Checkboxes named "resource:action"; permissionFrom reads them back from the form. */
function PermissionFields({ resources, value, label }: { resources: Permission; value?: Permission; label: string }) {
  return (
    <fieldset>
      <legend>{label}</legend>
      {Object.entries(resources).map(([resource, actions]) => (
        <p key={resource}>
          {resourceLabel(resource)}:{" "}
          {actions.map((action) => (
            <label key={action}>
              <input
                type="checkbox"
                name={`${resource}:${action}`}
                defaultChecked={value?.[resource]?.includes(action) ?? false}
              />{" "}
              {action}{" "}
            </label>
          ))}
        </p>
      ))}
    </fieldset>
  );
}

function permissionFrom(form: FormData, resources: Permission): Permission {
  const result: Permission = {};
  for (const [resource, actions] of Object.entries(resources)) {
    const chosen = actions.filter((a) => form.get(`${resource}:${a}`) === "on");
    if (chosen.length) result[resource] = chosen;
  }
  return result;
}

function Roles() {
  const { session, organization, catalog } = rolesRoute.useLoaderData();
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const api = roles(session);
  if (!organization) return <p role="alert">This organization does not exist, or you are not a member.</p>;
  if (!catalog || "error" in catalog) return <p role="alert">{catalog?.error ?? "Failed."}</p>;
  const c: RoleCatalog = catalog;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      setEditing(null);
      await router.invalidate();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <UserBar session={session} />
      <OrganizationNav slug={organization.slug} />
      <h2>{organization.name}: roles</h2>
      {!c.canManageRoles && <p>Only owners can create or change roles.</p>}
      {error && <p role="alert">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Role</th>
            <th>Permissions</th>
            <th>Members</th>
            {c.canManageRoles && <th />}
          </tr>
        </thead>
        <tbody>
          {c.roles.map((r) => (
            <tr key={r.name}>
              <td>
                {r.name}
                {r.builtIn && " (built in)"}
              </td>
              <td>
                {editing === r.name ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      const permission = permissionFrom(new FormData(event.currentTarget), c.resources);
                      void run(() => api.update(organization.id, r.name, permission));
                    }}
                  >
                    <PermissionFields resources={c.resources} value={r.permission} label={`Permissions of ${r.name}`} />
                    <button type="submit">Save {r.name}</button>{" "}
                    <button type="button" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  describe(r.permission)
                )}
              </td>
              <td>{r.members}</td>
              {c.canManageRoles && (
                <td>
                  {!r.builtIn && editing !== r.name && (
                    <>
                      <button type="button" onClick={() => setEditing(r.name)}>
                        Edit {r.name}
                      </button>{" "}
                      {r.members === 0 ? (
                        <button type="button" onClick={() => void run(() => api.remove(organization.id, r.name))}>
                          Delete {r.name}
                        </button>
                      ) : (
                        <span>in use</span>
                      )}
                    </>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {c.canManageRoles && <CreateRole session={session} organizationId={organization.id} catalog={c} />}
    </>
  );
}

function CreateRole({ session, organizationId, catalog }: { session: Session; organizationId: string; catalog: RoleCatalog }) {
  const router = useRouter();
  const api = roles(session);
  const custom = catalog.roles.filter((r) => !r.builtIn).length;
  const { message, busy, onSubmit } = useAction(async (form) => {
    const name = field(form, "name").toLowerCase();
    await api.create(organizationId, name, permissionFrom(form, catalog.resources));
    await router.invalidate();
    return `Created role ${name}.`;
  });
  if (custom >= catalog.maxRoles) return <p>This organization has the maximum of {catalog.maxRoles} custom roles.</p>;
  return (
    <section>
      <h3>New role</h3>
      <form onSubmit={onSubmit}>
        <label>
          Role name <input name="name" required pattern="[a-z][a-z0-9-]{0,39}" maxLength={40} />
        </label>
        <PermissionFields resources={catalog.resources} label="Permissions of the new role" />
        <button type="submit" disabled={busy}>
          Create role
        </button>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

const routeTree = rootRoute.addChildren([indexRoute, forgotRoute, resetRoute, inviteRoute, membersRoute, rolesRoute]);

export const router = createRouter({ routeTree, defaultPreloadStaleTime: 0 });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
