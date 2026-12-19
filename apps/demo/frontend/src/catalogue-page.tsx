// /catalogue: every shared component in its states, on one page. The living reference for the
// designed apps (dev build only, no Storybook). A new design changes the theme; this page shows
// at a glance what that changes.
import { useState, type ReactNode } from "react";
import { FormProvider, useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  ErrorSummary,
  errorCountsByTab,
  FieldIdPrefix,
  Loading,
  Menu,
  MoneyField,
  Select,
  SelectField,
  Tabs,
  TextField,
  Tooltip,
  useToast,
  type Column,
} from "@saas/ui";
import { industryOptions, labelOptions } from "./catalogue.ts";

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="card bg-base-100 shadow-sm">
    <div className="card-body gap-4">
      <h3 className="card-title">{title}</h3>
      {children}
    </div>
  </section>
);

export function CataloguePage() {
  const toast = useToast();
  const [single, setSingle] = useState("");
  const [multi, setMulti] = useState<string[]>(["audit"]);
  const [dialog, setDialog] = useState<"modal" | "sheet" | "sheet2" | "confirm" | null>(null);
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-3xl font-semibold">Component catalogue</h1>
        <p>Every shared component of @saas/ui, in its states. Looks come from the theme tokens only.</p>
      </header>

      <Section title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Button variant="primary">Primary</Button>
          <Button>Secondary</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="primary" busy>
            Saving
          </Button>
          <Button disabled>Disabled</Button>
          <Button size="sm">Small</Button>
        </div>
      </Section>

      <Section title="Badges and alerts">
        <div className="flex flex-wrap gap-2">
          <Badge>Neutral</Badge>
          <Badge tone="info">Info</Badge>
          <Badge tone="success">Active</Badge>
          <Badge tone="warning">Warning</Badge>
          <Badge tone="error">Error</Badge>
        </div>
        <Alert tone="info" title="Information">A static message in the page.</Alert>
        <Alert tone="success">Saved.</Alert>
        <Alert tone="warning">Someone else changed this record.</Alert>
      </Section>

      <Section title="Page states">
        <Loading label="Loading customers" />
        <EmptyState title="No customers yet.">Create the first one with “New customer”.</EmptyState>
        <ErrorState title="The list could not be loaded." onRetry={() => toast("info", "Retried.")} />
      </Section>

      <Section title="Toast, tooltip and action menu">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => toast("success", "Saved.")}>Success toast</Button>
          <Button onClick={() => toast("error", "Saving failed.")}>Error toast</Button>
          <Tooltip text="Shown on hover and focus; Escape hides it">
            <button type="button" className="btn btn-ghost">
              Tooltip
            </button>
          </Tooltip>
          <Menu
            label="Actions"
            items={[
              { label: "Duplicate", onSelect: () => toast("info", "Duplicate") },
              { label: "Archive", onSelect: () => toast("info", "Archive") },
              { label: "Delete", danger: true, onSelect: () => toast("info", "Delete") },
            ]}
          />
        </div>
      </Section>

      <Section title="Selects">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select id="catalogue-single" label="Searchable single select" options={industryOptions} value={single} onChange={setSingle} placeholder="Choose an industry" />
          <Select id="catalogue-multi" multiple label="Grouped multi-select" options={labelOptions} value={multi} onChange={setMulti} placeholder="Add labels" />
        </div>
      </Section>

      <Section title="Dialogs and stacked sheets">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setDialog("modal")}>Modal</Button>
          <Button onClick={() => setDialog("sheet")}>Side sheet</Button>
          <Button onClick={() => setDialog("confirm")}>Confirm</Button>
        </div>
        {dialog === "modal" && (
          <Dialog title="Modal dialog" onRequestClose={() => setDialog(null)} footer={<Button onClick={() => setDialog(null)}>Close</Button>}>
            <p>Tab stays inside; Escape closes; focus returns to the button that opened it.</p>
          </Dialog>
        )}
        {(dialog === "sheet" || dialog === "sheet2") && (
          <Dialog variant="sheet" title="Side sheet" onRequestClose={() => setDialog(null)}>
            <p className="mb-4">Records open as sheets; a nested record stacks on top.</p>
            <Button onClick={() => setDialog("sheet2")}>Open a nested sheet</Button>
          </Dialog>
        )}
        {dialog === "sheet2" && (
          <Dialog variant="sheet" title="Nested sheet" onRequestClose={() => setDialog("sheet")}>
            <p>Closing this one returns to the sheet below.</p>
          </Dialog>
        )}
        {dialog === "confirm" && (
          <ConfirmDialog title="Delete Acme GmbH?" confirmLabel="Yes, delete" cancelLabel="Keep it" danger onConfirm={() => setDialog(null)} onCancel={() => setDialog(null)}>
            <p>The cancel button has the focus first.</p>
          </ConfirmDialog>
        )}
      </Section>

      <Section title="Data table (server-side sort and paging)">
        <TableDemo />
      </Section>

      <Section title="Form: fields, money, field array, tabs with error counts, error summary">
        <FormDemo />
      </Section>
    </main>
  );
}

