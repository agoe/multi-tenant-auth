// Tooltip pattern: shown on hover and focus, hidden on Escape, described by aria-describedby.
import { cloneElement, useId, useRef, useState, type ReactElement } from "react";
import { useAnchoredPosition, usePopover } from "./popover.ts";

export function Tooltip({ text, children }: { text: string; children: ReactElement<Record<string, unknown>> }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const style = useAnchoredPosition(anchor, open, "above");
  usePopover(tip, open);
  return (
    <span
      ref={anchor}
      className="inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      {cloneElement(children, { "aria-describedby": id })}
      <div ref={tip} id={id} role="tooltip" popover="manual" className="bg-neutral text-neutral-content text-sm rounded px-2 py-1 max-w-xs" style={style}>
        {text}
      </div>
    </span>
  );
}
