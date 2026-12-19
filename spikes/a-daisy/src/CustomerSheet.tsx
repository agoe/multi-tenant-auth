import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import {
  customerFormSchema,
  emptyForm,
  errorCounts,
  getCustomer,
  managers,
  roles,
  saveCustomer,
  StaleVersion,
  tabs,
  type Customer,
  type CustomerForm,
  type TabId,
} from "@spike/shared";
import { CustomerEditorTanstack } from "./CustomerEditorTanstack.tsx";
import { Combobox } from "./ui/Combobox.tsx";
import { ConfirmDiscard, Dialog } from "./ui/Dialog.tsx";
import { Tabs } from "./ui/Tabs.tsx";
import { useToast } from "./ui/Toast.tsx";

/** The customer edit sheet: tabs with error counts, field array, single and multi select, dirty-guard. */
export function CustomerSheet({
  customerId,
  onClose,
  onSaved,
  onOpenProject,
  projectOpen,
}: {
  customerId: string;
  onClose: () => void;
  onSaved: () => void;
  onOpenProject: () => void;
  projectOpen: boolean;
}) {
  const [customer, setCustomer] = useState<Customer | null | undefined>(undefined);
  // The loading and the loaded sheet are different dialogs: both return focus to the real opener.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useEffect(() => {
    let live = true;
    void getCustomer(customerId).then((c) => live && setCustomer(c));
    return () => {
      live = false;
    };
  }, [customerId]);

  if (customer === undefined) {
    return (
      <Dialog variant="sheet" title="Customer" onRequestClose={onClose} returnFocus={opener}>
        <span className="loading loading-spinner" aria-label="Loading" />
      </Dialog>
    );
  }
  if (customer === null) {
    return (
      <Dialog variant="sheet" title="Customer not found" onRequestClose={onClose} returnFocus={opener}>
        <p>This customer does not exist or belongs to another organization.</p>
      </Dialog>
    );
  }
  // P5 form-library comparison: VITE_FORM=tanstack builds the TanStack Form version instead.
  const Editor = import.meta.env.VITE_FORM === "tanstack" ? CustomerEditorTanstack : CustomerEditor;
  return <Editor customer={customer} opener={opener} onClose={onClose} onSaved={onSaved} onOpenProject={onOpenProject} projectOpen={projectOpen} />;
}

function CustomerEditor({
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
  const form = useForm<CustomerForm>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: { ...emptyForm, name: customer.name, email: customer.email, city: customer.city, managerId: customer.managerId },
    // Validate on submit, then on change. "onTouched" showed errors on blur, which moved the
    // button the user was clicking (the click landed elsewhere: found by the spike's tests).
    mode: "onSubmit",
    reValidateMode: "onChange",
  });
  const { register, control, handleSubmit, formState, reset } = form;
  const contacts = useFieldArray({ control, name: "contacts" });
  const counts = errorCounts(formState.errors as Record<string, unknown>);
  // Read during render: React Hook Form only tracks the formState fields a render reads.
  const { isDirty } = formState;
  const requestClose = () => (isDirty ? setConfirm(true) : onClose());

  const submit = handleSubmit(
    async (values) => {
      try {
        const saved = await saveCustomer(customer.id, { name: values.name, email: values.email, city: values.city, managerId: values.managerId }, version);
        setVersion(saved.version);
        reset(values);
        toast("success", `Saved ${saved.name}`);
        onSaved();
      } catch (e) {
        toast("error", e instanceof StaleVersion ? "Someone else changed this customer. Your edits are kept." : "Saving failed");
      }
    },
    (errors) => {
      // Go to the first tab with an error and tell the user how many there are.
      const first = tabs.find((t) => errorCounts(errors as Record<string, unknown>)[t.id] > 0);
      if (first) setTab(first.id);
    },
  );

  const field = (name: "name" | "email" | "city", label: string) => {
    const error = formState.errors[name]?.message;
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
          {...register(name)}
        />
        {error && (
          <p id={`c-${name}-error`} className="label text-error">
            {error}
          </p>
        )}
      </div>
    );
  };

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
            <button type="submit" form="customer-form" className="btn btn-primary" disabled={formState.isSubmitting}>
              Save
            </button>
          </>
        }
      >
        <form id="customer-form" noValidate onSubmit={submit}>
          <Tabs label="Customer" tabs={tabs.map((t) => ({ id: t.id, label: t.label, errors: counts[t.id] }))} selected={tab} onSelect={setTab}>
            {(id) =>
              id === "general" ? (
                <>
                  {field("name", "Name")}
                  {field("email", "Email")}
                  {field("city", "City")}
                  <Controller
                    control={control}
                    name="managerId"
                    render={({ field: f, fieldState }) => (
                      <Combobox label="Account manager" options={managers} value={f.value} onChange={f.onChange} onBlur={f.onBlur} error={fieldState.error?.message} placeholder="Search by name or team" />
                    )}
                  />
                </>
              ) : id === "contacts" ? (
                <fieldset className="fieldset">
                  <legend className="fieldset-legend">Contacts</legend>
                  {contacts.fields.length === 0 && <p className="text-base-content/60">No contacts yet.</p>}
                  {contacts.fields.map((item, i) => {
                    const err = formState.errors.contacts?.[i];
                    return (
                      <div key={item.id} className="flex gap-2 items-start" role="group" aria-label={`Contact ${i + 1}`}>
                        <div className="grow">
                          <label className="sr-only" htmlFor={`ct-${i}-name`}>
                            Contact {i + 1} name
                          </label>
                          <input id={`ct-${i}-name`} placeholder="Name" className={`input w-full ${err?.name ? "input-error" : ""}`} aria-invalid={err?.name ? true : undefined} aria-describedby={err?.name ? `ct-${i}-name-error` : undefined} {...register(`contacts.${i}.name`)} />
                          {err?.name && (
                            <p id={`ct-${i}-name-error`} className="text-error text-sm">
                              {err.name.message}
                            </p>
                          )}
                        </div>
                        <div className="grow">
                          <label className="sr-only" htmlFor={`ct-${i}-email`}>
                            Contact {i + 1} email
                          </label>
                          <input id={`ct-${i}-email`} placeholder="Email" className={`input w-full ${err?.email ? "input-error" : ""}`} aria-invalid={err?.email ? true : undefined} aria-describedby={err?.email ? `ct-${i}-email-error` : undefined} {...register(`contacts.${i}.email`)} />
                          {err?.email && (
                            <p id={`ct-${i}-email-error`} className="text-error text-sm">
                              {err.email.message}
                            </p>
                          )}
                        </div>
                        <button type="button" className="btn btn-ghost" onClick={() => contacts.remove(i)}>
                          Remove<span className="sr-only"> contact {i + 1}</span>
                        </button>
                      </div>
                    );
                  })}
                  <div>
                    <button type="button" className="btn btn-sm mt-2" onClick={() => contacts.append({ name: "", email: "" }, { shouldFocus: true })}>
                      Add contact
                    </button>
                  </div>
                </fieldset>
              ) : (
                <>
                  <Controller
                    control={control}
                    name="roles"
                    render={({ field: f, fieldState }) => (
                      <Combobox multiple label="Roles for the invitation" options={roles} value={f.value} onChange={f.onChange} onBlur={f.onBlur} error={fieldState.error?.message} placeholder="Search roles" />
                    )}
                  />
                  <div className="fieldset">
                    <label className="fieldset-legend" htmlFor="c-notes">
                      Notes
                    </label>
                    <textarea id="c-notes" className="textarea w-full" {...register("notes")} />
                  </div>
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
