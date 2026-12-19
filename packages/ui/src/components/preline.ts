/// <reference path="./preline-modules.d.ts" />
// The manual-init ("non-auto") entry points of Preline's plugins. Each plugin keeps its instances
// in a window.$hs…Collection array. In the published (minified) bundles, a plugin that finds no
// array cannot create it (it derives the name from its class name, which minification removed),
// and its destroy() and static methods then throw. So the arrays are created here, once.
import { useLayoutEffect } from "react";
import HSDropdown from "@preline/dropdown/non-auto.mjs";
import HSOverlay from "@preline/overlay/non-auto.mjs";
import HSSelect from "@preline/select/non-auto.mjs";
import HSTabs from "@preline/tabs/non-auto.mjs";
import HSTooltip from "@preline/tooltip/non-auto.mjs";

const w = window as unknown as Record<string, unknown[] | undefined>;
for (const name of ["Dropdown", "Overlay", "Select", "Tabs", "Tooltip"]) w[`$hs${name}Collection`] ??= [];

export { HSDropdown, HSOverlay, HSSelect, HSTabs, HSTooltip };

/**
 * Creates a Preline plugin instance for a mounted element and destroys it on unmount.
 * - Creation waits for a microtask, so React StrictMode's immediate mount-unmount-mount creates
 *   one instance, not two (the throwaway instance's timers threw on its destroyed state).
 * - destroy() is delayed: the plugins start timers (open animation, backdrop, input sizing) that
 *   destroy() does not cancel and that throw when they run on a destroyed instance.
 */
export function usePreline<T extends { destroy(): void }>(create: () => T, onReady?: (instance: T) => (() => void) | void) {
  useLayoutEffect(() => {
    let instance: T | null = null;
    let cleanup: (() => void) | void;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      instance = create();
      cleanup = onReady?.(instance);
    });
    return () => {
      cancelled = true;
      cleanup?.();
      const done = instance;
      if (done) setTimeout(() => done.destroy(), 100);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mounted element
  }, []);
}
