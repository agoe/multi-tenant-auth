import type { ReactNode } from "react";

/**
 * A titled group of fields: a card on base-100 with a grid of two (or three) columns from sm up.
 * Put a field in <Wide> to span the whole row. actions sit on the title row (e.g. move, remove).
 * Looks come from theme tokens only.
 */
export function FormSection({ title, children, actions, columns = 2 }: { title: string; children: ReactNode; actions?: ReactNode; columns?: 2 | 3 }) {
  return (
    <section aria-label={title} className="rounded-box border border-base-300 bg-base-100 p-5 shadow-xs sm:p-6">
      <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-primary uppercase">{title}</h3>
        {actions && <div className="flex flex-wrap gap-1">{actions}</div>}
      </div>
      <div className={`grid gap-x-5 gap-y-1 ${columns === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>{children}</div>
    </section>
  );
}

/** A field that spans the whole row of a FormSection. */
export function Wide({ children }: { children: ReactNode }) {
  return <div className="sm:col-span-full">{children}</div>;
}
