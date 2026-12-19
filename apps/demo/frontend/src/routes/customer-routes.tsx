// Customer routes: the list, and customer and project sheets nested in its URL.
import { createRoute, Link, Outlet, redirect, useNavigate, useRouter } from "@tanstack/react-router";
import { ApiError, can, customers, projects, type Customer, type CustomerSort, type Project } from "@saas/api-client";
import { Alert, Dialog } from "@saas/ui";
import { CustomerList, CustomerSheet, PAGE_SIZE, type CustomerListSearch } from "../customers.tsx";
import { ProjectSheet } from "../projects.tsx";
import { describeError } from "../errors.ts";
import { PageHeader } from "../shell.tsx";
import { NOTICES, NoticeBanner, isLoading, isNotFound, orgRoute, useOrganization, useRefresh, validateNotice, type Notice } from "./organization.tsx";

// --- Customers ---------------------------------------------------------------------------------

const SORTS: CustomerSort[] = ["name", "createdAt", "industry"];
export const validateQuery = (search: Record<string, unknown>) => ({
  ...(typeof search.q === "string" && search.q.trim() ? { q: search.q.trim().slice(0, 100) } : {}),
  ...(typeof search.page === "number" && Number.isInteger(search.page) && search.page > 0 ? { page: Math.min(search.page, 10_000) } : {}),
});

export const customersRoute = createRoute({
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

export const newCustomerRoute = createRoute({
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

export const customerRoute = createRoute({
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
        // Keyed by record, not version: the sheet follows a reload without a remount.
        key={customer.id}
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
        nested={<Outlet />}
      />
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

export const customerNewProjectRoute = createRoute({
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

export const customerProjectRoute = createRoute({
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
      key={project.id}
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
