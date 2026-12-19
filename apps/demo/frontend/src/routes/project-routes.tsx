// Project routes: the list and the project sheet.
import { createRoute, Link, Outlet, redirect, useNavigate, useRouter } from "@tanstack/react-router";
import { can, customers, projects, type Customer, type Project } from "@saas/api-client";
import { Alert, Dialog } from "@saas/ui";
import { ProjectList, ProjectSheet } from "../projects.tsx";
import { describeError } from "../errors.ts";
import { PageHeader } from "../shell.tsx";
import { NoticeBanner, isNotFound, orgRoute, useOrganization, useRefresh, validateNotice, type Notice } from "./organization.tsx";
import { validateQuery } from "./customer-routes.tsx";

// --- Projects ------------------------------------------------------------------------------------

const PROJECT_PAGE_SIZE = 20;

export const projectsRoute = createRoute({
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

export const newProjectRoute = createRoute({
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

export const projectRoute = createRoute({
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
      key={project.id}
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
