import type { ReactNode } from "react";
import { CSPProvider } from "@base-ui/react/csp-provider";

/**
 * Wraps an app once. Our CSP has no 'unsafe-inline' for styles, so Base UI must not inject
 * <style> elements; the few rules it would add live in styles.css instead.
 */
export function UiProvider({ children }: { children: ReactNode }) {
  return <CSPProvider disableStyleElements>{children}</CSPProvider>;
}
