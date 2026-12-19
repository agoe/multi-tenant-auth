// Customers: the list (server-side search, sort and paging, all in the URL) and the customer
// sheet (tabs, contacts as a field array, industry from the catalogue, the customer's projects).
// Permissions only decide what the page offers; Spring authorizes every request on its own.
import { useState, type ReactNode } from "react";
import { FormProvider, useFieldArray, useForm, useFormContext } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { can, customers, type Customer, type CustomerSort, type Organization, type Permission, type Project } from "@saas/api-client";
import {
  Alert,
  applyServerErrors,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  ErrorSummary,
  errorCountsByTab,
  FieldIdPrefix,
  useFieldId,
  SelectField,
  Tabs,
  TextField,
  useToast,
  type Column,
  FormSection,
  Wide,
} from "@saas/ui";
import { industryOptions, labelOf } from "./catalogue.ts";
import { describeError, describeFieldError, staleVersionOf } from "./errors.ts";
import { ConflictAlert, useFollowLoaded, useLeaveGuard, useSingleFlight } from "./record-form.tsx";
import { ProjectTable } from "./projects.tsx";

// --- List ----------------------------------------------------------------------------------------

export interface CustomerListSearch {
  q?: string;
  page?: number;
  sort?: CustomerSort;
  dir?: "asc" | "desc";
}

export const PAGE_SIZE = 20;

export function CustomerList({
  organization,
  permissions,
  list,
  search,
  loading,
  onSearch,
  onOpen,
  onNew,
  onRetry,
}: {
  organization: Organization;
  permissions: Permission;
  list: { items: Customer[]; total: number } | { error: string };
  search: CustomerListSearch;
  loading: boolean;
  onSearch: (next: CustomerListSearch) => void;
  onOpen: (customer: Customer) => ReactNode;
  onNew: () => void;
  onRetry: () => void;
}) {
  const [q, setQ] = useState(search.q ?? "");
  const sort = search.sort ?? "name";
  const dir = search.dir ?? "asc";
  const columns: Column<Customer, CustomerSort>[] = [
    { key: "name", header: "Name", sortKey: "name", cell: (c) => onOpen(c) },
    { key: "email", header: "Email", cell: (c) => c.email ?? "" },
    { key: "industry", header: "Industry", sortKey: "industry", cell: (c) => labelOf(c.industry) },
    { key: "created", header: "Created", sortKey: "createdAt", cell: (c) => new Date(c.createdAt).toLocaleDateString("de-DE") },
  ];
  return (
    <section>
      {!can(permissions, "customer", "create") && !can(permissions, "customer", "update") && (
        <div className="mb-4">
          <Alert tone="info">You can view the customers of {organization.name}, but not change them.</Alert>
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <form
          role="search"
          aria-label="Search customers"
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onSearch({ ...search, q: q.trim() || undefined, page: undefined });
          }}
        >
          <label className="fieldset">
            <span className="fieldset-legend">Search by name</span>
            <input className="input" type="search" name="q" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
          </label>
          <Button type="submit">Search</Button>
        </form>
        {can(permissions, "customer", "create") && (
          <Button variant="primary" onClick={onNew}>
            New customer
          </Button>
        )}
      </div>
      {"error" in list ? (
        <ErrorState title={list.error} onRetry={onRetry} />
      ) : list.items.length === 0 ? (
        <EmptyState title={search.q ? "No customer matches." : "No customers yet."} />
      ) : (
        <DataTable
          caption="Customers"
          columns={columns}
          rows={list.items}
          total={list.total}
          page={search.page ?? 0}
          size={PAGE_SIZE}
          sort={sort}
          dir={dir}
          loading={loading}
          onSort={(key) => onSearch({ ...search, sort: key, dir: key === sort && dir === "asc" ? "desc" : "asc", page: undefined })}
          onPage={(page) => onSearch({ ...search, page: page || undefined })}
        />
      )}
    </section>
  );
}

