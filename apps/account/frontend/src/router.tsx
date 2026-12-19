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
import { ConfirmDialog, OrganizationPicker, PlatformBadge, SignInForm } from "@saas/ui";

/**
 * Central account app (TanStack Router, code-based routes): sign-in, password recovery, the
 * invitation page (the only way to get an account), organization member and role
 * administration and, for superadmins, creating organizations. Every mail link opens this app.
 * Styled with the shared theme tokens (P6); the final visual design comes later.
 */

const rootRoute = createRootRoute({
  component: () => (
    <div className="min-h-screen bg-base-200">
      <header className="navbar bg-primary text-primary-content shadow-sm px-4">
        <h1 className="text-lg font-semibold">
          <Link to="/">Account</Link>
        </h1>
      </header>
      <main className="mx-auto flex max-w-4xl flex-col gap-6 p-4 sm:p-6">
        <Outlet />
      </main>
    </div>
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
    <p className="flex flex-wrap items-center gap-2 text-sm">
      Signed in as {session.user.email} <PlatformBadge role={platformRoleOf(session)} />{" "}
      <button type="button" className="btn btn-sm"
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

/** A destructive action: the button opens a confirmation; cancel has the focus first. */
function ConfirmButton({ label, title, confirmLabel, onConfirm }: { label: string; title: string; confirmLabel: string; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-sm btn-ghost text-error" onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && (
        <ConfirmDialog
          title={title}
          confirmLabel={confirmLabel}
          cancelLabel="Keep"
          danger
          onConfirm={() => {
            setOpen(false);
            onConfirm();
          }}
          onCancel={() => setOpen(false)}
        >
          <p>This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </>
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
    <section className="card bg-base-100 shadow-sm p-6 flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Your invitations</h2>
      <ul aria-label="Your invitations" className="flex flex-col gap-2">
        {pending.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-2">
            {i.organizationName} ({i.role}){" "}
            <Link to="/invite/$invitationId" params={{ invitationId: i.id }}>
              Open invitation to {i.organizationName}
            </Link>{" "}
            <button type="button" className="btn btn-sm"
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
      {error && <p role="alert" className="alert alert-error">{error}</p>}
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
    <section className="card bg-base-100 shadow-sm p-6 flex flex-col gap-3">
      <h2 className="text-xl font-semibold">New organization</h2>
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Name <input className="input w-full" name="name" required maxLength={100} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Slug <input className="input w-full" name="slug" required pattern="[a-z]([a-z0-9-]*[a-z0-9])?" maxLength={63} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Code (4 characters: a letter A-Z, then letters or digits; fixed once created; leave empty for a suggestion){" "}
          <input className="input w-full" name="code" pattern="[A-Za-z][A-Za-z0-9]{3}" minLength={4} maxLength={4} autoComplete="off" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Owner email <input className="input w-full" name="ownerEmail" type="email" required />
        </label>
        <button type="submit" className="btn btn-primary self-start" disabled={busy}>
          Create organization
        </button>
      </form>
      {message && <p role="status" className="alert alert-success">{message}</p>}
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
      <section className="card bg-base-100 shadow-sm p-6 flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Forgot password</h2>
        <form className="flex flex-col gap-3" onSubmit={onSubmit}>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Email <input className="input w-full" name="email" type="email" required autoComplete="email" />
          </label>
          <button type="submit" className="btn btn-primary self-start" disabled={busy}>
            Send reset link
          </button>
        </form>
        {message && <p role="status" className="alert alert-success">{message}</p>}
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
    if (error || !token) return <p role="alert" className="alert alert-error">This reset link is invalid or has expired.</p>;
    return (
      <section className="card bg-base-100 shadow-sm p-6 flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Choose a new password</h2>
        <form className="flex flex-col gap-3" onSubmit={onSubmit}>
          <label className="flex flex-col gap-1 text-sm font-medium">
            New password <input className="input w-full" name="password" type="password" required minLength={8} autoComplete="new-password" />
          </label>
          <button type="submit" className="btn btn-primary self-start" disabled={busy}>
            Change password
          </button>
        </form>
        {message && <p role="status" className="alert alert-success">{message}</p>}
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

  if (!details) return <p role="alert" className="alert alert-error">This invitation is invalid, used or expired.</p>;
  if (done) {
    return (
      <p role="status" className="alert alert-success">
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
        <button type="button" className="btn btn-sm" onClick={accept}>
          Accept invitation
        </button>{" "}
        <button type="button" className="btn btn-sm" onClick={decline}>
          Decline
        </button>
      </p>
    );
  } else if (session) {
    body = (
      <p role="alert" className="alert alert-error">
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
    <section className="card bg-base-100 shadow-sm p-6 flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Invitation to {details.organizationName}</h2>
      <p>
        For {details.email}, as {details.role}. Valid until {new Date(details.expiresAt).toLocaleString()}.
      </p>
      {session && <UserBar session={session} stay />}
      {body}
      {error && <p role="alert" className="alert alert-error">{error}</p>}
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
    <form className="flex flex-col gap-3" onSubmit={onSubmit}>
      <p>Create your account for {email}:</p>
      {/* The email field tells password managers which username to save with the password;
          without it they store the name as the username. */}
      <label className="flex flex-col gap-1 text-sm font-medium">
        Email <input className="input w-full" name="email" type="email" value={email} readOnly autoComplete="username" />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Name (shown to other members) <input className="input w-full" name="name" required autoComplete="name" maxLength={100} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Password <input className="input w-full" name="password" type="password" required minLength={8} autoComplete="new-password" />
      </label>
      <button type="submit" className="btn btn-primary self-start" disabled={busy}>
        Create account and join
      </button>
      {message && <p role="alert" className="alert alert-error">{message}</p>}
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
    <nav aria-label="Organization pages" className="flex flex-wrap gap-1">
      <Link to="/" className="btn btn-sm btn-ghost">
        All organizations
      </Link>
      <Link to="/o/$slug/members" params={{ slug }} className="btn btn-sm btn-ghost [&.active]:bg-base-300">
        Members
      </Link>
      <Link to="/o/$slug/roles" params={{ slug }} className="btn btn-sm btn-ghost [&.active]:bg-base-300">
        Roles
      </Link>
    </nav>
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

  if (!organization) return <p role="alert" className="alert alert-error">This organization does not exist, or you are not a member.</p>;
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
      <h2 className="text-xl font-semibold">{organization.name}: members</h2>
      {superviewer && <p className="alert alert-info">Read-only view.</p>}
      {plainMember && <p className="alert alert-info">Only owners and admins of {organization.name} can invite or manage members.</p>}
      {error && <p role="alert" className="alert alert-error">{error}</p>}
      {list && "error" in list ? (
        <p role="alert" className="alert alert-error">{list.error}</p>
      ) : (
        list && (
          <>
            <table className="table rounded-box bg-base-100 shadow-sm">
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
                            className="select select-sm"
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
                            <ConfirmButton
                              label={`Remove ${m.email}`}
                              title={`Remove ${m.email} from ${organization.name}?`}
                              confirmLabel="Yes, remove"
                              onConfirm={run(() => admin.remove(organization.id, m.id))}
                            />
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
                <h3 className="text-lg font-semibold">Pending invitations</h3>
                {list.invitations.length === 0 && <p>None.</p>}
                <ul aria-label="Pending invitations" className="flex flex-col gap-2">
                  {list.invitations.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-2">
                      {i.email} ({i.role}){" "}
                      {!readOnly && (
                        <ConfirmButton
                          label={`Cancel invitation for ${i.email}`}
                          title={`Cancel the invitation for ${i.email}?`}
                          confirmLabel="Yes, cancel it"
                          onConfirm={run(() => admin.cancelInvitation(i.id))}
                        />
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
        <form className="card flex flex-col gap-3 bg-base-100 p-6 shadow-sm" onSubmit={invite.onSubmit}>
          <h3 className="text-lg font-semibold">Invite</h3>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Email <input className="input w-full" name="email" type="email" required />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Role{" "}
            <select className="select w-full" name="role" defaultValue="member">
              {assignable.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-primary self-start" disabled={invite.busy}>
            Send invitation
          </button>
          {invite.message && <p role="status" className="alert alert-success">{invite.message}</p>}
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
    <fieldset className="fieldset rounded-box border border-base-300 p-3">
      <legend className="fieldset-legend">{label}</legend>
      {Object.entries(resources).map(([resource, actions]) => (
        <p key={resource}>
          {resourceLabel(resource)}:{" "}
          {actions.map((action) => (
            <label key={action} className="me-3 inline-flex items-center gap-1">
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
  if (!organization) return <p role="alert" className="alert alert-error">This organization does not exist, or you are not a member.</p>;
  if (!catalog || "error" in catalog) return <p role="alert" className="alert alert-error">{catalog?.error ?? "Failed."}</p>;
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
      <h2 className="text-xl font-semibold">{organization.name}: roles</h2>
      {!c.canManageRoles && <p className="alert alert-info">Only owners can create or change roles.</p>}
      {error && <p role="alert" className="alert alert-error">{error}</p>}
      <table className="table rounded-box bg-base-100 shadow-sm">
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
                    <button type="submit" className="btn btn-primary self-start">Save {r.name}</button>{" "}
                    <button type="button" className="btn btn-sm" onClick={() => setEditing(null)}>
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
                      <button type="button" className="btn btn-sm" onClick={() => setEditing(r.name)}>
                        Edit {r.name}
                      </button>{" "}
                      {r.members === 0 ? (
                        <ConfirmButton
                          label={`Delete ${r.name}`}
                          title={`Delete the role ${r.name}?`}
                          confirmLabel="Yes, delete"
                          onConfirm={() => void run(() => api.remove(organization.id, r.name))}
                        />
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
    <section className="card bg-base-100 shadow-sm p-6 flex flex-col gap-3">
      <h3 className="text-lg font-semibold">New role</h3>
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Role name <input className="input w-full" name="name" required pattern="[a-z][a-z0-9-]{0,39}" maxLength={40} />
        </label>
        <PermissionFields resources={catalog.resources} label="Permissions of the new role" />
        <button type="submit" className="btn btn-primary self-start" disabled={busy}>
          Create role
        </button>
      </form>
      {message && <p role="status" className="alert alert-success">{message}</p>}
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
