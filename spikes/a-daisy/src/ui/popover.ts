// Positioning for our popups. They use the native popover attribute, so they render in the top
// layer: above modal dialogs, never clipped by a sheet's overflow. Coordinates are set through
// React's style prop, which writes CSSOM properties: allowed under style-src 'self' (only style
// attributes in markup and setAttribute("style") are blocked).
import { useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";

export function useAnchoredPosition(
  anchor: RefObject<HTMLElement | null>,
  open: boolean,
  placement: "below" | "above" = "below",
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const spaceBelow = window.innerHeight - r.bottom;
      const below = placement === "below" ? spaceBelow > 240 || spaceBelow > r.top : r.top < 80;
      setStyle({
        position: "fixed",
        margin: 0,
        left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 200) - 8)),
        minWidth: r.width,
        ...(below ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }),
      });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, open, placement]);
  return style;
}

/** Shows or hides an element with the popover attribute, in step with React state. */
export function usePopover(ref: RefObject<HTMLElement | null>, open: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const shown = el.matches(":popover-open");
    if (open && !shown) el.showPopover();
    if (!open && shown) el.hidePopover();
  }, [ref, open]);
}
