// Action menu: menu button pattern on a native popover (light dismiss for free).
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { useAnchoredPosition } from "./popover.ts";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const style = useAnchoredPosition(button, open);

  const focusItem = (i: number) => {
    const all = menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]");
    if (all?.length) all[(i + all.length) % all.length]!.focus();
  };
  const show = (first: "first" | "last") => {
    menu.current?.showPopover();
    focusItem(first === "first" ? 0 : -1);
  };
  const hide = (refocus: boolean) => {
    if (menu.current?.matches(":popover-open")) menu.current.hidePopover();
    if (refocus) button.current?.focus();
  };

  function onMenuKeyDown(e: KeyboardEvent) {
    const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      focusItem(to);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      hide(true);
    } else if (e.key === "Tab") {
      hide(false);
    }
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn btn-sm btn-ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (open ? hide(false) : show("first"))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show(e.key === "ArrowDown" ? "first" : "last");
          }
        }}
      >
        {label}
      </button>
      <ul
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label={label}
        className="menu bg-base-100 rounded-box shadow-lg w-48 p-1"
        style={style}
        onToggle={(e) => setOpen(e.newState === "open")}
        onKeyDown={onMenuKeyDown}
      >
        {items.map((item) => (
          <li key={item.label} role="none">
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={item.danger ? "text-error" : ""}
              onClick={() => {
                hide(true);
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
