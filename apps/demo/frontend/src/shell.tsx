// The application shell: top bar (app name, organization switcher, user), permission-aware
// navigation, breadcrumbs and page header. Looks come from theme tokens only.
import type { ReactNode } from "react";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { auth, can, platformRoleOf, type Organization, type Permission, type Session } from "@saas/api-client";
import { Icon, OrganizationSwitcher, PlatformBadge } from "@saas/ui";

export function TopBar({ session, children }: { session: Session | null; children?: ReactNode }) {
  return (
    <header className="navbar flex-wrap bg-primary text-primary-content shadow-sm gap-x-4 gap-y-1 px-4">
      <div className="flex-1 flex items-center gap-4">
        <Link to="/" className="text-lg font-semibold">
          Demo
        </Link>
        {children}
      </div>
      {session && (
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <PlatformBadge role={platformRoleOf(session)} />
          <UserBar email={session.user.email} />
        </div>
      )}
    </header>
  );
}

export function UserBar({ email }: { email: string }) {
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
          await navigate({ to: "/" });
          await router.invalidate();
        }}
      >
        <Icon name="signOut" /> Sign out
      </button>
    </p>
  );
}

export function OrganizationBar({
  organization,
  organizations,
}: {
  organization: Organization;
  organizations: Organization[];
}) {
  const navigate = useNavigate();
  return (
    <OrganizationSwitcher
      current={organization}
      organizations={organizations}
      onSelect={(org) => void navigate({ to: "/o/$slug", params: { slug: org.slug } })}
    />
  );
}

/** Pages the user may open here; the server still authorizes every request. */
export function OrganizationNav({ slug, permissions }: { slug: string; permissions: Permission }) {
  const item = "inline-flex items-center gap-1.5 rounded-field px-3 py-2 hover:bg-base-200 [&.active]:bg-primary/10 [&.active]:text-primary [&.active]:font-semibold";
  return (
    <nav aria-label="Pages" className="flex flex-wrap gap-1 border-b border-base-300 px-4 py-1 bg-base-100">
      <Link to="/o/$slug" params={{ slug }} activeOptions={{ exact: true }} className={item}>
        <Icon name="overview" /> Overview
      </Link>
      {can(permissions, "customer", "read") && (
        <Link to="/o/$slug/customers" params={{ slug }} className={item}>
          <Icon name="customers" /> Customers
        </Link>
      )}
      {can(permissions, "project", "read") && (
        <Link to="/o/$slug/projects" params={{ slug }} className={item}>
          <Icon name="projects" /> Projects
        </Link>
      )}
    </nav>
  );
}

export interface Crumb {
  label: string;
  /** The organization whose home page the crumb links to. Absent: the current page. */
  organizationSlug?: string;
}

/** Page title with breadcrumbs above and actions on the right. */
export function PageHeader({ title, crumbs = [], actions }: { title: string; crumbs?: Crumb[]; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
      <div>
        {crumbs.length > 0 && (
          <nav aria-label="Breadcrumbs" className="breadcrumbs overflow-visible text-sm">
            <ul>
              {crumbs.map((c) => (
                <li key={c.label}>
                  {c.organizationSlug ? (
                    <Link to="/o/$slug" params={{ slug: c.organizationSlug }}>
                      {c.label}
                    </Link>
                  ) : (
                    <span aria-current="page">{c.label}</span>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        )}
        <h2 className="text-2xl font-semibold">{title}</h2>
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}
