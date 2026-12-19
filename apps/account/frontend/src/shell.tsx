// The account app's shell: top bar (app name, organization switcher, user) and the navigation
// between an organization's pages. Looks come from theme tokens only.
import type { ReactNode } from "react";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { auth, platformRoleOf, type Organization, type Session } from "@saas/api-client";
import { Icon, OrganizationSwitcher, PlatformBadge } from "@saas/ui";

export function TopBar({ session, children, stay = false }: { session: Session | null; children?: ReactNode; stay?: boolean }) {
  return (
    <header className="navbar flex-wrap bg-primary text-primary-content shadow-sm gap-x-4 gap-y-1 px-4">
      <div className="flex-1 flex flex-wrap items-center gap-4">
        <Link to="/" className="text-lg font-semibold">
          Account
        </Link>
        {children}
      </div>
      {session && (
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <PlatformBadge role={platformRoleOf(session)} />
          <UserBar email={session.user.email} stay={stay} />
        </div>
      )}
    </header>
  );
}

/** stay: sign out without leaving the page (the invitation page then offers joining). */
function UserBar({ email, stay }: { email: string; stay: boolean }) {
  const router = useRouter();
  const navigate = useNavigate();
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      <span className="break-all">Signed in as {email}</span>
      <button
        type="button"
        className="btn btn-sm btn-ghost text-primary-content hover:bg-primary-content/15"
        onClick={async () => {
          await auth.signOut().catch(() => undefined);
          if (!stay) await navigate({ to: "/" });
          await router.invalidate();
        }}
      >
        <Icon name="signOut" /> Sign out
      </button>
    </p>
  );
}

export function OrganizationBar({ organization, organizations }: { organization: Organization; organizations: Organization[] }) {
  const navigate = useNavigate();
  return (
    <OrganizationSwitcher
      current={organization}
      organizations={organizations}
      onSelect={(org) => void navigate({ to: "/o/$slug/members", params: { slug: org.slug } })}
    />
  );
}

/** The pages of one organization. */
export function OrganizationNav({ slug }: { slug: string }) {
  const item = "inline-flex items-center gap-1.5 rounded-field px-3 py-2 hover:bg-base-200 [&.active]:bg-primary/10 [&.active]:text-primary [&.active]:font-semibold";
  return (
    <nav aria-label="Organization pages" className="flex flex-wrap gap-1 border-b border-base-300 px-4 py-1 bg-base-100">
      <Link to="/" className={item} activeOptions={{ exact: true }}>
        <Icon name="organization" /> All organizations
      </Link>
      <Link to="/o/$slug/members" params={{ slug }} className={item}>
        <Icon name="members" /> Members
      </Link>
      <Link to="/o/$slug/roles" params={{ slug }} className={item}>
        <Icon name="roles" /> Roles
      </Link>
    </nav>
  );
}

/** A page's title with its actions on the right. */
export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
      <h2 className="text-2xl font-semibold">{title}</h2>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}

/** A white card with a title, for lists on a page. */
export function Card({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-box border border-base-300 bg-base-100 p-5 shadow-xs sm:p-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-primary uppercase">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
