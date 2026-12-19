import { useState, type FormEvent } from "react";
import { ApiError, can, customers, fieldErrorsOf, type Customer, type Organization, type Permission } from "@saas/api-client";

/**
 * Customers pages (P4). Permissions only decide what the page offers; Spring authorizes every
 * request on its own, so a refused request still shows its reason. Deliberately unstyled (P5).
 */

const FIELD_MESSAGES: Record<string, string> = {
  required: "Required.",
  too_long: "Too long.",
  invalid: "Not a valid email address.",
};

export function describeError(e: unknown, thing = "customer"): string {
  if (!(e instanceof ApiError)) return "The request failed. Try again.";
  switch (e.status) {
    case 401:
      return "Your session has ended. Sign in again.";
    case 403:
      return "You are not allowed to do this in this organization.";
    case 409:
      return e.reason === "has_projects"
        ? `This customer still has ${String(e.body.projects ?? "some")} project(s). Delete them first.`
        : "Someone else changed this in the meantime. Reload and try again.";
    case 404:
      return `This ${thing} does not exist in this organization.`;
    case 422:
      return "Please correct the marked fields.";
    case 429:
      return "Too many requests. Wait a moment and try again.";
    default:
      return "The request failed. Try again.";
  }
}

export function CustomerList({
  organization,
  permissions,
  list,
  query,
  onSearch,
  onOpen,
  onNew,
}: {
  organization: Organization;
  permissions: Permission;
  list: { items: Customer[]; total: number } | { error: string };
  query: string;
  onSearch: (q: string) => void;
  onOpen: (customer: Customer) => void;
  onNew: () => void;
}) {
  const [q, setQ] = useState(query);
  return (
    <section>
      <h3>Customers</h3>
      {!can(permissions, "customer", "create") && !can(permissions, "customer", "update") && (
        <p>You can view the customers of {organization.name}, but not change them.</p>
      )}
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch(q.trim());
        }}
      >
        <label>
          Search by name <input type="search" name="q" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
        </label>{" "}
        <button type="submit">Search</button>
      </form>
      {can(permissions, "customer", "create") && (
        <p>
          <button type="button" onClick={onNew}>
            New customer
          </button>
        </p>
      )}
      {"error" in list ? (
        <p role="alert">{list.error}</p>
      ) : list.items.length === 0 ? (
        <p>{query ? "No customer matches." : "No customers yet."}</p>
      ) : (
        <>
          <table aria-label="Customers">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((c) => (
                <tr key={c.id}>
                  <td>
                    <a
                      href="#"
                      onClick={(event) => {
                        event.preventDefault();
                        onOpen(c);
                      }}
                    >
                      {c.name}
                    </a>
                  </td>
                  <td>{c.email ?? ""}</td>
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

/** Create (customer undefined) or view/edit one customer. */
export function CustomerForm({
  organization,
  permissions,
  customer,
  onSaved,
  onDeleted,
  onCancel,
  onReload,
}: {
  organization: Organization;
  permissions: Permission;
  customer?: Customer;
  onSaved: (customer: Customer) => void;
  onDeleted: () => void;
  onCancel: () => void;
  onReload: () => void;
}) {
  const api = customers(organization.code);
  const editable = customer ? can(permissions, "customer", "update") : can(permissions, "customer", "create");
  const deletable = customer !== undefined && can(permissions, "customer", "delete");
  const [name, setName] = useState(customer?.name ?? "");
  const [email, setEmail] = useState(customer?.email ?? "");
  const [version, setVersion] = useState(customer?.version);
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
        setError(describeError(e));
      }
    } finally {
      setBusy(false);
    }
  }

  async function save(event?: FormEvent<HTMLFormElement>, overwriteVersion?: string) {
    event?.preventDefault();
    const input = { name: name.trim(), email: email.trim() || null };
    await run(async () => {
      const saved = customer
        ? await api.update(customer.id, { ...input, version: overwriteVersion ?? version })
        : await api.create(input);
      setConflict(null);
      setVersion(saved.version);
      onSaved(saved);
    });
  }

  const fieldError = (field: string) =>
    fieldErrors[field] ? (
      <span role="alert" id={`${field}-error`}>
        {" "}
        {FIELD_MESSAGES[fieldErrors[field]] ?? "Invalid."}
      </span>
    ) : null;

  return (
    <section>
      <h3>{customer ? customer.name : "New customer"}</h3>
      {customer && !editable && <p>Read-only: you can view this customer, but not change it.</p>}
      {error && <p role="alert">{error}</p>}
      {conflict && (
        <div role="alert">
          <p>Someone else changed this customer after you opened it. Your edits are still in the form.</p>
          <button type="button" disabled={busy} onClick={() => void save(undefined, conflict)}>
            Save my version anyway
          </button>{" "}
          <button type="button" disabled={busy} onClick={onReload}>
            Discard my edits and reload
          </button>
        </div>
      )}
      <form onSubmit={(event) => void save(event)}>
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
              aria-invalid={fieldErrors.name ? true : undefined}
              aria-describedby={fieldErrors.name ? "name-error" : undefined}
            />
          </label>
          {fieldError("name")}
        </p>
        <p>
          <label>
            Email{" "}
            <input
              name="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              readOnly={!editable}
              maxLength={254}
              autoComplete="off"
              aria-invalid={fieldErrors.email ? true : undefined}
              aria-describedby={fieldErrors.email ? "email-error" : undefined}
            />
          </label>
          {fieldError("email")}
        </p>
        <p>
          {editable && (
            <button type="submit" disabled={busy || conflict !== null}>
              {customer ? "Save" : "Create"}
            </button>
          )}{" "}
          <button type="button" onClick={onCancel}>
            {editable ? "Cancel" : "Back to the list"}
          </button>
        </p>
      </form>
      {deletable &&
        (confirmDelete ? (
          <p>
            Delete {customer.name}?{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.remove(customer.id, version ?? customer.version);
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
              Delete customer
            </button>
          </p>
        ))}
    </section>
  );
}
