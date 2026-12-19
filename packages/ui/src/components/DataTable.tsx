// Data table with server-side sort and pagination. Sorting is a button in the header cell;
// aria-sort tells screen readers the current order.
import type { ReactNode } from "react";
import { Icon } from "./Icon.tsx";

export interface Column<T, K extends string> {
  key: string;
  header: string;
  sortKey?: K;
  cell: (row: T) => ReactNode;
}

export function DataTable<T extends { id: string }, K extends string>({
  caption,
  columns,
  rows,
  total,
  page,
  size,
  sort,
  dir,
  loading,
  onSort,
  onPage,
}: {
  caption: string;
  columns: Column<T, K>[];
  rows: T[];
  total: number;
  page: number;
  size: number;
  sort: K;
  dir: "asc" | "desc";
  loading: boolean;
  onSort: (key: K) => void;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div>
      {/* On narrow screens the table scrolls inside this region instead of widening the page; the
          region is focusable so keyboard users can scroll it too (WCAG 2.1.1). */}
      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100 shadow-xs" tabIndex={0} role="region" aria-label={caption}>
        <table className="table table-zebra" aria-busy={loading}>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = c.sortKey !== undefined && c.sortKey === sort;
                return (
                  <th key={c.key} scope="col" aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.sortKey ? (
                      <button type="button" className="btn btn-ghost btn-xs" onClick={() => onSort(c.sortKey!)}>
                        {c.header}
                        <Icon name={active ? (dir === "asc" ? "sortAscending" : "sortDescending") : "sortNone"} className={active ? "" : "opacity-60"} />
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {columns.map((c) => (
                  <td key={c.key}>{c.cell(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav aria-label="Pagination" className="flex items-center gap-2 mt-2">
        <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <span>
          Page {page + 1} of {pages} ({total} total)
        </span>
        <button type="button" className="btn btn-sm" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>
          Next
        </button>
      </nav>
    </div>
  );
}
