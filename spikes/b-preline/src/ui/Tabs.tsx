// Tabs on Preline's HSTabs, behind a typed React wrapper. The plugin owns the active tab's
// classes and aria-selected after mount; React renders the initial state and follows the
// plugin's change event. A selection from outside (first tab with an error) goes through HSTabs.open.
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { HSTabs, usePreline } from "./preline.ts";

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
  const base = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const list = useRef<HTMLDivElement>(null);
  const [initial] = useState(selected);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  usePreline(
    () => new HSTabs(list.current!),
    () => {
      const el = list.current!;
      const onChange = (e: Event) => onSelectRef.current((e.target as HTMLElement).dataset.tabId as T);
      el.addEventListener("change.hs.tab", onChange);
      return () => el.removeEventListener("change.hs.tab", onChange);
    },
  );

  useLayoutEffect(() => {
    const button = list.current?.querySelector<HTMLElement>(`[data-tab-id="${selected}"]`);
    if (button && !button.classList.contains("active")) HSTabs.open(button);
  }, [selected]);

  return (
    <div>
      <div ref={list} role="tablist" aria-label={label} className="tabs tabs-border">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`${base}-tab-${t.id}`}
            data-tab-id={t.id}
            data-hs-tab={`#${base}-panel-${t.id}`}
            aria-selected={t.id === initial ? "true" : "false"}
            aria-controls={`${base}-panel-${t.id}`}
            className={`tab gap-2 hs-tab-active:tab-active ${t.id === initial ? "active" : ""}`}
          >
            {t.label}
            {t.errors ? (
              <span className="badge badge-error badge-sm">
                {t.errors}
                <span className="sr-only">{t.errors === 1 ? " error" : " errors"}</span>
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`${base}-panel-${t.id}`}
          aria-labelledby={`${base}-tab-${t.id}`}
          tabIndex={0}
          className={`pt-4 ${t.id === initial ? "" : "hidden"}`}
        >
          {children(t.id)}
        </div>
      ))}
    </div>
  );
}
