import type { ReactNode } from "react";

/**
 * A titled group of fields: a card on base-100 with a two-column grid from sm up. Put a field in
 * <Wide> to span both columns. Looks come from theme tokens only.
 */
export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-box border border-base-300 bg-base-100 p-4 shadow-xs">
      <h3 className="mb-1 text-xs font-semibold tracking-wide text-primary uppercase">{title}</h3>
      <div className="grid gap-x-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

/** A field that spans both columns of a FormSection. */
export function Wide({ children }: { children: ReactNode }) {
  return <div className="sm:col-span-2">{children}</div>;
}
