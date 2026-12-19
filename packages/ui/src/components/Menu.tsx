// Action menu on Base UI's Menu: roles, arrow keys, Home/End, typeahead, Escape and focus return
// are Base UI's.
import { Menu as BaseMenu } from "@base-ui/react/menu";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger className="btn btn-sm btn-ghost">{label}</BaseMenu.Trigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={4} align="end" className="z-[90]">
          <BaseMenu.Popup className="min-w-48 rounded-box bg-base-100 p-1 shadow-lg outline-none">
            {items.map((item) => (
              <BaseMenu.Item
                key={item.label}
                onClick={item.onSelect}
                className={`block w-full cursor-default rounded px-3 py-2 text-start outline-none data-[highlighted]:bg-base-200 ${item.danger ? "text-error" : ""}`}
              >
                {item.label}
              </BaseMenu.Item>
            ))}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}
