import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, apiPost, auth, type Organization, type Session } from "@saas/api-client";

/**
 * Central account app, P1 walking skeleton, deliberately unstyled: sign-up with email
 * verification, sign-in, sign-out, password recovery and creating an organization. Every email
 * link opens this app. Routing by pathname until a router is chosen (FRONTEND.md).
 */
export function App() {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  let page: ReactNode;
  if (path === "/sign-up") page = <SignUp />;
  else if (path === "/forgot-password") page = <ForgotPassword />;
  else if (path === "/reset-password") page = <ResetPassword token={params.get("token")} error={params.get("error")} />;
  else page = <Home verified={params.get("verified") === "1"} />;
  return (
    <main>
      <h1>Account</h1>
      {page}
    </main>
  );
}

function useSubmit(action: (form: FormData) => Promise<string>) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      setMessage(await action(new FormData(event.currentTarget)));
    } catch (e) {
      setMessage(e instanceof ApiError ? `Failed (${e.status} ${e.reason}).` : "Failed.");
    } finally {
      setBusy(false);
    }
  }
  return { message, busy, onSubmit };
}

const field = (form: FormData, name: string) => String(form.get(name) ?? "");

function Home({ verified }: { verified: boolean }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const refresh = useCallback(() => {
    auth.getSession().then(setSession, () => setSession(null));
  }, []);
  useEffect(refresh, [refresh]);

  const signIn = useSubmit(async (form) => {
    await auth.signIn(field(form, "email"), field(form, "password"));
    refresh();
    return "Signed in.";
  });

  if (session === undefined) return <p>Loading…</p>;
  return (
    <>
      {verified && <p role="status">Your email address is verified. You can sign in now.</p>}
      {session ? (
        <SignedIn session={session} onSignedOut={refresh} />
      ) : (
        <section>
          <h2>Sign in</h2>
          <form onSubmit={signIn.onSubmit}>
            <label>
              Email <input name="email" type="email" autoComplete="username" required />
            </label>
            <label>
              Password <input name="password" type="password" autoComplete="current-password" required />
            </label>
            <button type="submit" disabled={signIn.busy}>
              Sign in
            </button>
          </form>
          {signIn.message && <p role="alert">{signIn.message}</p>}
          <p>
            <a href="/sign-up">Create an account</a> · <a href="/forgot-password">Forgot password?</a>
          </p>
        </section>
      )}
    </>
  );
}

function SignedIn({ session, onSignedOut }: { session: Session; onSignedOut: () => void }) {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const load = useCallback(() => {
    auth.listOrganizations().then(setOrgs, () => setOrgs([]));
  }, []);
  useEffect(load, [load]);

  const create = useSubmit(async (form) => {
    const name = field(form, "name");
    const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${Date.now().toString(36)}`;
    await apiPost("/api/auth/organization/create", { name, slug });
    load();
    return `Created ${name}.`;
  });

  return (
    <section>
      <p>
        Signed in as {session.user.email}{" "}
        <button
          onClick={async () => {
            await auth.signOut().catch(() => undefined);
            onSignedOut();
          }}
        >
          Sign out
        </button>
      </p>
      <h2>Your organizations</h2>
      <ul>
        {orgs.map((org) => (
          <li key={org.id}>{org.name}</li>
        ))}
      </ul>
      <form onSubmit={create.onSubmit}>
        <label>
          New organization <input name="name" required minLength={2} />
        </label>
        <button type="submit" disabled={create.busy}>
          Create
        </button>
      </form>
      {create.message && <p role="status">{create.message}</p>}
    </section>
  );
}

function SignUp() {
  const { message, busy, onSubmit } = useSubmit(async (form) => {
    await apiPost("/api/auth/sign-up/email", {
      name: field(form, "name"),
      email: field(form, "email"),
      password: field(form, "password"),
      callbackURL: `${window.location.origin}/?verified=1`,
    });
    return "Check your inbox for the verification link.";
  });
  return (
    <section>
      <h2>Create an account</h2>
      <form onSubmit={onSubmit}>
        <label>
          Name <input name="name" required autoComplete="name" />
        </label>
        <label>
          Email <input name="email" type="email" required autoComplete="email" />
        </label>
        <label>
          Password <input name="password" type="password" required minLength={8} autoComplete="new-password" />
        </label>
        <button type="submit" disabled={busy}>
          Sign up
        </button>
      </form>
      {message && <p role="status">{message}</p>}
      <p>
        <a href="/">Back to sign in</a>
      </p>
    </section>
  );
}

function ForgotPassword() {
  const { message, busy, onSubmit } = useSubmit(async (form) => {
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
}

function ResetPassword({ token, error }: { token: string | null; error: string | null }) {
  const { message, busy, onSubmit } = useSubmit(async (form) => {
    await apiPost("/api/auth/reset-password", { token, newPassword: field(form, "password") });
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
        <a href="/">Sign in</a>
      </p>
    </section>
  );
}
