import { useState, type FormEvent } from "react";
import { ApiError, type Organization, type PlatformRole } from "@saas/api-client";

/**
 * React pieces every app shares, deliberately unstyled until the UI library is chosen (P5).
 * They know nothing about the router: navigation is the app's callback.
 */

/** The sign-in form each app shows for the shared session. */
/** email: a fixed address (an invitation's); the field is then read-only and not autofilled. */
export function SignInForm({
  onSignIn,
  email,
}: {
  onSignIn: (email: string, password: string) => Promise<void>;
  email?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await onSignIn(String(form.get("email")), String(form.get("password")));
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? "Please verify your email address first."
          : e instanceof ApiError && e.status === 429
            ? "Too many attempts. Wait a few seconds and try again."
            : "Sign-in failed.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2>Sign in</h2>
      <form onSubmit={submit}>
        <label>
          Email{" "}
          {email === undefined ? (
            <input name="email" type="email" autoComplete="username" required />
          ) : (
            <input name="email" type="email" autoComplete="off" value={email} readOnly required />
          )}
        </label>
        <label>
          Password <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <button type="submit" disabled={busy}>
          Sign in
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

const LAST_ORG_KEY = "saas.lastOrganization";

/** The last organization opened in this app: a hint for the picker, never used for authorization. */
export const lastOrganization = {
  get: () => localStorage.getItem(LAST_ORG_KEY),
  set: (slug: string) => localStorage.setItem(LAST_ORG_KEY, slug),
};

/** Choose an organization; the last one used is marked. */
export function OrganizationPicker({
  organizations,
  onSelect,
  platformRole,
}: {
  organizations: Organization[];
  onSelect: (org: Organization) => void;
  platformRole: PlatformRole;
}) {
  const last = lastOrganization.get();
  if (organizations.length === 0) {
    return <p>You are not a member of any organization yet. Ask an owner for an invitation.</p>;
  }
  return (
    <section>
      <h2>Choose an organization</h2>
      {platformRole !== "user" && <p>As {platformRole} you can open every organization.</p>}
      <ul aria-label="Organizations">
        {organizations.map((org) => (
          <li key={org.id}>
            <button type="button" onClick={() => onSelect(org)}>
              {org.name}
            </button>{" "}
            <small>
              {org.code} · {org.slug}
            </small>
            {org.slug === last && <small> (last used)</small>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Header switcher between the organizations the user can open. */
export function OrganizationSwitcher({
  current,
  organizations,
  onSelect,
}: {
  current: Organization;
  organizations: Organization[];
  onSelect: (org: Organization) => void;
}) {
  return (
    <label>
      Organization{" "}
      <select
        value={current.slug}
        onChange={(e) => {
          const org = organizations.find((o) => o.slug === e.target.value);
          if (org) onSelect(org);
        }}
      >
        {organizations.map((org) => (
          <option key={org.id} value={org.slug}>
            {org.name} ({org.code})
          </option>
        ))}
      </select>
    </label>
  );
}

export function PlatformBadge({ role }: { role: PlatformRole }) {
  if (role === "user") return null;
  return <strong data-testid="platform-role">{role === "superadmin" ? "Superadmin" : "Superviewer (read-only)"}</strong>;
}
