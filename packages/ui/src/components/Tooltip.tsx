// Tooltip on Base UI's Tooltip: shows on hover and keyboard focus, closes on Escape (WCAG 1.4.13),
// and stays off on touch devices (Base UI), so it may only repeat what is visible anyway.
import type { ReactElement } from "react";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";

export function Tooltip({ text, children }: { text: string; children: ReactElement<Record<string, unknown>> }) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner sideOffset={6} className="z-[90]">
          <BaseTooltip.Popup className="max-w-xs rounded bg-neutral px-2 py-1 text-sm text-neutral-content">{text}</BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
