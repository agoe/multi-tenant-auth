import { useState, type FormEvent } from "react";
import { ApiError, can, fieldErrorsOf, projects, type Customer, type Organization, type Permission, type Project, type ProjectStatus } from "@saas/api-client";
import { describeError } from "./customers.tsx";

/**
 * Projects pages (P4). As for customers, permissions only decide what the page offers; Spring
 * authorizes every request. Deliberately unstyled (P5).
 */

const FIELD_MESSAGES: Record<string, string> = {
  required: "Required.",
  too_long: "Too long.",
  invalid: "Not valid.",
  not_found: "This customer does not exist in this organization.",
  immutable: "A project stays with its customer.",
};

const STATUS_LABEL: Record<ProjectStatus, string> = { active: "Active", archived: "Archived" };

export function ProjectList({
  title,
  permissions,
  list,
  query,
  onSearch,
  onOpen,
  onNew,
}: {
  title: string;
  permissions: Permission;
  list: { items: Project[]; total: number } | { error: string };
  /** null: no search form (e.g. the projects of one customer). */
  query: string | null;
  onSearch?: (q: string) => void;
  onOpen: (project: Project) => void;
  /** Absent: no "New project" button. */
  onNew?: () => void;
}) {
  const [q, setQ] = useState(query ?? "");
  return (
    <section>
      <h3>{title}</h3>
      {query !== null && onSearch && (
        <form
          role="search"
          aria-label="Search projects"
          onSubmit={(event) => {
            event.preventDefault();
            onSearch(q.trim());
          }}
        >
          <label>
            Search projects by name <input type="search" name="q" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
          </label>{" "}
          <button type="submit">Search</button>
        </form>
      )}
      {onNew && can(permissions, "project", "create") && (
        <p>
          <button type="button" onClick={onNew}>
            New project
          </button>
        </p>
      )}
      {"error" in list ? (
        <p role="alert">{list.error}</p>
      ) : list.items.length === 0 ? (
        <p>{query ? "No project matches." : "No projects yet."}</p>
      ) : (
        <>
          <table aria-label={title}>
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <a
                      href="#"
                      onClick={(event) => {
                        event.preventDefault();
                        onOpen(p);
                      }}
                    >
                      {p.name}
                    </a>
                  </td>
                  <td>{STATUS_LABEL[p.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.total > list.items.length && (
            <p>
              Showing {list.items.length} of {list.total}. Search to narrow the list.
            </p>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Create (project undefined, customer given) or view/edit one project. `customer` is the
 * project's customer when the user may read customers; null otherwise.
 */
export function ProjectForm({
  organization,
  permissions,
  project,
  customer,
  customerChoices,
  onSaved,
  onDeleted,
  onCancel,
  onReload,
  onOpenCustomer,
}: {
  organization: Organization;
  permissions: Permission;
  project?: Project;
  customer: Customer | null;
  /** Create without a given customer: the customers to choose from. */
  customerChoices?: Customer[];
  onSaved: (project: Project) => void;
  onDeleted: () => void;
  onCancel: () => void;
  onReload: () => void;
  onOpenCustomer?: (customer: Customer) => void;
}) {
  const api = projects(organization.code);
  const editable = project ? can(permissions, "project", "update") : can(permissions, "project", "create");
  const deletable = project !== undefined && can(permissions, "project", "delete");
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? "active");
  const [customerId, setCustomerId] = useState(project?.customerId ?? customer?.id ?? "");
  const [version, setVersion] = useState(project?.version);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      await action();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && typeof e.body.currentVersion === "string") {
        setConflict(e.body.currentVersion);
      } else {
        setFieldErrors(fieldErrorsOf(e));
        setError(describeError(e, "project"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function save(event?: FormEvent<HTMLFormElement>, overwriteVersion?: string) {
    event?.preventDefault();
    const input = { name: name.trim(), description: description.trim() || null, status };
    await run(async () => {
      const saved = project
        ? await api.update(project.id, { ...input, version: overwriteVersion ?? version })
        : await api.create({ ...input, customerId });
      setConflict(null);
      setVersion(saved.version);
      onSaved(saved);
    });
  }

  const fieldError = (field: string) =>
    fieldErrors[field] ? (
      <span role="alert" id={`project-${field}-error`}>
        {" "}
        {FIELD_MESSAGES[fieldErrors[field]] ?? "Invalid."}
      </span>
    ) : null;
  const described = (field: string) =>
    fieldErrors[field] ? { "aria-invalid": true as const, "aria-describedby": `project-${field}-error` } : {};

  return (
    <section>
      <h3>{project ? project.name : "New project"}</h3>
      {customer && (
        <p>
          Customer:{" "}
          {onOpenCustomer ? (
            <a
              href="#"
              onClick={(event) => {
                event.preventDefault();
                onOpenCustomer(customer);
              }}
            >
              {customer.name}
            </a>
          ) : (
            customer.name
          )}
        </p>
      )}
      {project && !editable && <p>Read-only: you can view this project, but not change it.</p>}
      {error && <p role="alert">{error}</p>}
      {conflict && (
        <div role="alert">
          <p>Someone else changed this project after you opened it. Your edits are still in the form.</p>
          <button type="button" disabled={busy} onClick={() => void save(undefined, conflict)}>
            Save my version anyway
          </button>{" "}
          <button type="button" disabled={busy} onClick={onReload}>
            Discard my edits and reload
          </button>
        </div>
      )}
      <form onSubmit={(event) => void save(event)}>
        {!project && !customer && customerChoices && (
          <p>
            <label>
              Customer{" "}
              <select name="customerId" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required {...described("customerId")}>
                <option value="">Choose a customer</option>
                {customerChoices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {fieldError("customerId")}
          </p>
        )}
        {!project && !customer && !customerChoices && <p role="alert">Open a customer to create a project for it.</p>}
        <p>
          <label>
            Name{" "}
            <input
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              readOnly={!editable}
              required
              maxLength={200}
              autoComplete="off"
              {...described("name")}
            />
          </label>
          {fieldError("name")}
        </p>
        <p>
          <label>
            Description{" "}
            <textarea
              name="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              readOnly={!editable}
              maxLength={2000}
              {...described("description")}
            />
          </label>
          {fieldError("description")}
        </p>
        <p>
          <label>
            Status{" "}
            <select name="status" value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)} disabled={!editable}>
              <option value="active">{STATUS_LABEL.active}</option>
              <option value="archived">{STATUS_LABEL.archived}</option>
            </select>
          </label>
          {fieldError("status")}
        </p>
        <p>
          {editable && (
            <button type="submit" disabled={busy || conflict !== null || (!project && !customerId)}>
              {project ? "Save" : "Create"}
            </button>
          )}{" "}
          <button type="button" onClick={onCancel}>
            {editable ? "Cancel" : "Back"}
          </button>
        </p>
      </form>
      {deletable &&
        (confirmDelete ? (
          <p>
            Delete {project.name}?{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.remove(project.id, version ?? project.version);
                  onDeleted();
                })
              }
            >
              Yes, delete
            </button>{" "}
            <button type="button" onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
          </p>
        ) : (
          <p>
            <button type="button" onClick={() => setConfirmDelete(true)}>
              Delete project
            </button>
          </p>
        ))}
    </section>
  );
}