// --- Sheet ---------------------------------------------------------------------------------------

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const optionalEmail = z
  .string()
  .trim()
  .max(254, "Too long.")
  .refine((v) => v === "" || EMAIL.test(v), "Not a valid email address.");

const customerSchema = z.object({
  name: z.string().trim().min(1, "Required.").max(200, "Too long."),
  email: optionalEmail,
  industry: z.string(),
  contacts: z
    .array(
      z.object({
        name: z.string().trim().min(1, "Required.").max(200, "Too long."),
        email: optionalEmail,
        phone: z
          .string()
          .trim()
          .refine((v) => v === "" || /^[+0-9 ()/-]{3,40}$/.test(v), "Not a valid phone number."),
      }),
    )
    .max(20, "Too many entries."),
});
type CustomerValues = z.infer<typeof customerSchema>;

const TABS = [
  { id: "general", label: "General", fields: ["name", "email", "industry"] },
  { id: "contacts", label: "Contacts", fields: ["contacts"] },
  { id: "projects", label: "Projects", fields: [] },
] as const;
type TabId = (typeof TABS)[number]["id"];

const LABELS: Record<string, string> = {
  name: "Name",
  email: "Email",
  industry: "Industry",
  contacts: "Contacts",
  "contacts.*.name": "Contact name",
  "contacts.*.email": "Contact email",
  "contacts.*.phone": "Contact phone",
};

const valuesOf = (c?: Customer): CustomerValues => ({
  name: c?.name ?? "",
  email: c?.email ?? "",
  industry: c?.industry ?? "",
  contacts: (c?.contacts ?? []).map((x) => ({ name: x.name, email: x.email ?? "", phone: x.phone ?? "" })),
});

/**
 * Create (customer undefined) or view/edit one customer, in a side sheet over the list.
 * `path` is this sheet's URL path: leaving it with unsaved edits asks first.
 */
