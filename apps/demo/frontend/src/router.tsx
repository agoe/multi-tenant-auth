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
  accountOrigin,
  ApiError,
  apiGet,
  auth,
  can,
  customers,
  platformRoleOf,
  projects,
  start,
  type Customer,
  type Project,
  type Organization,
  type Permission,
} from "@saas/api-client";
import { CustomerForm, CustomerList, describeError } from "./customers.tsx";
import { ProjectForm, ProjectList } from "./projects.tsx";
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
    const started = await start().catch(() => null);
    if (!started) return { session: null, organizations: [] as Organization[] };
    return { session: started.session, organizations: started.organizations };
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
      const body = await apiGet<{ pong: boolean }>(`/api/organizations/${encodeURIComponent(organization!.code)}/ping`);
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
      {can(permissions, "project", "read") && (
        <>
          {" · "}
          <Link to="/o/$slug/projects" params={{ slug }}>
            Projects
          </Link>
        </>
      )}
    </nav>
  );
}

const customersRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/customers",
  validateSearch: (search: Record<string, unknown>): { q?: string } & Notice => ({
    ...(typeof search.q === "string" && search.q.trim() ? { q: search.q.trim().slice(0, 100) } : {}),
    ...validateNotice(search),
  }),
  loaderDeps: ({ search }) => ({ q: search.q ?? "" }),
  loader: async ({ deps, parentMatchPromise }) => {
    const { organization } = (await parentMatchPromise).loaderData!;
    if (!organization) return { list: { error: "" } as const };
    const list = await customers(organization.code)
      .list(deps.q)
      .catch((e: unknown) => ({ error: describeError(e) }));
    return { list };
  },
  component: CustomersPage,
});

function CustomersPage() {
  const { organization, permissions } = orgRoute.useLoaderData();
  const { list } = customersRoute.useLoaderData();
  const { q, notice } = customersRoute.useSearch();
  const navigate = useNavigate();
  if (!organization) return null;
  const slug = organization.slug;
  return (
    <>
    {notice && <p role="status">{NOTICES[notice]}</p>}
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
    </>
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

/** Set when a deeper link did not resolve and the page fell back to this level. */
type Notice = { notice?: "project_not_found" | "customer_not_found" };
const validateNotice = (search: Record<string, unknown>): Notice =>
  search.notice === "project_not_found" || search.notice === "customer_not_found" ? { notice: search.notice } : {};
const NOTICES: Record<NonNullable<Notice["notice"]>, string> = {
  project_not_found: "That project does not exist here. Showing the nearest page that does.",
  customer_not_found: "That customer does not exist here. Showing the nearest page that does.",
};

const customerRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/customers/$customerId",
  validateSearch: validateNotice,
  loader: async ({ params, parentMatchPromise }) => {
    const { organization, permissions } = (await parentMatchPromise).loaderData!;
    if (!organization) return { customer: null, error: "", projectList: null };
    let customer: Customer;
    try {
      customer = await customers(organization.code).get(params.customerId);
    } catch (e) {
      return { customer: null as Customer | null, error: describeError(e), projectList: null };
    }
    // The customer's projects, when the user may see projects.
    const projectList = can(permissions, "project", "read")
      ? await projects(organization.code)
          .list({ customerId: customer.id })
          .catch((e: unknown) => ({ error: describeError(e, "project") }))
      : null;
    return { customer: customer as Customer | null, error: "", projectList };
  },
  component: CustomerPage,
});

function CustomerPage() {
  const { organization, permissions } = orgRoute.useLoaderData();
  const { customer, error, projectList } = customerRoute.useLoaderData();
  const { notice } = customerRoute.useSearch();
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
      {notice && <p role="status">{NOTICES[notice]}</p>}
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
      {projectList && (
        <ProjectList
          title={`Projects of ${customer.name}`}
          permissions={permissions}
          list={projectList}
          query={null}
          onOpen={(p) =>
            void navigate({ to: "/o/$slug/customers/$customerId/projects/$projectId", params: { slug, customerId: customer.id, projectId: p.id } })
          }
          onNew={() => void navigate({ to: "/o/$slug/projects/new", params: { slug }, search: { customerId: customer.id } })}
        />
      )}
    </>
  );
}

