// The organization layout (/o/$slug): top bar, navigation, and one load for its members and
// roles pages, answered from the auth service's cache (GET /api/organizations/{code}/administration).
import { createRoute, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { organizationAdministration, start, type OrganizationAdministration } from "@saas/api-client";
import { Alert, Button, lastOrganization } from "@saas/ui";
import { errorText } from "../errors.ts";
import { OrganizationBar, OrganizationNav, TopBar } from "../shell.tsx";
import { rootRoute } from "./home.tsx";

export const orgRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/o/$slug",
  loader: async ({ params }) => {
    const started = await start(params.slug).catch(() => null);
    if (!started) throw redirect({ to: "/" });
    const { session, organizations, organization } = started;
    if (!organization) return { session, organizations, organization, admin: null };
    lastOrganization.set(organization.slug);
    const admin: OrganizationAdministration | { error: string } = await organizationAdministration(organization.code).catch((e: unknown) => ({
      error: errorText(e),
    }));
    return { session, organizations, organization, admin };
  },
  component: OrganizationLayout,
});

function OrganizationLayout() {
  const { session, organizations, organization, admin } = orgRoute.useLoaderData();
  const navigate = useNavigate();
  return (
    <>
      <TopBar session={session}>{organization && <OrganizationBar organization={organization} organizations={organizations} />}</TopBar>
      {organization && <OrganizationNav slug={organization.slug} />}
      <main className="mx-auto flex max-w-5xl flex-col gap-6 p-4 sm:p-6">
        {!organization ? (
          <section className="flex flex-col gap-4">
            <h2 className="text-2xl font-semibold">No access</h2>
            <Alert tone="error">This organization does not exist, or you are not a member.</Alert>
            <div>
              <Button onClick={() => void navigate({ to: "/" })}>Choose an organization</Button>
            </div>
          </section>
        ) : admin && "error" in admin ? (
          <Alert tone="error">{admin.error}</Alert>
        ) : (
          <Outlet />
        )}
      </main>
    </>
  );
}

/** The organization of an /o/$slug page and its administration data; the layout renders pages only with both. */
export function useAdministration() {
  const data = orgRoute.useLoaderData();
  return { session: data.session, organization: data.organization!, admin: data.admin as OrganizationAdministration };
}
