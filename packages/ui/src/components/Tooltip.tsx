// Tooltip on Preline's HSTooltip, behind a typed React wrapper. Shows on hover and focus;
// Preline positions it with Floating UI.
import { cloneElement, useId, useRef, type ReactElement } from "react";
import { HSTooltip, usePreline } from "./preline.ts";

export function Tooltip({ text, children }: { text: string; children: ReactElement<Record<string, unknown>> }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const root = useRef<HTMLSpanElement>(null);
  const tooltip = useRef<HSTooltip | null>(null);
  usePreline(
    () => new HSTooltip(root.current!),
    (instance) => {
      tooltip.current = instance;
    },
  );
  return (
    <span
      ref={root}
      className="hs-tooltip inline-flex [--placement:top]"
      // WCAG 1.4.13: a tooltip must be dismissable without moving focus. HSTooltip does not close on Escape.
      onKeyDown={(e) => {
        if (e.key === "Escape" && root.current?.classList.contains("show")) {
          e.stopPropagation();
          tooltip.current?.hide();
        }
      }}
    >
      {cloneElement(children, { className: `${String(children.props.className ?? "")} hs-tooltip-toggle`, "aria-describedby": id })}
      <span
        id={id}
        role="tooltip"
        className="hs-tooltip-content invisible absolute z-50 max-w-xs rounded bg-neutral px-2 py-1 text-sm text-neutral-content opacity-0 transition-opacity hs-tooltip-shown:visible hs-tooltip-shown:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}
