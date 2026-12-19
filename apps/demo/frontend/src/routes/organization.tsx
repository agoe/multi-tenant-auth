// The organization layout (/o/$slug): top bar, navigation, and the helpers its pages share.
import { useState } from "react";
import { createRoute, Link, Outlet, redirect, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { ApiError, apiGet, auth, can, customers, projects, start } from "@saas/api-client";
import { Alert, Button, lastOrganization } from "@saas/ui";
import { OrganizationBar, OrganizationNav, PageHeader, TopBar } from "../shell.tsx";
import { rootRoute } from "./root.tsx";

export const orgRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/o/$slug",
  loader: async ({ params, location }) => {
    // One call: session, organizations, and role and permissions here (a UI hint; Spring still
    // authorizes every request).
    const started = await start(params.slug);
    if (!started) throw redirect({ to: "/", search: { redirect: location.href } });
    const { session, organizations, organization, permissions } = started;
    if (organization) lastOrganization.set(organization.slug);
    return { session, organizations, organization, permissions };
  },
  component: OrganizationLayout,
});

function OrganizationLayout() {
  const { session, organizations, organization, permissions } = orgRoute.useLoaderData();
  const navigate = useNavigate();
  return (
    <>
      <TopBar session={session}>{organization && <OrganizationBar organization={organization} organizations={organizations} />}</TopBar>
      {organization && <OrganizationNav slug={organization.slug} permissions={permissions} />}
      <main className="mx-auto max-w-6xl p-4 sm:p-6">
        {organization ? (
          <Outlet />
        ) : (
          <section className="flex flex-col gap-4">
            <h2 className="text-2xl font-semibold">No access</h2>
            <Alert tone="error">This organization does not exist, or you are not a member.</Alert>
            <div>
              <Button onClick={() => void navigate({ to: "/" })}>Choose an organization</Button>
            </div>
          </section>
        )}
      </main>
    </>
  );
}

/** The organization of an /o/$slug route; its layout renders nothing below without one. */
export const useOrganization = () => {
  const data = orgRoute.useLoaderData();
  return { ...data, organization: data.organization! };
};

/** After a write: reload the business data on screen, not the session (targeted refresh). */
export const useRefresh = () => {
  const router = useRouter();
  return () => router.invalidate({ filter: (m) => m.routeId !== orgRoute.id && m.routeId !== rootRoute.id });
};

export const orgHomeRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/",
  component: OrganizationHome,
});

function OrganizationHome() {
  const { organization, permissions } = useOrganization();
  const [result, setResult] = useState<string>("");
  async function ping() {
    try {
      const body = await apiGet<{ pong: boolean }>(`/api/organizations/${encodeURIComponent(organization.code)}/ping`);
      setResult(body.pong ? "pong" : "unexpected answer");
    } catch (e) {
      setResult(e instanceof ApiError ? `${e.status} ${e.reason}` : "failed");
    }
  }
  const card = "card bg-base-100 shadow-sm";
  return (
    <>
      <PageHeader title={organization.name} />
      <div className="grid gap-4 sm:grid-cols-3">
        {can(permissions, "customer", "read") && (
          <Link to="/o/$slug/customers" params={{ slug: organization.slug }} className={`${card} hover:shadow`}>
            <div className="card-body">
              <h3 className="card-title">Customers</h3>
              <p>Search, sort and edit the customers of {organization.name}.</p>
            </div>
          </Link>
        )}
        {can(permissions, "project", "read") && (
          <Link to="/o/$slug/projects" params={{ slug: organization.slug }} className={`${card} hover:shadow`}>
            <div className="card-body">
              <h3 className="card-title">Projects</h3>
              <p>Projects of every customer, with budget and labels.</p>
            </div>
          </Link>
        )}
        <section className={card}>
          <div className="card-body">
            <h3 className="card-title">Connection check</h3>
            <p>Calls Spring, which asks the auth service.</p>
            <div className="flex items-center gap-2">
              <Button onClick={ping}>Ping</Button>
              <output className="font-mono">{result}</output>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}

// --- Notices: a deeper link did not resolve and the page fell back to this level --------------

export type Notice = "project_not_found" | "customer_not_found";
export const validateNotice = (search: Record<string, unknown>): { notice?: Notice } =>
  search.notice === "project_not_found" || search.notice === "customer_not_found" ? { notice: search.notice } : {};
export const NOTICES: Record<Notice, string> = {
  project_not_found: "That project does not exist here. Showing the nearest page that does.",
  customer_not_found: "That customer does not exist here. Showing the nearest page that does.",
};

export const NoticeBanner = ({ notice }: { notice?: Notice }) =>
  notice ? (
    <div role="status" className="alert alert-info mb-4">
      {NOTICES[notice]}
    </div>
  ) : null;

export const isNotFound = (e: unknown) => e instanceof ApiError && e.status === 404;
export const isLoading = () => useRouterState({ select: (s) => s.status === "pending" });