interface Row {
  id: string;
  name: string;
  city: string;
}
const ROWS: Row[] = ["Acme GmbH", "Globex AG", "Initech KG", "Umbrella SE", "Hooli GmbH", "Stark OHG", "Wayne AG"].map((name, i) => ({
  id: String(i),
  name,
  city: ["Berlin", "Hamburg", "München", "Köln"][i % 4]!,
}));

function TableDemo() {
  const [sort, setSort] = useState<"name" | "city">("name");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(0);
  const sorted = [...ROWS].sort((a, b) => a[sort].localeCompare(b[sort], "de") * (dir === "asc" ? 1 : -1));
  const columns: Column<Row, "name" | "city">[] = [
    { key: "name", header: "Name", sortKey: "name", cell: (r) => r.name },
    { key: "city", header: "City", sortKey: "city", cell: (r) => r.city },
  ];
  return (
    <DataTable
      caption="Example companies"
      columns={columns}
      rows={sorted.slice(page * 3, page * 3 + 3)}
      total={ROWS.length}
      page={page}
      size={3}
      sort={sort}
      dir={dir}
      loading={false}
      onSort={(key) => {
        setDir(key === sort && dir === "asc" ? "desc" : "asc");
        setSort(key);
        setPage(0);
      }}
      onPage={setPage}
    />
  );
}

const schema = z.object({
  name: z.string().trim().min(1, "Required."),
  industry: z.string().min(1, "Required."),
  budget: z.string().refine((v) => /^[0-9]{1,12}(\.[0-9]{1,2})?$/.test(v), "Not a valid amount."),
  labels: z.array(z.string()).min(1, "Choose at least one."),
  contacts: z.array(z.object({ name: z.string().trim().min(1, "Required.") })),
});
type Values = z.infer<typeof schema>;
const TABS = [
  { id: "main", label: "Main", fields: ["name", "industry", "budget", "labels"] },
  { id: "contacts", label: "Contacts", fields: ["contacts"] },
] as const;

function FormDemo() {
  const toast = useToast();
  const [tab, setTab] = useState<"main" | "contacts">("main");
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", industry: "", budget: "", labels: [], contacts: [{ name: "" }] },
    mode: "onSubmit",
    reValidateMode: "onChange",
  });
  const contacts = useFieldArray({ control: form.control, name: "contacts" });
  const { errors, submitCount } = form.formState;
  const counts = errorCountsByTab(errors, TABS);
  return (
    <FormProvider {...form}>
      <FieldIdPrefix value="catalogue">
        <form
          noValidate
          onSubmit={form.handleSubmit(
            () => toast("success", "Valid."),
            (e) => {
              const c = errorCountsByTab(e, TABS);
              const first = TABS.find((t) => c[t.id] > 0);
              if (first) setTab(first.id);
            },
          )}
        >
          <ErrorSummary errors={errors} submitCount={submitCount} labels={{ name: "Name", industry: "Industry", budget: "Budget", labels: "Labels", "contacts.*.name": "Contact name" }} onGoTo={(name) => setTab(name.startsWith("contacts") ? "contacts" : "main")} />
          <Tabs label="Example form" tabs={TABS.map((t) => ({ ...t, errors: counts[t.id] }))} selected={tab} onSelect={setTab}>
            {(id) =>
              id === "main" ? (
                <div className="grid gap-2">
                  <TextField<Values> name="name" label="Name" />
                  <SelectField<Values> name="industry" label="Industry" options={industryOptions} placeholder="Choose an industry" />
                  <MoneyField<Values> name="budget" label="Budget (€)" hint="German format, e.g. 12.500,00" />
                  <SelectField<Values> name="labels" label="Labels" options={labelOptions} placeholder="Add labels" multiple />
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {contacts.fields.map((f, i) => (
                    <div key={f.id} className="flex items-end gap-2">
                      <TextField<Values> name={`contacts.${i}.name`} label={`Contact ${i + 1} name`} />
                      <Button size="sm" variant="ghost" onClick={() => contacts.remove(i)}>
                        Remove
                      </Button>
                    </div>
                  ))}
                  <div>
                    <Button size="sm" onClick={() => contacts.append({ name: "" })}>
                      Add contact
                    </Button>
                  </div>
                </div>
              )
            }
          </Tabs>
          <div className="mt-4 flex gap-2">
            <Button type="submit" variant="primary">
              Check
            </Button>
            <Button variant="ghost" onClick={() => form.reset()}>
              Undo changes
            </Button>
          </div>
        </form>
      </FieldIdPrefix>
    </FormProvider>
  );
}
