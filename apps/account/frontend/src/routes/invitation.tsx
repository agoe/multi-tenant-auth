// The invitation page: the only way to get an account. Sign up, sign in, accept or decline.
import { useState, type ReactNode } from "react";
import { createRoute, Link, useRouter } from "@tanstack/react-router";
import { auth, invitations, start } from "@saas/api-client";
import { SignInForm } from "@saas/ui";
import { errorText } from "../errors.ts";
import { field, useAction } from "../forms.ts";
import { TopBar } from "../shell.tsx";
import { rootRoute } from "./home.tsx";

export const inviteRoute = createRoute({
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

  const page = (children: ReactNode) => (
    <>
      <TopBar session={session} stay />
      <main className="mx-auto flex max-w-xl flex-col gap-4 p-4 sm:p-6">{children}</main>
    </>
  );
  if (!details) return page(<p role="alert" className="alert alert-error">This invitation is invalid, used or expired.</p>);
  if (done) {
    return page(
      <p role="status" className="alert alert-success">
        {done}{" "}
        <Link to="/" className="link">
          Continue
        </Link>
      </p>,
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

  return page(
    <section className="card bg-base-100 shadow-sm p-6 flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Invitation to {details.organizationName}</h2>
      <p>
        For {details.email}, as {details.role}. Valid until {new Date(details.expiresAt).toLocaleString()}.
      </p>
      {body}
      {error && <p role="alert" className="alert alert-error">{error}</p>}
    </section>,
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
