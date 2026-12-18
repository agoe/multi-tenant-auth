import { useEffect, useState } from "react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import {
  accessibleOrganizations,
  accountOrigin,
  ApiError,
  apiGet,
  auth,
  platformRoleOf,
  type Organization,
} from "@saas/api-client";
import { lastOrganization, OrganizationPicker, OrganizationSwitcher, PlatformBadge, SignInForm } from "@saas/ui";

/**
 * Demo app routes (TanStack Router, code-based). The organization is always in the URL as its
 * slug, /o/$slug/...; the slug is resolved to the organization ID from the organizations the user
 * can open, and the API is called with that ID. Spring authorizes every request on its own.
 * Deliberately unstyled until the UI library is chosen (P5).
 */

const rootRoute = createRootRoute({
  component: () => (
    <main>
      <h1>Demo: customers and projects</h1>
      <Outlet />
    </main>
  ),
});

/** Only same-app paths are followed after sign-in. */
const safeRedirect = (value: unknown) => (typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : undefined);

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const target = safeRedirect(search.redirect);
    return target ? { redirect: target } : {};
  },
  loader: async () => {
    const session = await auth.getSession().catch(() => null);
    if (!session) return { session: null, organizations: [] as Organization[] };
    return { session, organizations: await accessibleOrganizations(session) };
  },
  component: Home,
});

function Home() {
  const { session, organizations } = indexRoute.useLoaderData();
  const { redirect: target } = indexRoute.useSearch();
  const navigate = useNavigate();
  const router = useRouter();

  // Exactly one organization (and no superuser role): open it directly.
  const only = session && platformRoleOf(session) === "user" && organizations.length === 1 ? organizations[0] : undefined;
  useEffect(() => {
    if (only) void navigate({ to: "/o/$slug", params: { slug: only.slug }, replace: true });
  }, [only, navigate]);

  if (!session) {
    const account = accountOrigin();
    return (
      <>
        <SignInForm
          onSignIn={async (email, password) => {
            await auth.signIn(email, password);
            if (target) await router.history.push(target);
            else await router.invalidate();
          }}
        />
        <p>
          <a href={`${account}/forgot-password`}>Forgot password?</a> · New here? Accounts are created from an invitation.
        </p>
      </>
    );
  }
  if (only) return <p>Opening {only.name}…</p>;
  return (
    <>
      <UserBar email={session.user.email} />
      <OrganizationPicker
        organizations={organizations}
        platformRole={platformRoleOf(session)}
        onSelect={(org) => void navigate({ to: "/o/$slug", params: { slug: org.slug } })}
      />
    </>
  );
}

function UserBar({ email }: { email: string }) {
  const router = useRouter();
  const navigate = useNavigate();
  return (
    <p>
      Signed in as {email}{" "}
      <button
        type="button"
        onClick={async () => {
          await auth.signOut().catch(() => undefined);
          await navigate({ to: "/" });
          await router.invalidate();
        }}
      >
        Sign out
      </button>
    </p>
  );
}

const orgRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/o/$slug",
  loader: async ({ params, location }) => {
    const session = await auth.getSession().catch(() => null);
    if (!session) throw redirect({ to: "/", search: { redirect: location.href } });
    const organizations = await accessibleOrganizations(session);
    const organization = organizations.find((o) => o.slug === params.slug) ?? null;
    if (organization) lastOrganization.set(organization.slug);
    return { session, organizations, organization };
  },
  component: OrganizationLayout,
});

function OrganizationLayout() {
  const { session, organizations, organization } = orgRoute.useLoaderData();
  const navigate = useNavigate();
  const role = platformRoleOf(session);
  return (
    <>
      <UserBar email={session.user.email} />
      <PlatformBadge role={role} />
      {organization ? (
        <>
          <OrganizationSwitcher
            current={organization}
            organizations={organizations}
            onSelect={(org) => void navigate({ to: "/o/$slug", params: { slug: org.slug } })}
          />
          <h2>{organization.name}</h2>
          <Outlet />
        </>
      ) : (
        <section>
          <h2>No access</h2>
          <p role="alert">This organization does not exist, or you are not a member.</p>
          <p>
            <button type="button" onClick={() => void navigate({ to: "/" })}>
              Choose an organization
            </button>
          </p>
        </section>
      )}
    </>
  );
}

const orgHomeRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/",
  component: OrganizationHome,
});

function OrganizationHome() {
  const { organization } = orgRoute.useLoaderData();
  const [result, setResult] = useState<string>("");
  if (!organization) return null;
  async function ping() {
    try {
      const body = await apiGet<{ pong: boolean }>(`/api/organizations/${encodeURIComponent(organization!.id)}/ping`);
      setResult(body.pong ? "pong" : "unexpected answer");
    } catch (e) {
      setResult(e instanceof ApiError ? `${e.status} ${e.reason}` : "failed");
    }
  }
  return (
    <section>
      <button type="button" onClick={ping}>
        Ping
      </button>{" "}
      <output>{result}</output>
    </section>
  );
}

const routeTree = rootRoute.addChildren([indexRoute, orgRoute.addChildren([orgHomeRoute])]);

export const router = createRouter({ routeTree, defaultPreloadStaleTime: 0 });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
