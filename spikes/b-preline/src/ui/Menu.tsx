// Action menu on Preline's HSDropdown, behind a typed React wrapper. Preline opens and positions
// the menu (Floating UI) and handles the arrow keys, Home/End, typeahead and Escape.
import { useId, useRef } from "react";
import { HSDropdown, usePreline } from "./preline.ts";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const root = useRef<HTMLDivElement>(null);
  const instance = useRef<HSDropdown | null>(null);

  usePreline(
    // The type wants a Floating UI handle on the element, which HSDropdown itself attaches.
    () => new HSDropdown(root.current! as unknown as ConstructorParameters<typeof HSDropdown>[0]),
    (dropdown) => {
      instance.current = dropdown;
      return () => {
        instance.current = null;
      };
    },
  );

  return (
    <div ref={root} className="hs-dropdown relative inline-flex [--placement:bottom-right]">
      <button
        id={`${id}-toggle`}
        type="button"
        className="hs-dropdown-toggle btn btn-sm btn-ghost"
        aria-haspopup="menu"
        aria-expanded="false"
      >
        {label}
      </button>
      <div
        role="menu"
        aria-labelledby={`${id}-toggle`}
        className="hs-dropdown-menu hidden z-50 min-w-48 rounded-box bg-base-100 p-1 shadow-lg"
      >
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            className={`block w-full rounded px-3 py-1.5 text-start hover:bg-base-200 focus:bg-base-200 focus:outline-none ${item.danger ? "text-error" : ""}`}
            onClick={() => {
              instance.current?.close();
              (root.current?.querySelector(".hs-dropdown-toggle") as HTMLElement | null)?.focus();
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
