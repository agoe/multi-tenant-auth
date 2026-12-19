// Buttons, badges, alerts and page states. Every look comes from semantic daisyUI tokens
// (primary, error, base-*), so a new design changes the theme, not these components.
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon.tsx";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
const variantClass: Record<ButtonVariant, string> = {
  primary: "btn-primary",
  secondary: "",
  danger: "btn-error",
  ghost: "btn-ghost",
};

/** How long a request may take before its button shows a spinner (a quick save shows none). */
const SPINNER_DELAY_MS = 300;

/**
 * While `busy`, the button refuses clicks and says so (aria-disabled) but keeps its look and the
 * focus: a native disabled button changes colour and drops the focus, which flickers on a quick
 * save. A spinner appears over the label only when the request takes longer, and the button keeps
 * its width.
 */
export function Button({
  variant = "secondary",
  size = "md",
  busy = false,
  className = "",
  children,
  type = "button",
  icon,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "sm" | "md"; busy?: boolean; icon?: IconName }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), SPINNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [busy]);
  return (
    <button
      type={type}
      className={`btn ${variantClass[variant]} ${size === "sm" ? "btn-sm" : ""} relative ${className}`}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={(event) => {
        if (busy) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      {...rest}
    >
      {slow && <span className="loading loading-spinner loading-xs absolute" aria-hidden="true" />}
      <span className={`inline-flex items-center gap-1.5 ${slow ? "invisible" : ""}`}>
        {icon && <Icon name={icon} />}
        {children}
      </span>
    </button>
  );
}

export type Tone = "neutral" | "info" | "success" | "warning" | "error";
const badgeTone: Record<Tone, string> = { neutral: "", info: "badge-info", success: "badge-success", warning: "badge-warning", error: "badge-error" };
const alertTone: Record<Tone, string> = { neutral: "", info: "alert-info", success: "alert-success", warning: "alert-warning", error: "alert-error" };
const alertIcon: Record<Tone, IconName> = { neutral: "info", info: "info", success: "success", warning: "warning", error: "error" };

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${badgeTone[tone]}`}>{children}</span>;
}

/** A static message in the page. Errors are announced (role="alert"), the rest are not. */
export function Alert({ tone = "info", title, children }: { tone?: Tone; title?: string; children?: ReactNode }) {
  return (
    <div role={tone === "error" ? "alert" : undefined} className={`alert ${alertTone[tone]} items-start`}>
      <Icon name={alertIcon[tone]} className="mt-0.5" />
      <div>
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <p className="flex items-center gap-2 py-6" role="status">
      <span className="loading loading-spinner" aria-hidden="true" />
      {label}…
    </p>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="py-10 text-center">
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-2 text-base-content/80">{children}</div>}
    </div>
  );
}

export function ErrorState({ title = "Something went wrong", children, onRetry }: { title?: string; children?: ReactNode; onRetry?: () => void }) {
  return (
    <Alert tone="error" title={title}>
      {children}
      {onRetry && (
        <Button size="sm" className="mt-2" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Alert>
  );
}