// --- Projects ------------------------------------------------------------------------------------

const projectsRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/projects",
  validateSearch: (search: Record<string, unknown>): { q?: string } & Notice => ({
    ...(typeof search.q === "string" && search.q.trim() ? { q: search.q.trim().slice(0, 100) } : {}),
    ...validateNotice(search),
  }),
  loaderDeps: ({ search }) => ({ q: search.q ?? "" }),
  loader: async ({ deps, parentMatchPromise }) => {
    const { organization } = (await parentMatchPromise).loaderData!;
    if (!organization) return { list: { error: "" } as const };
    const list = await projects(organization.code)
      .list({ q: deps.q })
      .catch((e: unknown) => ({ error: describeError(e, "project") }));
    return { list };
  },
  component: ProjectsPage,
});

function ProjectsPage() {
  const { organization, permissions } = orgRoute.useLoaderData();
  const { list } = projectsRoute.useLoaderData();
  const { q, notice } = projectsRoute.useSearch();
  const navigate = useNavigate();
  if (!organization) return null;
  const slug = organization.slug;
  return (
    <>
      {notice && <p role="status">{NOTICES[notice]}</p>}
      <ProjectList
        key={q ?? ""}
        title="Projects"
        permissions={permissions}
        list={list}
        query={q ?? ""}
        onSearch={(query) => void navigate({ to: "/o/$slug/projects", params: { slug }, search: query ? { q: query } : {} })}
        onOpen={(p) => void navigate({ to: "/o/$slug/projects/$projectId", params: { slug, projectId: p.id } })}
        onNew={() => void navigate({ to: "/o/$slug/projects/new", params: { slug }, search: {} })}
      />
    </>
  );
}

const newProjectRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/projects/new",
  validateSearch: (search: Record<string, unknown>): { customerId?: string } =>
    typeof search.customerId === "string" && /^[0-9a-f]{24}$/.test(search.customerId) ? { customerId: search.customerId } : {},
  loaderDeps: ({ search }) => ({ customerId: search.customerId }),
  loader: async ({ deps, parentMatchPromise }) => {
    const { organization, permissions } = (await parentMatchPromise).loaderData!;
    if (!organization || !can(permissions, "customer", "read")) return { customer: null, choices: undefined };
    const api = customers(organization.code);
    if (deps.customerId) {
      const customer = await api.get(deps.customerId).catch(() => null);
      if (customer) return { customer: customer as Customer | null, choices: undefined };
    }
    const choices = await api
      .list("", 0, 100)
      .then((l) => l.items)
      .catch(() => [] as Customer[]);
    return { customer: null as Customer | null, choices: choices as Customer[] | undefined };
  },
  component: NewProjectPage,
});

function NewProjectPage() {
  const { organization, permissions } = orgRoute.useLoaderData();
  const { customer, choices } = newProjectRoute.useLoaderData();
  const navigate = useNavigate();
  if (!organization) return null;
  const slug = organization.slug;
  if (!can(permissions, "project", "create")) {
    return <p>You are not allowed to create projects in {organization.name}.</p>;
  }
  const back = () =>
    void (customer
      ? navigate({ to: "/o/$slug/customers/$customerId", params: { slug, customerId: customer.id } })
      : navigate({ to: "/o/$slug/projects", params: { slug } }));
  return (
    <ProjectForm
      organization={organization}
      permissions={permissions}
      customer={customer}
      customerChoices={choices}
      onSaved={(p) =>
        void navigate({ to: "/o/$slug/customers/$customerId/projects/$projectId", params: { slug, customerId: p.customerId, projectId: p.id }, replace: true })
      }
      onDeleted={() => undefined}
      onCancel={back}
      onReload={() => undefined}
    />
  );
}

/**
 * One project. Reached flat (/projects/$projectId) or nested under its customer
 * (/customers/$customerId/projects/$projectId). A nested link is checked level by level: an
 * unknown or foreign customer falls back to the customer list, a project that does not exist or
 * belongs to another customer falls back to the customer (MULTI-TENANCY.md, nested deep links).
 */
