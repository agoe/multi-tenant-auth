import { useCallback, useEffect, useState } from "react";
import { listCustomers, useSearchParam, type Customer, type SortKey } from "@spike/shared";
import { CustomerSheet } from "./CustomerSheet.tsx";
import { ProjectSheet } from "./ProjectSheet.tsx";
import { DataTable } from "./ui/DataTable.tsx";
import { Menu } from "./ui/Menu.tsx";
import { ToastProvider, useToast } from "./ui/Toast.tsx";
import { Tooltip } from "./ui/Tooltip.tsx";

export function App() {
  return (
    <ToastProvider>
      <Customers />
    </ToastProvider>
  );
}

function Customers() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("name");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ items: Customer[]; total: number }>({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  // URL-driven sheets: ?customer=<id>&sheet=project
  const [customerId, setCustomerId] = useSearchParam("customer");
  const [sheet, setSheet] = useSearchParam("sheet");

  useEffect(() => {
    let live = true;
    setLoading(true);
    void listCustomers({ q, sort, dir, page, size: 10 }).then((r) => {
      if (!live) return;
      setData(r);
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [q, sort, dir, page, reload]);

  const onSort = useCallback(
    (key: SortKey) => {
      if (key === sort) setDir((d) => (d === "asc" ? "desc" : "asc"));
      else {
        setSort(key);
        setDir("asc");
      }
      setPage(0);
    },
    [sort],
  );

  return (
    <main className="p-6 max-w-5xl mx-auto">
      <h1 className="text-2xl font-bold mb-4">
        Customers{" "}
        <Tooltip text="Spike B: daisyUI for styling, behaviour from Preline plugins behind React wrappers.">
          <button type="button" className="btn btn-circle btn-xs" aria-label="About this page">
            ?
          </button>
        </Tooltip>
      </h1>
      <div className="mb-4">
        <label className="input">
          <span className="label">Search</span>
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
          />
        </label>
      </div>
      <DataTable<Customer, SortKey>
        caption="Customers"
        rows={data.items}
        total={data.total}
        page={page}
        size={10}
        sort={sort}
        dir={dir}
        loading={loading}
        onSort={onSort}
        onPage={setPage}
        columns={[
          { key: "name", header: "Name", sortKey: "name", cell: (c) => c.name },
          { key: "city", header: "City", sortKey: "city", cell: (c) => c.city },
          { key: "email", header: "Email", sortKey: "email", cell: (c) => c.email },
          {
            key: "actions",
            header: "Actions",
            cell: (c) => (
              <Menu
                label={`Actions for ${c.name}`}
                items={[
                  { label: "Edit", onSelect: () => setCustomerId(c.id) },
                  { label: "Copy ID", onSelect: () => toast("info", `ID ${c.id}`) },
                  { label: "Delete", danger: true, onSelect: () => toast("error", "Deleting is not part of the spike") },
                ]}
              />
            ),
          },
        ]}
      />
      {customerId && (
        <CustomerSheet
          key={customerId}
          customerId={customerId}
          projectOpen={sheet === "project"}
          onClose={() => {
            setSheet(null, true);
            setCustomerId(null);
          }}
          onSaved={() => setReload((n) => n + 1)}
          onOpenProject={() => setSheet("project")}
        />
      )}
      {customerId && sheet === "project" && <ProjectSheet onClose={() => setSheet(null)} />}
    </main>
  );
}
