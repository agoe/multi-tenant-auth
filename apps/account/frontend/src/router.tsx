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
  accessibleOrganizations,
  ApiError,
  apiPost,
  auth,
  createOrganization,
  invitations,
  organizationAdmin,
  platformRoleOf,
  type Organization,
  type Session,
} from "@saas/api-client";
import { OrganizationPicker, PlatformBadge, SignInForm } from "@saas/ui";

/**
 * Central account app (TanStack Router, code-based routes): sign-in, password recovery, the
 * invitation page (the only way to get an account), organization member administration and,
 * for superadmins, creating organizations. Every mail link opens this app.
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
    INVALID_SLUG: "Slug: lowercase letters, digits and dashes.",
    INVITATION_NOT_FOUND: "This invitation is invalid, used or expired.",
    ACCOUNT_EXISTS: "An account exists for this address. Sign in to accept.",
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
    const session = await auth.getSession().catch(() => null);
    if (!session) return { session: null, organizations: [] as Organization[] };
    return { session, organizations: await accessibleOrganizations(session) };
  },
  component: Home,
});

function Home() {
  const { session, organizations } = indexRoute.useLoaderData();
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
      <OrganizationPicker
        organizations={organizations}
        platformRole={platformRoleOf(session)}
        onSelect={(org) => void navigate({ to: "/o/$slug/members", params: { slug: org.slug } })}
      />
      {platformRoleOf(session) === "superadmin" && <CreateOrganization />}
    </>
  );
}

function CreateOrganization() {
  const router = useRouter();
  const { message, busy, onSubmit } = useAction(async (form) => {
    const name = field(form, "name");
    const result = await createOrganization(name, field(form, "slug"), field(form, "ownerEmail"));
    await router.invalidate();
    return `Created ${result.organization.name}. The owner invitation was sent.`;
  });
  return (
    <section>
      <h2>New organization</h2>
      <form onSubmit={onSubmit}>
        <label>
          Name <input name="name" required maxLength={100} />
        </label>
        <label>
          Slug <input name="slug" required pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?" maxLength={63} />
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
      auth.getSession().catch(() => null),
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
        You joined {done}. <Link to="/">Continue</Link>
      </p>
    );
  }

  const accept = async () => {
    setError(null);
    try {
      await invitations.accept(invitationId);
      setDone(details.organizationName);
    } catch (e) {
      setError(errorText(e));
    }
  };

  let body: ReactNode;
  if (session && session.user.email.toLowerCase() === details.email.toLowerCase()) {
    body = (
      <button type="button" onClick={accept}>
        Accept invitation
      </button>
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
    const session = await auth.getSession().catch(() => null);
    if (!session) throw redirect({ to: "/" });
    const organization = (await accessibleOrganizations(session)).find((o) => o.slug === params.slug) ?? null;
    const admin = organizationAdmin(session);
    const list = organization ? await admin.list(organization.id).catch((e: unknown) => ({ error: errorText(e) })) : null;
    return { session, organization, list };
  },
  component: Members,
});

const ROLES = ["owner", "admin", "member"];

function Members() {
  const { session, organization, list } = membersRoute.useLoaderData();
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
      <p>
        <Link to="/">All organizations</Link>
      </p>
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
                  return (
                    <tr key={m.id}>
                      <td>
                        {m.email}
                        {self && " (you)"}
                      </td>
                      <td>{m.name}</td>
                      <td>
                        {readOnly || self ? (
                          m.role
                        ) : (
                          <select
                            aria-label={`Role of ${m.email}`}
                            value={m.role}
                            onChange={(e) => void run(() => admin.updateRole(organization.id, m.id, e.target.value))()}
                          >
                            {[...new Set([...ROLES, m.role])].map((r) => (
                              <option key={r}>{r}</option>
                            ))}
                          </select>
                        )}
                      </td>
                      {!readOnly && (
                        <td>
                          {!self && (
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
              {ROLES.map((r) => (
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

const routeTree = rootRoute.addChildren([indexRoute, forgotRoute, resetRoute, inviteRoute, membersRoute]);

export const router = createRouter({ routeTree, defaultPreloadStaleTime: 0 });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
