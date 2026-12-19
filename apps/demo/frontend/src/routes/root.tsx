// The root route and the start page: sign-in, or the organization picker.
import { useEffect } from "react";
import { createRootRoute, createRoute, Outlet, redirect, useNavigate, useRouter } from "@tanstack/react-router";
import { accountOrigin, auth, customers, platformRoleOf, projects, start, type Organization } from "@saas/api-client";
import { OrganizationPicker, SignInForm, ToastProvider } from "@saas/ui";
import { TopBar } from "../shell.tsx";

/**
 * Demo app routes (TanStack Router, code-based). The organization is in the URL as its slug,
 * /o/$slug/...; the API is called with its code. Records open as side sheets over their list,
 * nested in the URL (/customers/$customerId/projects/$projectId): the deepest valid level wins,
 * an unknown or foreign ID falls back to the level above with a notice. Spring authorizes every
 * request on its own; permissions here only decide what the page offers.
 */

export const rootRoute = createRootRoute({
  component: () => (
    <ToastProvider>
      <div className="min-h-screen bg-base-200">
        <Outlet />
      </div>
    </ToastProvider>
  ),
});

/** Only same-app paths are followed after sign-in. */
const safeRedirect = (value: unknown) => (typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : undefined);

export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const target = safeRedirect(search.redirect);
    return target ? { redirect: target } : {};
  },
  loader: async () => {
    const started = await start().catch(() => null);
    if (!started) return { session: null, organizations: [] as Organization[] };
    return { session: started.session, organizations: started.organizations };
  },
  component: Home,
});

function Home() {
  const { session, organizations } = indexRoute.useLoaderData();
  const { redirect: target } = indexRoute.useSearch();
  const navigate = useNavigate();
  const router = useRouter();

  // Exactly one organization (and no superuser role): open it directly.
  const only = session && platformRoleOf(session) === "user" && organizations.length === 1 ? organizations[0] : undefined;
  useEffect(() => {
    if (only) void navigate({ to: "/o/$slug", params: { slug: only.slug }, replace: true });
  }, [only, navigate]);

  return (
    <>
      <TopBar session={session} />
      <main className="mx-auto flex max-w-3xl flex-col items-center gap-4 p-6">
        {!session ? (
          <>
            <SignInForm
              onSignIn={async (email, password) => {
                await auth.signIn(email, password);
                if (target) await router.history.push(target);
                else await router.invalidate();
              }}
            />
            <p className="text-sm">
              <a className="link" href={`${accountOrigin()}/forgot-password`}>
                Forgot password?
              </a>{" "}
              · New here? Accounts are created from an invitation.
            </p>
          </>
        ) : only ? (
          <p role="status">Opening {only.name}…</p>
        ) : (
          <div className="w-full">
            <OrganizationPicker
              organizations={organizations}
              platformRole={platformRoleOf(session)}
              onSelect={(org) => void navigate({ to: "/o/$slug", params: { slug: org.slug } })}
            />
          </div>
        )}
      </main>
    </>
  );
}
