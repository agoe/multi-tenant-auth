import { useEffect, useState } from "react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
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
  can,
  customers,
  organizationPermissions,
  platformRoleOf,
  type Customer,
  type Organization,
  type Permission,
} from "@saas/api-client";
import { CustomerForm, CustomerList, describeError } from "./customers.tsx";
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
    // A UI hint for what to offer; Spring still authorizes every request.
    const permissions: Permission = organization ? await organizationPermissions(organization.id).catch(() => ({})) : {};
    return { session, organizations, organization, permissions };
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
          <OrganizationNav slug={organization.slug} permissions={orgRoute.useLoaderData().permissions} />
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

function OrganizationNav({ slug, permissions }: { slug: string; permissions: Permission }) {
  return (
    <nav aria-label="Pages">
      <Link to="/o/$slug" params={{ slug }} activeOptions={{ exact: true }}>
        Overview
      </Link>
      {can(permissions, "customer", "read") && (
        <>
          {" · "}
          <Link to="/o/$slug/customers" params={{ slug }}>
            Customers
          </Link>
        </>
      )}
    </nav>
  );
}

const customersRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/customers",
  validateSearch: (search: Record<string, unknown>): { q?: string } =>
    typeof search.q === "string" && search.q.trim() ? { q: search.q.trim().slice(0, 100) } : {},
  loaderDeps: ({ search }) => ({ q: search.q ?? "" }),
  loader: async ({ deps, parentMatchPromise }) => {
    const { organization } = (await parentMatchPromise).loaderData!;
    if (!organization) return { list: { error: "" } as const };
    const list = await customers(organization.id)
      .list(deps.q)
      .catch((e: unknown) => ({ error: describeError(e) }));
    return { list };
  },
  component: CustomersPage,
});

function CustomersPage() {
  const { organization, permissions } = orgRoute.useLoaderData();
  const { list } = customersRoute.useLoaderData();
  const { q } = customersRoute.useSearch();
  const navigate = useNavigate();
  if (!organization) return null;
  const slug = organization.slug;
  return (
    <CustomerList
      key={q ?? ""}
      organization={organization}
      permissions={permissions}
      list={list}
      query={q ?? ""}
      onSearch={(query) => void navigate({ to: "/o/$slug/customers", params: { slug }, search: query ? { q: query } : {} })}
      onOpen={(c) => void navigate({ to: "/o/$slug/customers/$customerId", params: { slug, customerId: c.id } })}
      onNew={() => void navigate({ to: "/o/$slug/customers/new", params: { slug } })}
    />
  );
}

const newCustomerRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/customers/new",
  component: NewCustomerPage,
});

function NewCustomerPage() {
  const { organization, permissions } = orgRoute.useLoaderData();
  const navigate = useNavigate();
  if (!organization) return null;
  const slug = organization.slug;
  if (!can(permissions, "customer", "create")) {
    return <p>You are not allowed to create customers in {organization.name}.</p>;
  }
  return (
    <CustomerForm
      organization={organization}
      permissions={permissions}
      onSaved={(c) => void navigate({ to: "/o/$slug/customers/$customerId", params: { slug, customerId: c.id }, replace: true })}
      onDeleted={() => undefined}
      onCancel={() => void navigate({ to: "/o/$slug/customers", params: { slug } })}
      onReload={() => undefined}
    />
  );
}

const customerRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/customers/$customerId",
  loader: async ({ params, parentMatchPromise }) => {
    const { organization } = (await parentMatchPromise).loaderData!;
    if (!organization) return { customer: null, error: "" };
    try {
      return { customer: await customers(organization.id).get(params.customerId), error: "" };
    } catch (e) {
      return { customer: null as Customer | null, error: describeError(e) };
    }
  },
  component: CustomerPage,
});

function CustomerPage() {
  const { organization, permissions } = orgRoute.useLoaderData();
  const { customer, error } = customerRoute.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  if (!organization) return null;
  const slug = organization.slug;
  const back = () => void navigate({ to: "/o/$slug/customers", params: { slug } });
  if (!customer) {
    return (
      <section>
        <p role="alert">{error}</p>
        <button type="button" onClick={back}>
          Back to the list
        </button>
      </section>
    );
  }
  return (
    <>
      <CustomerForm
        // A new key after a reload or save resets the form to the loaded customer.
        key={`${customer.id}:${customer.version}`}
        organization={organization}
        permissions={permissions}
        customer={customer}
        onSaved={() => {
          setSaved(true);
          void router.invalidate();
        }}
        onDeleted={back}
        onCancel={back}
        onReload={() => {
          setSaved(false);
          void router.invalidate();
        }}
      />
      {saved && <p role="status">Saved.</p>}
    </>
  );
}

const routeTree = rootRoute.addChildren([
  indexRoute,
  orgRoute.addChildren([orgHomeRoute, customersRoute, newCustomerRoute, customerRoute]),
]);

export const router = createRouter({ routeTree, defaultPreloadStaleTime: 0 });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
