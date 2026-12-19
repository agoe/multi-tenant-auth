// Projects: the list (search and paging in the URL) and the project sheet (customer, status,
// budget as German money, labels as a grouped multi-select). As for customers, permissions only
// decide what the page offers; Spring authorizes every request.
import { useState, type ReactNode } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { can, projects as projectApi, type Customer, type Organization, type Permission, type Project, type ProjectStatus } from "@saas/api-client";
import {
  Alert,
  applyServerErrors,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  ErrorSummary,
  FieldIdPrefix,
  formatMoney,
  MoneyField,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
  ConflictAlert,
  FormSection,
  useFollowLoaded,
  useSheetForm,
  Wide,
} from "@saas/ui";
import { labelOptions } from "./catalogue.ts";
import { describeError, describeFieldError, staleVersionOf } from "./errors.ts";

const STATUS_LABEL: Record<ProjectStatus, string> = { active: "Active", archived: "Archived" };
const statusOptions = (Object.keys(STATUS_LABEL) as ProjectStatus[]).map((value) => ({ value, label: STATUS_LABEL[value] }));

/** Projects as a table: name (a link from `onOpen`), status and budget. */
export function ProjectTable({ caption, projects, total, onOpen }: { caption: string; projects: Project[]; total: number; onOpen: (p: Project) => ReactNode }) {
  return (
    <div>
      <table className="table table-zebra" aria-label={caption}>
        <thead>
          <tr>
            <th scope="col">Project</th>
            <th scope="col">Status</th>
            <th scope="col" className="text-end">
              Budget
            </th>
          </tr>
        </thead>
        <tbody>
          {projects.map((p) => (
            <tr key={p.id}>
              <td>{onOpen(p)}</td>
              <td>
                <Badge tone={p.status === "active" ? "success" : "neutral"}>{STATUS_LABEL[p.status]}</Badge>
              </td>
              <td className="text-end tabular-nums">{p.budget ? `${formatMoney(p.budget)} €` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {total > projects.length && (
        <p className="mt-2 text-sm">
          Showing {projects.length} of {total}. Search to narrow the list.
        </p>
      )}
    </div>
  );
}

export function ProjectList({
  permissions,
  list,
  query,
  page,
  pageSize,
  onSearch,
  onPage,
  onOpen,
  onNew,
  onRetry,
}: {
  permissions: Permission;
  list: { items: Project[]; total: number } | { error: string };
  query: string;
  page: number;
  pageSize: number;
  onSearch: (q: string) => void;
  onPage: (page: number) => void;
  onOpen: (project: Project) => ReactNode;
  onNew: () => void;
  onRetry: () => void;
}) {
  const [q, setQ] = useState(query);
  const pages = "error" in list ? 1 : Math.max(1, Math.ceil(list.total / pageSize));
  return (
    <section>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <form
          role="search"
          aria-label="Search projects"
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onSearch(q.trim());
          }}
        >
          <label className="fieldset">
            <span className="fieldset-legend">Search projects by name</span>
            <input className="input" type="search" name="q" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
          </label>
          <Button type="submit" icon="search">Search</Button>
        </form>
        {can(permissions, "project", "create") && (
          <Button variant="primary" icon="add" onClick={onNew}>
            New project
          </Button>
        )}
      </div>
      {"error" in list ? (
        <ErrorState title={list.error} onRetry={onRetry} />
      ) : list.items.length === 0 ? (
        <EmptyState title={query ? "No project matches." : "No projects yet."} />
      ) : (
        <>
          <ProjectTable caption="Projects" projects={list.items} total={list.items.length} onOpen={onOpen} />
          <nav aria-label="Pagination" className="mt-2 flex items-center gap-2">
            <Button size="sm" disabled={page === 0} onClick={() => onPage(page - 1)}>
              Previous
            </Button>
            <span>
              Page {page + 1} of {pages} ({list.total} total)
            </span>
            <Button size="sm" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>
              Next
            </Button>
          </nav>
        </>
      )}
    </section>
  );
}

// --- Sheet ---------------------------------------------------------------------------------------

const projectSchema = z.object({
  customerId: z.string(),
  name: z.string().trim().min(1, "Required.").max(200, "Too long."),
  description: z.string().trim().max(2000, "Too long."),
  status: z.enum(["active", "archived"]),
  // MoneyField keeps "" (none), a decimal string ("1234.50"), or the text it could not read.
  budget: z.string().refine((v) => v === "" || /^[0-9]{1,12}(\.[0-9]{1,2})?$/.test(v), "Not a valid amount."),
  labels: z.array(z.string()).max(10, "Too many entries."),
});
type ProjectValues = z.infer<typeof projectSchema>;

const LABELS: Record<string, string> = {
  customerId: "Customer",
  name: "Name",
  description: "Description",
  status: "Status",
  budget: "Budget",
  labels: "Labels",
};

/**
 * Create (project undefined) or view/edit one project, in a side sheet. On a customer sheet it
 * stacks over it. `customer` is the project's customer when the user may read customers;
 * `customerChoices` lets a new project pick one.
 */
export function ProjectSheet({
  organization,
  permissions,
  project,
  customer,
  customerChoices,
  path,
  onClose,
  onSaved,
  onDeleted,
  onReload,
  onOpenCustomer,
}: {
  organization: Organization;
  permissions: Permission;
  project?: Project;
  customer: Customer | null;
  customerChoices?: Customer[];
  path: string;
  onClose: () => void;
  onSaved: (project: Project, created: boolean) => void;
  onDeleted: () => void;
  onReload: () => void;
  onOpenCustomer?: (customer: Customer) => ReactNode;
}) {
  const api = projectApi(organization.code);
  const toast = useToast();
  const editable = project ? can(permissions, "project", "update") : can(permissions, "project", "create");
  const deletable = project !== undefined && can(permissions, "project", "delete");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const chooseCustomer = !project && !customer;

  const valuesOf = (): ProjectValues => ({
    customerId: project?.customerId ?? customer?.id ?? "",
    name: project?.name ?? "",
    description: project?.description ?? "",
    status: project?.status ?? "active",
    budget: project?.budget ?? "",
    labels: project?.labels ?? [],
  });
  const form = useForm<ProjectValues>({
    resolver: zodResolver(projectSchema.refine((v) => !chooseCustomer || v.customerId !== "", { path: ["customerId"], message: "Required." })),
    defaultValues: valuesOf(),
    mode: "onSubmit",
    shouldFocusError: false, // the error summary takes the focus
    reValidateMode: "onChange",
  });
  const { isDirty, submitCount, errors } = form.formState;
  const sheet = useSheetForm({
    form,
    path,
    describeError: (e) => describeError(e, "project"),
    applyFieldErrors: (e) => applyServerErrors(form, e, describeFieldError),
    conflictOf: staleVersionOf,
  });
  const reload = useFollowLoaded(form, project?.version, valuesOf, onReload);

  const save = (overwriteVersion?: string) =>
    sheet.submit(
      async (v, overwrite) => {
        const input = {
          name: v.name.trim(),
          description: v.description.trim() || null,
          status: v.status,
          budget: v.budget || null,
          labels: v.labels,
        };
        const saved = project
          ? await api.update(project.id, { ...input, version: overwrite ?? project.version })
          : await api.create({ ...input, customerId: v.customerId });
        return () => {
          toast("success", "Saved.");
          onSaved(saved, !project);
        };
      },
      // Creating moves to the new project's URL.
      { leaves: !project, overwriteVersion },
    );

  const remove = async () => {
    if (!project) return;
    await sheet.run(
      async () => {
        await api.remove(project.id, project.version);
        return () => {
          toast("success", `Deleted ${project.name}.`);
          onDeleted();
        };
      },
      { leaves: true }, // closing after a delete must not ask
    );
    setConfirmDelete(false);
  };

  return (
    <Dialog
      variant="sheet"
      title={project ? project.name : "New project"}
      onRequestClose={onClose}
      footer={
        <>
          {deletable && (
            <Button variant="danger" icon="delete" className="me-auto" onClick={() => setConfirmDelete(true)}>
              Delete project
            </Button>
          )}
          {editable && (
            <Button variant="ghost" icon="undo" disabled={!isDirty}
              onClick={() => {
                // The button disables itself: move the focus into the form, not to the page.
                form.reset();
                requestAnimationFrame(() => form.setFocus("name"));
              }}
            >
              Undo changes
            </Button>
          )}
          <Button onClick={onClose}>{editable ? "Cancel" : "Close"}</Button>
          {editable && (
            <Button variant="primary" busy={sheet.busy} disabled={sheet.conflict !== null || (chooseCustomer && !customerChoices?.length)} onClick={() => void save()}>
              {project ? "Save" : "Create"}
            </Button>
          )}
        </>
      }
    >
      {customer && (
        <p className="mb-4">
          Customer: {onOpenCustomer ? onOpenCustomer(customer) : customer.name}
        </p>
      )}
      {project && !editable && (
        <div className="mb-4">
          <Alert tone="info">Read-only: you can view this project, but not change it.</Alert>
        </div>
      )}
      {chooseCustomer && !customerChoices?.length && (
        <div className="mb-4">
          <Alert tone="info">Open a customer to create a project for it.</Alert>
        </div>
      )}
      {sheet.error && (
        <div className="mb-4">
          <Alert tone="error">{sheet.error}</Alert>
        </div>
      )}
      {sheet.conflict && <ConflictAlert thing="project" busy={sheet.busy} onOverwrite={() => void save(sheet.conflict!)} onReload={() => { sheet.clearConflict(); reload(); }} />}
      <FormProvider {...form}>
        <FieldIdPrefix value="project">
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <ErrorSummary errors={errors} submitCount={submitCount} labels={LABELS} />
          <fieldset disabled={!editable} className="flex flex-col gap-4">
            <FormSection title="Project">
              {chooseCustomer && customerChoices && customerChoices.length > 0 && (
                <Wide>
                  <SelectField<ProjectValues> name="customerId" label="Customer" options={customerChoices.map((c) => ({ value: c.id, label: c.name }))} placeholder="Choose a customer" />
                </Wide>
              )}
              <Wide>
                <TextField<ProjectValues> name="name" label="Name" autoComplete="off" />
              </Wide>
              <Wide>
                <TextAreaField<ProjectValues> name="description" label="Description" />
              </Wide>
            </FormSection>
            <FormSection title="Planning">
              <SelectField<ProjectValues> name="status" label="Status" options={statusOptions} />
              <MoneyField<ProjectValues> name="budget" label="Budget (€)" hint="German format, e.g. 12.500,00" />
              <Wide>
                <SelectField<ProjectValues> name="labels" label="Labels" options={labelOptions} placeholder="Add labels" multiple />
              </Wide>
            </FormSection>
          </fieldset>
          <button type="submit" hidden tabIndex={-1} />
        </form>
        </FieldIdPrefix>
      </FormProvider>
      {confirmDelete && project && (
        <ConfirmDialog title={`Delete ${project.name}?`} confirmLabel="Yes, delete" cancelLabel="Keep it" danger busy={sheet.busy} onConfirm={() => void remove()} onCancel={() => setConfirmDelete(false)}>
          <p>The project is deleted for everyone in {organization.name}.</p>
        </ConfirmDialog>
      )}
      {sheet.guardDialog}
    </Dialog>
  );
}
