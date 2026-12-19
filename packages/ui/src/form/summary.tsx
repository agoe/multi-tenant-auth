// Error summary, error counts per tab, and server errors (422) merged into the fields.
import { useEffect, useRef } from "react";
import type { FieldErrors, FieldValues, Path, UseFormReturn } from "react-hook-form";
import { ApiError } from "@saas/api-client";
import { useFieldId } from "./fields.tsx";

export interface FieldErrorEntry {
  name: string;
  message: string;
}

/** Every error message in a form, in field order ("contacts.1.email"), including the form's root error. */
export function flattenErrors(errors: FieldErrors, prefix = ""): FieldErrorEntry[] {
  const out: FieldErrorEntry[] = [];
  for (const [key, value] of Object.entries(errors)) {
    if (!value || typeof value !== "object") continue;
    const name = prefix ? `${prefix}.${key}` : key;
    const message = (value as { message?: unknown }).message;
    if (typeof message === "string" && message) out.push({ name, message });
    // Nested objects and arrays (field arrays) hold their own errors; "ref" and "type" are leaves.
    for (const [k, v] of Object.entries(value)) {
      if (k === "ref" || k === "type" || k === "message" || k === "types" || !v || typeof v !== "object") continue;
      out.push(...flattenErrors({ [k]: v } as FieldErrors, name));
    }
  }
  return out;
}

/** Errors per tab: tabs list the top-level field names they show. */
export function errorCountsByTab<K extends string>(errors: FieldErrors, tabs: readonly { id: K; fields: readonly string[] }[]): Record<K, number> {
  const all = flattenErrors(errors);
  const counts = {} as Record<K, number>;
  for (const tab of tabs) counts[tab.id] = all.filter((e) => tab.fields.includes(e.name.split(".")[0]!)).length;
  return counts;
}

/**
 * The list of errors at the top of a form after a failed submit. Each entry links to its field;
 * onGoTo lets the form show the field first (e.g. switch to its tab). Focus moves to the summary
 * after each failed submit, so screen readers announce it.
 */
export function ErrorSummary({ errors, submitCount, labels, onGoTo }: { errors: FieldErrors; submitCount: number; labels?: Record<string, string>; onGoTo?: (name: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const fieldId = useFieldId();
  const entries = flattenErrors(errors);
  const shown = entries.length > 0 && submitCount > 0;
  useEffect(() => {
    if (shown) ref.current?.focus();
    // Only after a submit, not while the user fixes fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitCount]);
  if (!shown) return null;
  const label = (name: string) => labels?.[name] ?? labels?.[name.replace(/\.\d+\./, ".*.")] ?? name;
  return (
    <div ref={ref} tabIndex={-1} role="group" className="alert alert-error mb-4 block" aria-labelledby={fieldId("error-summary")}>
      <p id={fieldId("error-summary")} className="font-semibold">
        {entries.length === 1 ? "1 field needs attention" : `${entries.length} fields need attention`}
      </p>
      <ul className="list-disc ps-5">
        {entries.map((e) => (
          <li key={e.name}>
            <a
              href={`#${fieldId(e.name)}`}
              className="link"
              onClick={(event) => {
                event.preventDefault();
                onGoTo?.(e.name);
                // After the tab switch has rendered.
                requestAnimationFrame(() => document.getElementById(fieldId(e.name))?.focus());
              }}
            >
              {label(e.name)}: {e.message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Merges a 422 response ({ errors: { field: message } }) into the form. Returns true if it did;
 * other errors are left to the caller.
 */
export function applyServerErrors<T extends FieldValues>(
  form: UseFormReturn<T>,
  error: unknown,
  /** Turns the server's code ("required", "invalid", ...) for a field into a message. */
  describe: (field: string, code: string) => string = (_field, code) => code,
): boolean {
  if (!(error instanceof ApiError) || error.status !== 422) return false;
  const errors = (error.body.errors ?? {}) as Record<string, string>;
  for (const [name, code] of Object.entries(errors)) {
    form.setError(name as Path<T>, { type: "server", message: describe(name, code) });
  }
  return true;
}
