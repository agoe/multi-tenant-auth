// Form fields bound to React Hook Form, with inline errors, aria-invalid and an id the error
// summary can link to. Styling comes from daisyUI tokens only.
import { Controller, get, useFormContext, type FieldErrors, type FieldPath, type FieldValues } from "react-hook-form";
import { createContext, useContext, useEffect, useState, type ReactNode, type Ref } from "react";
import { Select, type SelectOption } from "../components/Select.tsx";
import { formatMoney, parseMoney } from "./money.ts";

/**
 * The DOM id of a form field: the error summary links here. With the form prefix "customer",
 * "contacts.0.email" → "customer-contacts-0-email". Each form on screen (stacked sheets) needs its
 * own prefix, or two fields share an id and a label points at the wrong one.
 */
export const fieldId = (name: string, prefix = "field") => `${prefix}-${name.replace(/[^a-zA-Z0-9_-]/g, "-")}`;

const FieldPrefix = createContext("field");
/** Gives the fields inside a form their id prefix. */
export const FieldIdPrefix = FieldPrefix.Provider;
/** fieldId with the surrounding form's prefix. */
export function useFieldId() {
  const prefix = useContext(FieldPrefix);
  return (name: string) => fieldId(name, prefix);
}

/** The error message for a field, if any. */
export function errorOf(errors: FieldErrors, name: string): string | undefined {
  const e = get(errors, name) as { message?: unknown } | undefined;
  return typeof e?.message === "string" ? e.message : undefined;
}

/** labelContext is read before the label by assistive technology only, e.g. "Contact 2" + "Name". */
function FieldShell({ name, label, labelContext, hint, error, children, srOnlyLabel }: { name: string; label: string; labelContext?: string; hint?: string; error?: string; children: ReactNode; srOnlyLabel?: boolean }) {
  const id = useFieldId()(name);
  return (
    <div className="fieldset">
      <label className={srOnlyLabel ? "sr-only" : "fieldset-legend"} htmlFor={id}>
        {labelContext && <span className="sr-only">{labelContext} </span>}
        {label}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="label">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="label text-error">
          {error}
        </p>
      )}
    </div>
  );
}

const describedBy = (id: string, error?: string, hint?: string) => (error ? `${id}-error` : hint ? `${id}-hint` : undefined);

export function TextField<T extends FieldValues>({
  name,
  label,
  type = "text",
  hint,
  autoComplete,
  placeholder,
  srOnlyLabel,
  readOnly,
  labelContext,
}: {
  name: FieldPath<T>;
  label: string;
  /** Read before the label by screen readers only, for repeated rows: "Contact 2" + "Name". */
  labelContext?: string;
  type?: "text" | "email" | "tel" | "url" | "number" | "date";
  hint?: string;
  autoComplete?: string;
  placeholder?: string;
  srOnlyLabel?: boolean;
  readOnly?: boolean;
}) {
  const { register, formState } = useFormContext<T>();
  const error = errorOf(formState.errors, name);
  const id = useFieldId()(name);
  return (
    <FieldShell name={name} label={label} labelContext={labelContext} hint={hint} error={error} srOnlyLabel={srOnlyLabel}>
      <input
        id={id}
        type={type}
        className={`input w-full ${error ? "input-error" : ""}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        readOnly={readOnly}
        {...register(name)}
      />
    </FieldShell>
  );
}

export function TextAreaField<T extends FieldValues>({ name, label, hint, rows = 3 }: { name: FieldPath<T>; label: string; hint?: string; rows?: number }) {
  const { register, formState } = useFormContext<T>();
  const error = errorOf(formState.errors, name);
  const id = useFieldId()(name);
  return (
    <FieldShell name={name} label={label} hint={hint} error={error}>
      <textarea id={id} rows={rows} className={`textarea w-full ${error ? "textarea-error" : ""}`} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, error, hint)} {...register(name)} />
    </FieldShell>
  );
}

/**
 * Money in euros, typed and shown in German format ("1.234,56"). The form value is a decimal
 * string with a dot ("1234.56"), as the API sends and expects it; "" while empty.
 */
export function MoneyField<T extends FieldValues>({ name, label, hint }: { name: FieldPath<T>; label: string; hint?: string }) {
  const { control } = useFormContext<T>();
  const id = useFieldId()(name);
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const error = fieldState.error?.message;
        return (
          <FieldShell name={name} label={label} hint={hint} error={error}>
            <MoneyInput id={id} error={error} describedBy={describedBy(id, error, hint)} value={(field.value as string) ?? ""} onChange={field.onChange} onBlur={field.onBlur} inputRef={field.ref} />
          </FieldShell>
        );
      }}
    />
  );
}

export function SelectField<T extends FieldValues>({
  name,
  label,
  options,
  placeholder,
  multiple,
}: {
  name: FieldPath<T>;
  label: string;
  options: SelectOption[];
  placeholder?: string;
  multiple?: boolean;
}) {
  const { control } = useFormContext<T>();
  const id = useFieldId()(name);
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) =>
        multiple ? (
          <Select multiple id={id} label={label} options={options} value={(field.value as string[]) ?? []} onChange={field.onChange} onBlur={field.onBlur} error={fieldState.error?.message} placeholder={placeholder} />
        ) : (
          <Select id={id} label={label} options={options} value={(field.value as string) ?? ""} onChange={field.onChange} onBlur={field.onBlur} error={fieldState.error?.message} placeholder={placeholder} />
        )
      }
    />
  );
}

/** The money text box: keeps what the user typed, reports the parsed value, formats on blur. */
export function MoneyInput({
  id,
  value,
  onChange,
  onBlur,
  error,
  describedBy: described,
  inputRef,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  error?: string;
  describedBy?: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const [text, setText] = useState(() => formatMoney(value));
  // A value set from outside (reset, Undo) replaces the text; the user's own typing does not.
  useEffect(() => {
    if ((parseMoney(text) ?? text) !== value) setText(formatMoney(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the value changes
  }, [value]);
  return (
    <label className={`input w-full ${error ? "input-error" : ""}`}>
      <input
        id={id}
        ref={inputRef}
        inputMode="decimal"
        className="grow text-end"
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          // Unparseable text goes to the form as typed, so validation reports it.
          onChange(parseMoney(e.target.value) ?? e.target.value);
        }}
        onBlur={() => {
          const parsed = parseMoney(text);
          if (parsed !== null) setText(formatMoney(parsed));
          onBlur?.();
        }}
      />
      <span aria-hidden="true">€</span>
    </label>
  );
}
