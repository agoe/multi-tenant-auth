import { useCallback, useEffect, useState, type FormEvent } from "react";
import { accountOrigin, ApiError, apiGet, auth, type Organization, type Session } from "@saas/api-client";

/**
 * P1 walking skeleton, deliberately unstyled: the demo app's own sign-in dialog, the shared
 * session, the user's organizations and the protected ping. Sign-up and recovery live in the
 * account app. The router and UI library come later (FRONTEND.md).
 */
export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    auth.getSession().then(setSession, () => setSession(null));
  }, []);
  useEffect(refresh, [refresh]);

  if (session === undefined) return <main>Loading…</main>;
  return (
    <main>
      <h1>Demo: customers and projects</h1>
      {error && <p role="alert">{error}</p>}
      {session ? (
        <SignedIn session={session} onSignedOut={refresh} onError={setError} />
      ) : (
        <SignIn onSignedIn={refresh} onError={setError} />
      )}
    </main>
  );
}

function SignIn({ onSignedIn, onError }: { onSignedIn: () => void; onError: (m: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    onError(null);
    try {
      await auth.signIn(String(form.get("email")), String(form.get("password")));
      onSignedIn();
    } catch (e) {
      onError(e instanceof ApiError && e.status === 403 ? "Please verify your email address first." : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }
  const account = accountOrigin();
  return (
    <section>
      <h2>Sign in</h2>
      <form onSubmit={submit}>
        <label>
          Email <input name="email" type="email" autoComplete="username" required />
        </label>
        <label>
          Password <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <button type="submit" disabled={busy}>
          Sign in
        </button>
      </form>
      <p>
        <a href={`${account}/sign-up`}>Create an account</a> · <a href={`${account}/forgot-password`}>Forgot password?</a>
      </p>
    </section>
  );
}

function SignedIn({
  session,
  onSignedOut,
  onError,
}: {
  session: Session;
  onSignedOut: () => void;
  onError: (m: string | null) => void;
}) {
  const [orgs, setOrgs] = useState<Organization[] | null>(null);
  const [results, setResults] = useState<Record<string, string>>({});

  useEffect(() => {
    auth.listOrganizations().then(setOrgs, () => setOrgs([]));
  }, []);

  async function ping(orgId: string) {
    try {
      const body = await apiGet<{ pong: boolean; organizationId: string }>(`/api/organizations/${encodeURIComponent(orgId)}/ping`);
      setResults((r) => ({ ...r, [orgId]: body.pong ? "pong" : "unexpected answer" }));
    } catch (e) {
      const status = e instanceof ApiError ? `${e.status} ${e.reason}` : "failed";
      setResults((r) => ({ ...r, [orgId]: status }));
      if (e instanceof ApiError && e.status === 401) onSignedOut();
    }
  }

  async function signOut() {
    try {
      await auth.signOut();
    } catch {
      onError("Sign-out failed.");
    }
    onSignedOut();
  }

  return (
    <section>
      <p>
        Signed in as {session.user.email} <button onClick={signOut}>Sign out</button>
      </p>
      <h2>Organizations</h2>
      {orgs === null ? (
        <p>Loading…</p>
      ) : orgs.length === 0 ? (
        <p>
          No organization yet. Create one in the <a href={accountOrigin()}>account app</a>.
        </p>
      ) : (
        <ul>
          {orgs.map((org) => (
            <li key={org.id}>
              {org.name} <button onClick={() => ping(org.id)}>Ping</button> <output>{results[org.id]}</output>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
