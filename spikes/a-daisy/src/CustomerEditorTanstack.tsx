// The customer editor with TanStack Form instead of React Hook Form, for the P5 form-library
// comparison. Same fields, schema, tabs, field array and behaviour; built with VITE_FORM=tanstack.
import { revalidateLogic, useForm, useStore } from "@tanstack/react-form";
import { useState } from "react";
import { customerFormSchema, emptyForm, managers, roles, saveCustomer, StaleVersion, tabs, type Customer, type TabId } from "@spike/shared";
import { Combobox } from "./ui/Combobox.tsx";
import { ConfirmDiscard, Dialog } from "./ui/Dialog.tsx";
import { Tabs } from "./ui/Tabs.tsx";
import { useToast } from "./ui/Toast.tsx";

/** Errors per tab, from TanStack's flat field meta ("contacts[0].email" counts for Contacts). */
function countErrors(meta: Record<string, { errors?: unknown[] } | undefined>): Record<TabId, number> {
  const result = {} as Record<TabId, number>;
  for (const tab of tabs) {
    result[tab.id] = Object.entries(meta).filter(
      ([name, m]) => (tab.fields as readonly string[]).includes(name.split(/[.[]/)[0]!) && (m?.errors?.length ?? 0) > 0,
    ).length;
  }
  return result;
}

/** A validation issue's message (Standard Schema issues are objects). */
const message = (errors: unknown[]) => errors.map((e) => (typeof e === "string" ? e : (e as { message?: string })?.message)).find(Boolean);

export function CustomerEditorTanstack({
  customer,
  opener,
  onClose,
  onSaved,
  onOpenProject,
  projectOpen,
}: {
  customer: Customer;
  opener: HTMLElement | null;
  onClose: () => void;
  onSaved: () => void;
  onOpenProject: () => void;
  projectOpen: boolean;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<TabId>("general");
  const [confirm, setConfirm] = useState(false);
  const [version, setVersion] = useState(customer.version);
  const form = useForm({
    defaultValues: { ...emptyForm, name: customer.name, email: customer.email, city: customer.city, managerId: customer.managerId },
    // Validate on submit, then on change (as the React Hook Form variant).
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: customerFormSchema },
    onSubmit: async ({ value, formApi }) => {
      try {
        const saved = await saveCustomer(customer.id, { name: value.name, email: value.email, city: value.city, managerId: value.managerId }, version);
        setVersion(saved.version);
        formApi.reset(value);
        toast("success", `Saved ${saved.name}`);
        onSaved();
      } catch (e) {
        toast("error", e instanceof StaleVersion ? "Someone else changed this customer. Your edits are kept." : "Saving failed");
      }
    },
    onSubmitInvalid: ({ formApi }) => {
      const counts = countErrors(formApi.state.fieldMeta);
      const first = tabs.find((t) => counts[t.id] > 0);
      if (first) setTab(first.id);
    },
  });
  const isDirty = useStore(form.store, (s) => s.isDirty);
  const isSubmitting = useStore(form.store, (s) => s.isSubmitting);
  const counts = useStore(form.store, (s) => countErrors(s.fieldMeta));
  const requestClose = () => (isDirty ? setConfirm(true) : onClose());

  const text = (name: "name" | "email" | "city", label: string) => (
    <form.Field name={name}>
      {(field) => {
        const error = message(field.state.meta.errors);
        return (
          <div className="fieldset">
            <label className="fieldset-legend" htmlFor={`c-${name}`}>
              {label}
            </label>
            <input
              id={`c-${name}`}
              className={`input w-full ${error ? "input-error" : ""}`}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `c-${name}-error` : undefined}
              value={field.state.value}
              onChange={(e) => field.handleChange(e.target.value)}
              onBlur={field.handleBlur}
            />
            {error && (
              <p id={`c-${name}-error`} className="label text-error">
                {error}
              </p>
            )}
          </div>
        );
      }}
    </form.Field>
  );

  const contactInput = (i: number, part: "name" | "email", label: string) => (
    <form.Field name={`contacts[${i}].${part}`}>
      {(field) => {
        const error = message(field.state.meta.errors);
        const id = `ct-${i}-${part}`;
        return (
          <div className="grow">
            <label className="sr-only" htmlFor={id}>
              Contact {i + 1} {part}
            </label>
            <input
              id={id}
              placeholder={label}
              className={`input w-full ${error ? "input-error" : ""}`}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-error` : undefined}
              value={field.state.value}
              onChange={(e) => field.handleChange(e.target.value)}
              onBlur={field.handleBlur}
            />
            {error && (
              <p id={`${id}-error`} className="text-error text-sm">
                {error}
              </p>
            )}
          </div>
        );
      }}
    </form.Field>
  );

  return (
    <>
      <Dialog
        variant="sheet"
        title={`Edit ${customer.name}`}
        onRequestClose={requestClose}
        returnFocus={opener}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={onOpenProject} aria-expanded={projectOpen}>
              Add project
            </button>
            <button type="button" className="btn" onClick={requestClose}>
              Cancel
            </button>
            <button type="submit" form="customer-form" className="btn btn-primary" disabled={isSubmitting}>
              Save
            </button>
          </>
        }
      >
        <form
          id="customer-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <Tabs label="Customer" tabs={tabs.map((t) => ({ id: t.id, label: t.label, errors: counts[t.id] }))} selected={tab} onSelect={setTab}>
            {(id) =>
              id === "general" ? (
                <>
                  {text("name", "Name")}
                  {text("email", "Email")}
                  {text("city", "City")}
                  <form.Field name="managerId">
                    {(f) => (
                      <Combobox label="Account manager" options={managers} value={f.state.value} onChange={f.handleChange} onBlur={f.handleBlur} error={message(f.state.meta.errors)} placeholder="Search by name or team" />
                    )}
                  </form.Field>
                </>
              ) : id === "contacts" ? (
                <form.Field name="contacts" mode="array">
                  {(contacts) => (
                    <fieldset className="fieldset">
                      <legend className="fieldset-legend">Contacts</legend>
                      {contacts.state.value.length === 0 && <p className="text-base-content/60">No contacts yet.</p>}
                      {contacts.state.value.map((_, i) => (
                        // Index keys: TanStack Form has no stable row ids (React Hook Form's field.id).
                        <div key={i} className="flex gap-2 items-start" role="group" aria-label={`Contact ${i + 1}`}>
                          {contactInput(i, "name", "Name")}
                          {contactInput(i, "email", "Email")}
                          <button type="button" className="btn btn-ghost" onClick={() => contacts.removeValue(i)}>
                            Remove<span className="sr-only"> contact {i + 1}</span>
                          </button>
                        </div>
                      ))}
                      <div>
                        <button
                          type="button"
                          className="btn btn-sm mt-2"
                          onClick={() => {
                            contacts.pushValue({ name: "", email: "" });
                            // No shouldFocus: the new row's first field is focused by hand.
                            const i = contacts.state.value.length;
                            requestAnimationFrame(() => document.getElementById(`ct-${i - 1}-name`)?.focus());
                          }}
                        >
                          Add contact
                        </button>
                      </div>
                    </fieldset>
                  )}
                </form.Field>
              ) : (
                <>
                  <form.Field name="roles">
                    {(f) => (
                      <Combobox multiple label="Roles for the invitation" options={roles} value={f.state.value} onChange={f.handleChange} onBlur={f.handleBlur} error={message(f.state.meta.errors)} placeholder="Search roles" />
                    )}
                  </form.Field>
                  <form.Field name="notes">
                    {(f) => (
                      <div className="fieldset">
                        <label className="fieldset-legend" htmlFor="c-notes">
                          Notes
                        </label>
                        <textarea id="c-notes" className="textarea w-full" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} />
                      </div>
                    )}
                  </form.Field>
                </>
              )
            }
          </Tabs>
        </form>
      </Dialog>
      {confirm && (
        <ConfirmDiscard
          onKeep={() => setConfirm(false)}
          onDiscard={() => {
            setConfirm(false);
            onClose();
          }}
        />
      )}
    </>
  );
}
