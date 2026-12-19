// Password recovery: the request form and the page the mailed link opens.
import type { ReactNode } from "react";
import { createRoute, Link } from "@tanstack/react-router";
import { apiPost } from "@saas/api-client";
import { field, useAction } from "../forms.ts";
import { TopBar } from "../shell.tsx";
import { rootRoute } from "./home.tsx";

const Page = ({ children }: { children: ReactNode }) => (
  <>
    <TopBar session={null} />
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-4 sm:p-6">{children}</main>
  </>
);

export const forgotRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forgot-password",
  component: function ForgotPassword() {
    const { message, busy, onSubmit } = useAction(async (form) => {
      await apiPost("/api/auth/request-password-reset", {
        email: field(form, "email"),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      return "If the address belongs to an account, a reset link is on its way.";
    });
    return (
      <Page>
      <section className="card bg-base-100 shadow-sm p-6 flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Forgot password</h2>
        <form className="flex flex-col gap-3" onSubmit={onSubmit}>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Email <input className="input w-full" name="email" type="email" required autoComplete="email" />
          </label>
          <button type="submit" className="btn btn-primary self-start" disabled={busy}>
            Send reset link
          </button>
        </form>
        {message && <p role="status" className="alert alert-success">{message}</p>}
      </section>
      </Page>
    );
  },
});

export const resetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset-password",
  validateSearch: (search: Record<string, unknown>): { token?: string; error?: string } => ({
    ...(typeof search.token === "string" ? { token: search.token } : {}),
    ...(typeof search.error === "string" ? { error: search.error } : {}),
  }),
  component: function ResetPassword() {
    const { token, error } = resetRoute.useSearch();
    const { message, busy, onSubmit } = useAction(async (form) => {
      await apiPost("/api/auth/reset-password", { token, newPassword: String(form.get("password")) });
      return "Password changed. All sessions were signed out; sign in again.";
    });
    if (error || !token)
      return (
        <Page>
          <p role="alert" className="alert alert-error">This reset link is invalid or has expired.</p>
        </Page>
      );
    return (
      <Page>
      <section className="card bg-base-100 shadow-sm p-6 flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Choose a new password</h2>
        <form className="flex flex-col gap-3" onSubmit={onSubmit}>
          <label className="flex flex-col gap-1 text-sm font-medium">
            New password <input className="input w-full" name="password" type="password" required minLength={8} autoComplete="new-password" />
          </label>
          <button type="submit" className="btn btn-primary self-start" disabled={busy}>
            Change password
          </button>
        </form>
        {message && <p role="status" className="alert alert-success">{message}</p>}
        <p>
          <Link to="/" className="link">Sign in</Link>
        </p>
      </section>
      </Page>
    );
  },
});