async function loadProject(
  organization: Organization | null,
  permissions: Permission,
  projectId: string,
  customerId: string | undefined,
): Promise<{ project: Project | null; customer: Customer | null; error: string; fallback: "customers" | "customer" | null }> {
  if (!organization) return { project: null, customer: null, error: "", fallback: null };
  const canCustomers = can(permissions, "customer", "read");
  let customer: Customer | null = null;
  if (customerId !== undefined && canCustomers) {
    customer = await customers(organization.code)
      .get(customerId)
      .catch(() => null);
    if (!customer) return { project: null, customer: null, error: "", fallback: "customers" };
  }
  let project: Project;
  try {
    project = await projects(organization.code).get(projectId);
  } catch (e) {
    if (customerId !== undefined && customer) return { project: null, customer, error: "", fallback: "customer" };
    return { project: null, customer: null, error: describeError(e, "project"), fallback: null };
  }
  if (customerId !== undefined && project.customerId !== customerId) {
    return customer ? { project: null, customer, error: "", fallback: "customer" } : { project: null, customer: null, error: describeError(new ApiError(404, "not_found"), "project"), fallback: null };
  }
  if (!customer && canCustomers) {
    customer = await customers(organization.code)
      .get(project.customerId)
      .catch(() => null);
  }
  return { project, customer, error: "", fallback: null };
}

const projectRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/projects/$projectId",
  loader: async ({ params, parentMatchPromise }) => {
    const { organization, permissions } = (await parentMatchPromise).loaderData!;
    return loadProject(organization, permissions, params.projectId, undefined);
  },
  component: () => <ProjectPage data={projectRoute.useLoaderData()} />,
});

const customerProjectRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/customers/$customerId/projects/$projectId",
  loader: async ({ params, parentMatchPromise }) => {
    const { organization, permissions } = (await parentMatchPromise).loaderData!;
    const data = await loadProject(organization, permissions, params.projectId, params.customerId);
    if (organization && data.fallback === "customers") {
      throw redirect({ to: "/o/$slug/customers", params: { slug: organization.slug }, search: { notice: "customer_not_found" }, replace: true });
    }
    if (organization && data.fallback === "customer" && data.customer) {
      throw redirect({
        to: "/o/$slug/customers/$customerId",
        params: { slug: organization.slug, customerId: data.customer.id },
        search: { notice: "project_not_found" },
        replace: true,
      });
    }
    return data;
  },
  component: () => <ProjectPage data={customerProjectRoute.useLoaderData()} />,
});

function ProjectPage({ data }: { data: Awaited<ReturnType<typeof loadProject>> }) {
  const { organization, permissions } = orgRoute.useLoaderData();
  const { project, customer, error } = data;
  const navigate = useNavigate();
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  if (!organization) return null;
  const slug = organization.slug;
  const back = () =>
    void (customer
      ? navigate({ to: "/o/$slug/customers/$customerId", params: { slug, customerId: customer.id } })
      : navigate({ to: "/o/$slug/projects", params: { slug } }));
  if (!project) {
    return (
      <section>
        <p role="alert">{error}</p>
        <button type="button" onClick={() => void navigate({ to: "/o/$slug/projects", params: { slug } })}>
          Back to the projects
        </button>
      </section>
    );
  }
  return (
    <>
      <ProjectForm
        key={`${project.id}:${project.version}`}
        organization={organization}
        permissions={permissions}
        project={project}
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
        onOpenCustomer={(c) => void navigate({ to: "/o/$slug/customers/$customerId", params: { slug, customerId: c.id } })}
      />
      {saved && <p role="status">Saved.</p>}
    </>
  );
}

const routeTree = rootRoute.addChildren([
  indexRoute,
  orgRoute.addChildren([
    orgHomeRoute,
    customersRoute,
    newCustomerRoute,
    customerRoute,
    customerProjectRoute,
    projectsRoute,
    newProjectRoute,
    projectRoute,
  ]),
]);

export const router = createRouter({ routeTree, defaultPreloadStaleTime: 0 });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
