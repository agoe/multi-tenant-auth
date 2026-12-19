import { useEffect, useState } from "react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Link,
  Outlet,
  redirect,
  useNavigate,
  useRouter,
  useRouterState,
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
  type CustomerSort,
  type Organization,
  type Permission,
  type Project,
} from "@saas/api-client";
import { Alert, Button, Dialog, lastOrganization, OrganizationPicker, SignInForm, ToastProvider } from "@saas/ui";
import { CustomerList, CustomerSheet, PAGE_SIZE, type CustomerListSearch } from "./customers.tsx";
import { ProjectList, ProjectSheet } from "./projects.tsx";
import { describeError } from "./errors.ts";
import { OrganizationBar, OrganizationNav, PageHeader, TopBar } from "./shell.tsx";

/**
 * Demo app routes (TanStack Router, code-based). The organization is in the URL as its slug,
 * /o/$slug/...; the API is called with its code. Records open as side sheets over their list,
 * nested in the URL (/customers/$customerId/projects/$projectId): the deepest valid level wins,
 * an unknown or foreign ID falls back to the level above with a notice. Spring authorizes every
 * request on its own; permissions here only decide what the page offers.
 */

const rootRoute = createRootRoute({
  component: () => (
    <ToastProvider>
      <div className="min-h-screen bg-base-200">
        <Outlet />
      </div>
    </ToastProvider>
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

  return (
    <>
      <TopBar session={session} />
      <main className="mx-auto flex max-w-3xl flex-col items-center gap-4 p-6">
        {!session ? (
          <>
            <SignInForm
              onSignIn={async (email, password) => {
                await auth.signIn(email, password);
                if (target) await router.history.push(target);
                else await router.invalidate();
              }}
            />
            <p className="text-sm">
              <a className="link" href={`${accountOrigin()}/forgot-password`}>
                Forgot password?
              </a>{" "}
              · New here? Accounts are created from an invitation.
            </p>
          </>
        ) : only ? (
          <p role="status">Opening {only.name}…</p>
        ) : (
          <div className="w-full">
            <OrganizationPicker
              organizations={organizations}
              platformRole={platformRoleOf(session)}
              onSelect={(org) => void navigate({ to: "/o/$slug", params: { slug: org.slug } })}
            />
          </div>
        )}
      </main>
    </>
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
const useOrganization = () => {
  const data = orgRoute.useLoaderData();
  return { ...data, organization: data.organization! };
};

/** After a write: reload the business data on screen, not the session (targeted refresh). */
const useRefresh = () => {
  const router = useRouter();
  return () => router.invalidate({ filter: (m) => m.routeId !== orgRoute.id && m.routeId !== rootRoute.id });
};

const orgHomeRoute = createRoute({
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

type Notice = "project_not_found" | "customer_not_found";
const validateNotice = (search: Record<string, unknown>): { notice?: Notice } =>
  search.notice === "project_not_found" || search.notice === "customer_not_found" ? { notice: search.notice } : {};
const NOTICES: Record<Notice, string> = {
  project_not_found: "That project does not exist here. Showing the nearest page that does.",
  customer_not_found: "That customer does not exist here. Showing the nearest page that does.",
};

const NoticeBanner = ({ notice }: { notice?: Notice }) =>
  notice ? (
    <div role="status" className="alert alert-info mb-4">
      {NOTICES[notice]}
    </div>
  ) : null;

const isNotFound = (e: unknown) => e instanceof ApiError && e.status === 404;
const isLoading = () => useRouterState({ select: (s) => s.status === "pending" });

// --- Customers ---------------------------------------------------------------------------------

const SORTS: CustomerSort[] = ["name", "createdAt", "industry"];
const validateQuery = (search: Record<string, unknown>) => ({
  ...(typeof search.q === "string" && search.q.trim() ? { q: search.q.trim().slice(0, 100) } : {}),
  ...(typeof search.page === "number" && Number.isInteger(search.page) && search.page > 0 ? { page: Math.min(search.page, 10_000) } : {}),
});

const customersRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/customers",
  validateSearch: (search: Record<string, unknown>): CustomerListSearch & { notice?: Notice } => ({
    ...validateQuery(search),
    ...(SORTS.includes(search.sort as CustomerSort) ? { sort: search.sort as CustomerSort } : {}),
    ...(search.dir === "desc" || search.dir === "asc" ? { dir: search.dir } : {}),
    ...validateNotice(search),
  }),
  loaderDeps: ({ search }) => ({ q: search.q ?? "", page: search.page ?? 0, sort: search.sort, dir: search.dir }),
  // Returns the organization and permissions too: nested sheet loaders read them from here.
  loader: async ({ deps, parentMatchPromise }) => {
    const { organization, permissions } = (await parentMatchPromise).loaderData!;
    if (!organization) return { list: { error: "" } as const, organization, permissions };
    const list = await customers(organization.code)
      .list({ ...deps, size: PAGE_SIZE })
      .catch((e: unknown) => ({ error: describeError(e) }));
    return { list, organization, permissions };
  },
  component: CustomersPage,
});

function CustomersPage() {
  const { organization, permissions } = useOrganization();
  const { list } = customersRoute.useLoaderData();
  const search = customersRoute.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const slug = organization.slug;
  const loading = isLoading();
  return (
    <>
      <PageHeader title="Customers" crumbs={[{ label: organization.name, organizationSlug: slug }, { label: "Customers" }]} />
      {/* A missing project is reported inside its customer sheet. */}
      <NoticeBanner notice={search.notice === "customer_not_found" ? search.notice : undefined} />
      <CustomerList
        key={search.q ?? ""}
        organization={organization}
        permissions={permissions}
        list={list}
        search={search}
        loading={loading}
        onSearch={({ q, page, sort, dir }) => void navigate({ to: "/o/$slug/customers", params: { slug }, search: { q, page, sort, dir } })}
        onOpen={(c) => (
          <Link to="/o/$slug/customers/$customerId" params={{ slug, customerId: c.id }} search={(prev) => ({ ...prev, notice: undefined })} className="link">
            {c.name}
          </Link>
        )}
        onNew={() => void navigate({ to: "/o/$slug/customers/new", params: { slug }, search: (prev) => ({ ...prev, notice: undefined }) })}
        onRetry={() => void router.invalidate()}
      />
      <Outlet />
    </>
  );
}

/** Back to the customer list, keeping its search, sort and page. */
const useCloseToCustomers = () => {
  const navigate = useNavigate();
  const { organization } = useOrganization();
  return () => void navigate({ to: "/o/$slug/customers", params: { slug: organization.slug }, search: (prev) => ({ ...prev, notice: undefined }) });
};

const newCustomerRoute = createRoute({
  getParentRoute: () => customersRoute,
  path: "/new",
  component: NewCustomerPage,
});

function NewCustomerPage() {
  const { organization, permissions } = useOrganization();
  const navigate = useNavigate();
  const close = useCloseToCustomers();
  const refresh = useRefresh();
  if (!can(permissions, "customer", "create")) {
    return (
      <Dialog variant="sheet" title="New customer" onRequestClose={close}>
        <Alert tone="info">You are not allowed to create customers in {organization.name}.</Alert>
      </Dialog>
    );
  }
  return (
    <CustomerSheet
      organization={organization}
      permissions={permissions}
      projects={null}
      path={`/o/${organization.slug}/customers/new`}
      onClose={close}
      onSaved={(c) => {
        void refresh();
        void navigate({ to: "/o/$slug/customers/$customerId", params: { slug: organization.slug, customerId: c.id }, search: (prev) => prev, replace: true });
      }}
      onDeleted={close}
      onReload={() => undefined}
      onOpenProject={() => null}
      onNewProject={() => undefined}
    />
  );
}

const customerRoute = createRoute({
  getParentRoute: () => customersRoute,
  path: "/$customerId",
  loader: async ({ params, parentMatchPromise, location }) => {
    const { organization, permissions } = (await parentMatchPromise).loaderData!;
    if (!organization) return { customer: null, error: "", projects: null, organization };
    let customer: Customer;
    try {
      customer = await customers(organization.code).get(params.customerId);
    } catch (e) {
      if (isNotFound(e)) {
        throw redirect({ to: "/o/$slug/customers", params: { slug: organization.slug }, search: { ...(location.search as object), notice: "customer_not_found" }, replace: true });
      }
      return { customer: null as Customer | null, error: describeError(e), projects: null, organization };
    }
    // The customer's projects, when the user may see projects.
    const projectList = can(permissions, "project", "read")
      ? await projects(organization.code)
          .list({ customerId: customer.id })
          .catch((e: unknown) => ({ error: describeError(e, "project") }))
      : null;
    return { customer: customer as Customer | null, error: "", projects: projectList, organization };
  },
  component: CustomerPage,
});

function CustomerPage() {
  const { organization, permissions } = useOrganization();
  const { customer, error, projects: projectList } = customerRoute.useLoaderData();
  const { notice } = customersRoute.useSearch();
  const navigate = useNavigate();
  const close = useCloseToCustomers();
  const refresh = useRefresh();
  const slug = organization.slug;
  if (!customer) {
    return (
      <Dialog variant="sheet" title="Customer" onRequestClose={close}>
        <Alert tone="error">{error}</Alert>
      </Dialog>
    );
  }
  return (
    <>
      <CustomerSheet
        // A new key after a reload or save resets the form to the loaded customer.
        key={`${customer.id}:${customer.version}`}
        organization={organization}
        permissions={permissions}
        customer={customer}
        projects={projectList}
        path={`/o/${slug}/customers/${customer.id}`}
        notice={notice === "project_not_found" ? NOTICES[notice] : undefined}
        onClose={close}
        onSaved={() => void refresh()}
        onDeleted={() => {
          void refresh();
          close();
        }}
        onReload={() => void refresh()}
        onOpenProject={(p) => (
          <Link to="/o/$slug/customers/$customerId/projects/$projectId" params={{ slug, customerId: customer.id, projectId: p.id }} search={(prev) => ({ ...prev, notice: undefined })} className="link">
            {p.name}
          </Link>
        )}
        onNewProject={() => void navigate({ to: "/o/$slug/customers/$customerId/projects/new", params: { slug, customerId: customer.id }, search: (prev) => ({ ...prev, notice: undefined }) })}
      />
      <Outlet />
    </>
  );
}

/** Back to the customer sheet below a project sheet. */
const useCloseToCustomer = () => {
  const navigate = useNavigate();
  const { organization } = useOrganization();
  const { customerId } = customerRoute.useParams();
  return () => void navigate({ to: "/o/$slug/customers/$customerId", params: { slug: organization.slug, customerId }, search: (prev) => ({ ...prev, notice: undefined }) });
};

const customerNewProjectRoute = createRoute({
  getParentRoute: () => customerRoute,
  path: "/projects/new",
  component: CustomerNewProjectPage,
});

function CustomerNewProjectPage() {
  const { organization, permissions } = useOrganization();
  const { customer } = customerRoute.useLoaderData();
  const navigate = useNavigate();
  const close = useCloseToCustomer();
  const refresh = useRefresh();
  if (!customer) return null;
  return (
    <ProjectSheet
      organization={organization}
      permissions={permissions}
      customer={customer}
      path={`/o/${organization.slug}/customers/${customer.id}/projects/new`}
      onClose={close}
      onSaved={(p) => {
        void refresh();
        void navigate({
          to: "/o/$slug/customers/$customerId/projects/$projectId",
          params: { slug: organization.slug, customerId: customer.id, projectId: p.id },
          search: (prev) => prev,
          replace: true,
        });
      }}
      onDeleted={close}
      onReload={() => undefined}
    />
  );
}

const customerProjectRoute = createRoute({
  getParentRoute: () => customerRoute,
  path: "/projects/$projectId",
  loader: async ({ params, parentMatchPromise, location }) => {
    const { customer, organization } = (await parentMatchPromise).loaderData!;
    if (!organization || !customer) return { project: null as Project | null, error: "" };
    // A project that does not exist here, or belongs to another customer, falls back to the customer.
    const fallback = () =>
      redirect({
        to: "/o/$slug/customers/$customerId",
        params: { slug: organization.slug, customerId: customer.id },
        search: { ...(location.search as object), notice: "project_not_found" },
        replace: true,
      });
    try {
      const project = await projects(organization.code).get(params.projectId);
      if (project.customerId !== customer.id) throw fallback();
      return { project: project as Project | null, error: "" };
    } catch (e) {
      if (isNotFound(e)) throw fallback();
      if (!(e instanceof ApiError)) throw e;
      return { project: null as Project | null, error: describeError(e, "project") };
    }
  },
  component: CustomerProjectPage,
});

function CustomerProjectPage() {
  const { organization, permissions } = useOrganization();
  const { customer } = customerRoute.useLoaderData();
  const { project, error } = customerProjectRoute.useLoaderData();
  const close = useCloseToCustomer();
  const refresh = useRefresh();
  if (!project || !customer) {
    return (
      <Dialog variant="sheet" title="Project" onRequestClose={close}>
        <Alert tone="error">{error}</Alert>
      </Dialog>
    );
  }
  return (
    <ProjectSheet
      key={`${project.id}:${project.version}`}
      organization={organization}
      permissions={permissions}
      project={project}
      customer={customer}
      path={`/o/${organization.slug}/customers/${customer.id}/projects/${project.id}`}
      onClose={close}
      onSaved={() => void refresh()}
      onDeleted={() => {
        void refresh();
        close();
      }}
      onReload={() => void refresh()}
      onOpenCustomer={(c) => (
        // Back to the customer sheet below, keeping the list's search.
        <Link to="/o/$slug/customers/$customerId" params={{ slug: organization.slug, customerId: c.id }} search={(prev) => ({ ...prev, notice: undefined })} className="link">
          {c.name}
        </Link>
      )}
    />
  );
}

// --- Projects ------------------------------------------------------------------------------------

const PROJECT_PAGE_SIZE = 20;

const projectsRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: "/projects",
  validateSearch: (search: Record<string, unknown>): { q?: string; page?: number; notice?: Notice } => ({ ...validateQuery(search), ...validateNotice(search) }),
  loaderDeps: ({ search }) => ({ q: search.q ?? "", page: search.page ?? 0 }),
  loader: async ({ deps, parentMatchPromise }) => {
    const { organization, permissions } = (await parentMatchPromise).loaderData!;
    if (!organization) return { list: { error: "" } as const, organization, permissions };
    const list = await projects(organization.code)
      .list({ q: deps.q }, deps.page, PROJECT_PAGE_SIZE)
      .catch((e: unknown) => ({ error: describeError(e, "project") }));
    return { list, organization, permissions };
  },
  component: ProjectsPage,
});

function ProjectsPage() {
  const { organization, permissions } = useOrganization();
  const { list } = projectsRoute.useLoaderData();
  const search = projectsRoute.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const slug = organization.slug;
  return (
    <>
      <PageHeader title="Projects" crumbs={[{ label: organization.name, organizationSlug: slug }, { label: "Projects" }]} />
      <NoticeBanner notice={search.notice} />
      <ProjectList
        key={search.q ?? ""}
        permissions={permissions}
        list={list}
        query={search.q ?? ""}
        page={search.page ?? 0}
        pageSize={PROJECT_PAGE_SIZE}
        onSearch={(q) => void navigate({ to: "/o/$slug/projects", params: { slug }, search: q ? { q } : {} })}
        onPage={(page) => void navigate({ to: "/o/$slug/projects", params: { slug }, search: { q: search.q, page: page || undefined } })}
        onOpen={(p) => (
          <Link to="/o/$slug/projects/$projectId" params={{ slug, projectId: p.id }} search={(prev) => ({ ...prev, notice: undefined })} className="link">
            {p.name}
          </Link>
        )}
        onNew={() => void navigate({ to: "/o/$slug/projects/new", params: { slug }, search: (prev) => ({ ...prev, notice: undefined }) })}
        onRetry={() => void router.invalidate()}
      />
      <Outlet />
    </>
  );
}

const useCloseToProjects = () => {
  const navigate = useNavigate();
  const { organization } = useOrganization();
  return () => void navigate({ to: "/o/$slug/projects", params: { slug: organization.slug }, search: (prev) => ({ q: prev.q, page: prev.page }) });
};

const newProjectRoute = createRoute({
  getParentRoute: () => projectsRoute,
  path: "/new",
  loader: async ({ parentMatchPromise }) => {
    const { organization, permissions } = (await parentMatchPromise).loaderData!;
    if (!organization || !can(permissions, "customer", "read")) return { choices: undefined };
    const choices = await customers(organization.code)
      .list({ size: 100 })
      .then((l) => l.items)
      .catch(() => [] as Customer[]);
    return { choices: choices as Customer[] | undefined };
  },
  component: NewProjectPage,
});

function NewProjectPage() {
  const { organization, permissions } = useOrganization();
  const { choices } = newProjectRoute.useLoaderData();
  const navigate = useNavigate();
  const close = useCloseToProjects();
  const refresh = useRefresh();
  if (!can(permissions, "project", "create")) {
    return (
      <Dialog variant="sheet" title="New project" onRequestClose={close}>
        <Alert tone="info">You are not allowed to create projects in {organization.name}.</Alert>
      </Dialog>
    );
  }
  return (
    <ProjectSheet
      organization={organization}
      permissions={permissions}
      customer={null}
      customerChoices={choices}
      path={`/o/${organization.slug}/projects/new`}
      onClose={close}
      onSaved={(p) => {
        void refresh();
        void navigate({ to: "/o/$slug/projects/$projectId", params: { slug: organization.slug, projectId: p.id }, search: (prev) => prev, replace: true });
      }}
      onDeleted={close}
      onReload={() => undefined}
    />
  );
}

const projectRoute = createRoute({
  getParentRoute: () => projectsRoute,
  path: "/$projectId",
  loader: async ({ params, parentMatchPromise, location }) => {
    const { organization, permissions } = (await parentMatchPromise).loaderData!;
    if (!organization) return { project: null, customer: null, error: "" };
    let project: Project;
    try {
      project = await projects(organization.code).get(params.projectId);
    } catch (e) {
      if (isNotFound(e)) {
        throw redirect({ to: "/o/$slug/projects", params: { slug: organization.slug }, search: { ...(location.search as object), notice: "project_not_found" }, replace: true });
      }
      return { project: null as Project | null, customer: null as Customer | null, error: describeError(e, "project") };
    }
    const customer = can(permissions, "customer", "read")
      ? await customers(organization.code)
          .get(project.customerId)
          .catch(() => null)
      : null;
    return { project: project as Project | null, customer: customer as Customer | null, error: "" };
  },
  component: ProjectPage,
});

function ProjectPage() {
  const { organization, permissions } = useOrganization();
  const { project, customer, error } = projectRoute.useLoaderData();
  const close = useCloseToProjects();
  const refresh = useRefresh();
  if (!project) {
    return (
      <Dialog variant="sheet" title="Project" onRequestClose={close}>
        <Alert tone="error">{error}</Alert>
      </Dialog>
    );
  }
  const slug = organization.slug;
  return (
    <ProjectSheet
      key={`${project.id}:${project.version}`}
      organization={organization}
      permissions={permissions}
      project={project}
      customer={customer}
      path={`/o/${slug}/projects/${project.id}`}
      onClose={close}
      onSaved={() => void refresh()}
      onDeleted={() => {
        void refresh();
        close();
      }}
      onReload={() => void refresh()}
      onOpenCustomer={(c) => (
        <Link to="/o/$slug/customers/$customerId" params={{ slug, customerId: c.id }} className="link">
          {c.name}
        </Link>
      )}
    />
  );
}

/** The living component reference: in the dev build only (the production bundle leaves it out). */
const devRoutes = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/catalogue",
        component: lazyRouteComponent(() => import("./catalogue-page.tsx"), "CataloguePage"),
      }),
    ]
  : [];

const routeTree = rootRoute.addChildren([
  indexRoute,
  ...devRoutes,
  orgRoute.addChildren([
    orgHomeRoute,
    customersRoute.addChildren([newCustomerRoute, customerRoute.addChildren([customerNewProjectRoute, customerProjectRoute])]),
    projectsRoute.addChildren([newProjectRoute, projectRoute]),
  ]),
]);

export const router = createRouter({ routeTree, defaultPreloadStaleTime: 0 });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

export type { Permission };
