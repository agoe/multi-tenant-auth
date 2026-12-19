import { useState, type FormEvent } from "react";
import { ApiError, type Organization, type PlatformRole } from "@saas/api-client";

/**
 * Session pieces every app shares: sign-in, organization picker and switcher, platform badge.
 * They know nothing about the router: navigation is the app's callback. Styled with theme tokens only.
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
    <section className="card bg-base-100 shadow-sm w-full max-w-sm">
      <div className="card-body">
        <h2 className="card-title">Sign in</h2>
        <form onSubmit={submit} className="flex flex-col gap-2">
          <label className="fieldset">
            <span className="fieldset-legend">Email</span>
            {email === undefined ? (
              <input className="input w-full" name="email" type="email" autoComplete="username" required />
            ) : (
              <input className="input w-full" name="email" type="email" autoComplete="off" value={email} readOnly required />
            )}
          </label>
          <label className="fieldset">
            <span className="fieldset-legend">Password</span>
            <input className="input w-full" name="password" type="password" autoComplete="current-password" required />
          </label>
          <button type="submit" className="btn btn-primary mt-2" disabled={busy} aria-busy={busy || undefined}>
            Sign in
          </button>
        </form>
        {error && (
          <p role="alert" className="alert alert-error mt-2">
            {error}
          </p>
        )}
      </div>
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
    return <p className="alert">You are not a member of any organization yet. Ask an owner for an invitation.</p>;
  }
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Choose an organization</h2>
      {platformRole !== "user" && <p>As {platformRole} you can open every organization.</p>}
      <ul aria-label="Organizations" className="list bg-base-100 rounded-box shadow-sm">
        {organizations.map((org) => (
          <li key={org.id} className="list-row items-center">
            <button type="button" className="btn btn-ghost justify-start" onClick={() => onSelect(org)}>
              {org.name}
            </button>
            <span className="text-sm text-base-content/80">
              {org.code} · {org.slug}
            </span>
            {org.slug === last ? <span className="badge badge-ghost">last used</span> : <span />}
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
    <label className="flex items-center gap-2">
      <span className="text-sm">Organization</span>
      <select
        className="select select-sm text-base-content"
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
  return (
    <span data-testid="platform-role" className={`badge ${role === "superadmin" ? "badge-warning" : "badge-info"}`}>
      {role === "superadmin" ? "Superadmin" : "Superviewer (read-only)"}
    </span>
  );
}
