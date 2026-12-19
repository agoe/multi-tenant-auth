// Tabs on Base UI's Tabs: roles, arrow keys, Home/End and focus are Base UI's. Every panel stays
// mounted (hidden when inactive), so form fields on other tabs keep their values and errors.
import type { ReactNode } from "react";
import { Tabs as BaseTabs } from "@base-ui/react/tabs";

export interface TabSpec<T extends string> {
  id: T;
  label: string;
  errors?: number;
}

export function Tabs<T extends string>({
  tabs,
  selected,
  onSelect,
  label,
  children,
}: {
  tabs: readonly TabSpec<T>[];
  selected: T;
  onSelect: (id: T) => void;
  label: string;
  children: (id: T) => ReactNode;
}) {
  return (
    <BaseTabs.Root value={selected} onValueChange={(value) => onSelect(value as T)}>
      <BaseTabs.List aria-label={label} className="tabs tabs-border">
        {tabs.map((t) => (
          <BaseTabs.Tab key={t.id} value={t.id} className="tab gap-2 data-[active]:tab-active">
            {t.label}
            {t.errors ? (
              <span className="badge badge-error badge-sm">
                {t.errors}
                <span className="sr-only">{t.errors === 1 ? " error" : " errors"}</span>
              </span>
            ) : null}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {tabs.map((t) => (
        <BaseTabs.Panel key={t.id} value={t.id} keepMounted className="pt-4 data-[hidden]:hidden">
          {children(t.id)}
        </BaseTabs.Panel>
      ))}
    </BaseTabs.Root>
  );
}