export function CustomerSheet({
  organization,
  permissions,
  customer,
  projects,
  path,
  notice,
  onClose,
  onSaved,
  onDeleted,
  onReload,
  onOpenProject,
  onNewProject,
  nested,
}: {
  organization: Organization;
  permissions: Permission;
  customer?: Customer;
  /** The customer's projects, when the user may read projects. */
  projects: { items: Project[]; total: number } | { error: string } | null;
  /** The project sheet of a child route; rendered inside this sheet so the dialogs stack. */
  nested?: ReactNode;
  path: string;
  notice?: string;
  onClose: () => void;
  onSaved: (customer: Customer, created: boolean) => void;
  onDeleted: () => void;
  onReload: () => void;
  onOpenProject: (project: Project) => ReactNode;
  onNewProject: () => void;
}) {
  const api = customers(organization.code);
  const toast = useToast();
  const editable = customer ? can(permissions, "customer", "update") : can(permissions, "customer", "create");
  const deletable = customer !== undefined && can(permissions, "customer", "delete");
  const tabs = customer && projects !== null ? TABS : TABS.filter((t) => t.id !== "projects");
  const [tab, setTab] = useState<TabId>(notice ? "projects" : "general");
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const single = useSingleFlight();

  const form = useForm<CustomerValues>({
    resolver: zodResolver(customerSchema),
    defaultValues: valuesOf(customer),
    // Validate on submit, then on change (errors do not jump around while typing the first time).
    mode: "onSubmit",
    shouldFocusError: false, // the error summary takes the focus
    reValidateMode: "onChange",
  });
  const { formState } = form;
  // Read during render: React Hook Form only tracks the formState fields a render reads.
  const { isDirty, submitCount, errors } = formState;
  const guard = useLeaveGuard(() => form.formState.isDirty, path);
  const reload = useFollowLoaded(form, customer?.version, () => valuesOf(customer), onReload);
  const counts = errorCountsByTab(errors, tabs);

  const showFirstTabWithErrors = () => {
    const counted = errorCountsByTab(form.formState.errors, tabs);
    const first = tabs.find((t) => counted[t.id] > 0);
    if (first) setTab(first.id);
  };

  const save = (overwriteVersion?: string) =>
    single(async () => {
      // handleSubmit counts the attempt, so the error summary appears and takes the focus.
      const valid: { values?: CustomerValues } = {};
      await form.handleSubmit((values) => void (valid.values = values), showFirstTabWithErrors)();
      const v = valid.values;
      if (!v) return;
      const input = {
        name: v.name.trim(),
        email: v.email.trim() || null,
        industry: v.industry || null,
        contacts: v.contacts.map((c) => ({ name: c.name.trim(), email: c.email.trim() || null, phone: c.phone.trim() || null })),
      };
      setBusy(true);
      setError(null);
      try {
        const saved = customer
          ? await api.update(customer.id, { ...input, version: overwriteVersion ?? customer.version })
          : await api.create(input);
        setConflict(null);
        form.reset(v);
        if (!customer) guard.allow(); // creating navigates to the new record's URL
        toast("success", "Saved.");
        onSaved(saved, !customer);
      } catch (e) {
        const current = staleVersionOf(e);
        if (current) setConflict(current);
        else if (applyServerErrors(form, e, describeFieldError)) {
          setError(describeError(e));
          showFirstTabWithErrors();
        } else setError(describeError(e));
      } finally {
        setBusy(false);
      }
    });

  const remove = () =>
    single(async () => {
      if (!customer) return;
      setBusy(true);
      try {
        await api.remove(customer.id, customer.version);
        guard.allow(); // closing after a delete must not ask
        setConfirmDelete(false);
        toast("success", `Deleted ${customer.name}.`);
        onDeleted();
      } catch (e) {
        setConfirmDelete(false);
        setError(describeError(e));
      } finally {
        setBusy(false);
      }
    });

  return (
    <Dialog
      variant="sheet"
      title={customer ? customer.name : "New customer"}
      onRequestClose={onClose}
      nested={nested}
      footer={
        <>
          {deletable && (
            <Button variant="danger" className="me-auto" onClick={() => setConfirmDelete(true)}>
              Delete customer
            </Button>
          )}
          {editable && (
            <Button variant="ghost" disabled={!isDirty}
              onClick={() => {
                // The button disables itself: move the focus into the form, not to the page.
                form.reset();
                setTab("general");
                requestAnimationFrame(() => form.setFocus("name"));
              }}
            >
              Undo changes
            </Button>
          )}
          <Button onClick={onClose}>{editable ? "Cancel" : "Close"}</Button>
          {editable && (
            <Button variant="primary" busy={busy} disabled={conflict !== null} onClick={() => void save()}>
              {customer ? "Save" : "Create"}
            </Button>
          )}
        </>
      }
    >
      {notice && (
        <div role="status" className="mb-4 alert alert-info">
          {notice}
        </div>
      )}
      {customer && !editable && (
        <div className="mb-4">
          <Alert tone="info">Read-only: you can view this customer, but not change it.</Alert>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      {conflict && <ConflictAlert thing="customer" busy={busy} onOverwrite={() => void save(conflict)} onReload={() => { setConflict(null); reload(); }} />}
      <FormProvider {...form}>
        <FieldIdPrefix value="customer">
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <ErrorSummary errors={errors} submitCount={submitCount} labels={LABELS} onGoTo={(name) => setTab(TABS.find((t) => (t.fields as readonly string[]).includes(name.split(".")[0]!))?.id ?? "general")} />
          <Tabs label="Customer" tabs={tabs.map((t) => ({ ...t, errors: counts[t.id] }))} selected={tab} onSelect={setTab}>
            {(id) =>
              id === "general" ? (
                <fieldset disabled={!editable}>
                  <FormSection title="Company">
                    <Wide>
                      <TextField<CustomerValues> name="name" label="Name" autoComplete="off" />
                    </Wide>
                    <TextField<CustomerValues> name="email" label="Email" type="email" autoComplete="off" />
                    <SelectField<CustomerValues> name="industry" label="Industry" options={industryOptions} placeholder="Choose an industry" />
                  </FormSection>
                </fieldset>
              ) : id === "contacts" ? (
                <Contacts editable={editable} />
              ) : (
                <CustomerProjects customer={customer!} permissions={permissions} projects={projects!} onOpen={onOpenProject} onNew={onNewProject} />
              )
            }
          </Tabs>
          {/* Enter in a field submits; the visible buttons are in the sheet's footer. */}
          <button type="submit" hidden tabIndex={-1} />
        </form>
        </FieldIdPrefix>
      </FormProvider>
      {confirmDelete && customer && (
        <ConfirmDialog title={`Delete ${customer.name}?`} confirmLabel="Yes, delete" cancelLabel="Keep it" danger busy={busy} onConfirm={() => void remove()} onCancel={() => setConfirmDelete(false)}>
          <p>The customer is deleted for everyone in {organization.name}.</p>
        </ConfirmDialog>
      )}
      {guard.dialog}
    </Dialog>
  );
}

/** The contacts field array: add, remove, reorder. Errors are per row (contacts.1.email). */
function Contacts({ editable }: { editable: boolean }) {
  const { control } = useFormContext<CustomerValues>();
  const { fields, append, remove, move } = useFieldArray({ control, name: "contacts" });
  const fieldId = useFieldId();
  return (
    <fieldset disabled={!editable} className="flex flex-col gap-3">
      <legend className="sr-only">Contacts</legend>
      {fields.length === 0 && <p className="text-base-content/80">No contacts yet.</p>}
      <ol className="flex flex-col gap-3" aria-label="Contacts">
        {fields.map((f, i) => (
          <li key={f.id} className="rounded-box border border-base-300 bg-base-100 p-3 shadow-xs">
            <div className="grid gap-2 sm:grid-cols-3">
              <TextField<CustomerValues> name={`contacts.${i}.name`} label={`Contact ${i + 1} name`} autoComplete="off" />
              <TextField<CustomerValues> name={`contacts.${i}.email`} label={`Contact ${i + 1} email`} type="email" autoComplete="off" />
              <TextField<CustomerValues> name={`contacts.${i}.phone`} label={`Contact ${i + 1} phone`} type="tel" autoComplete="off" />
            </div>
            {editable && (
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`Move contact ${i + 1} up`}>
                  ↑ Up
                </Button>
                <Button size="sm" variant="ghost" disabled={i === fields.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move contact ${i + 1} down`}>
                  ↓ Down
                </Button>
                <Button size="sm" variant="ghost" className="text-error" onClick={() => remove(i)} aria-label={`Remove contact ${i + 1}`}>
                  Remove
                </Button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {editable && fields.length < 20 && (
        <div>
          <Button
            size="sm"
            onClick={() => {
              append({ name: "", email: "", phone: "" });
              // Focus the new row's first field once it has rendered.
              requestAnimationFrame(() => document.getElementById(fieldId(`contacts.${fields.length}.name`))?.focus());
            }}
          >
            Add contact
          </Button>
        </div>
      )}
    </fieldset>
  );
}

function CustomerProjects({
  customer,
  permissions,
  projects,
  onOpen,
  onNew,
}: {
  customer: Customer;
  permissions: Permission;
  projects: { items: Project[]; total: number } | { error: string };
  onOpen: (project: Project) => ReactNode;
  onNew: () => void;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Projects of {customer.name}</h3>
        {can(permissions, "project", "create") && (
          <Button size="sm" onClick={onNew}>
            New project
          </Button>
        )}
      </div>
      {"error" in projects ? (
        <ErrorState title={projects.error} />
      ) : projects.items.length === 0 ? (
        <EmptyState title="No projects yet." />
      ) : (
        <ProjectTable caption={`Projects of ${customer.name}`} projects={projects.items} total={projects.total} onOpen={onOpen} />
      )}
    </section>
  );
}
