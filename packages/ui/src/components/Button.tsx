// Buttons, badges, alerts and page states. Every look comes from semantic daisyUI tokens
// (primary, error, base-*), so a new design changes the theme, not these components.
import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
const variantClass: Record<ButtonVariant, string> = {
  primary: "btn-primary",
  secondary: "",
  danger: "btn-error",
  ghost: "btn-ghost",
};

export function Button({
  variant = "secondary",
  size = "md",
  busy,
  className = "",
  children,
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "sm" | "md"; busy?: boolean }) {
  return (
    <button
      type={type}
      className={`btn ${variantClass[variant]} ${size === "sm" ? "btn-sm" : ""} ${className}`}
      aria-busy={busy || undefined}
      disabled={busy || rest.disabled}
      {...rest}
    >
      {busy && <span className="loading loading-spinner loading-xs" aria-hidden="true" />}
      {children}
    </button>
  );
}

export type Tone = "neutral" | "info" | "success" | "warning" | "error";
const badgeTone: Record<Tone, string> = { neutral: "", info: "badge-info", success: "badge-success", warning: "badge-warning", error: "badge-error" };
const alertTone: Record<Tone, string> = { neutral: "", info: "alert-info", success: "alert-success", warning: "alert-warning", error: "alert-error" };

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${badgeTone[tone]}`}>{children}</span>;
}

/** A static message in the page. Errors are announced (role="alert"), the rest are not. */
export function Alert({ tone = "info", title, children }: { tone?: Tone; title?: string; children?: ReactNode }) {
  return (
    <div role={tone === "error" ? "alert" : undefined} className={`alert ${alertTone[tone]} items-start`}>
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
