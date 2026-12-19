// The root route and the start page: sign-in, or your invitations and organizations; for
// superadmins also "New organization", a sheet over the start page (/organizations/new).
import { useState } from "react";
import { createRootRoute, createRoute, Link, Outlet, useNavigate, useRouter } from "@tanstack/react-router";
import { FormProvider, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { auth, createOrganization, invitations, platformRoleOf, start, type Organization, type UserInvitation } from "@saas/api-client";
import {
  Alert,
  Button,
  Dialog,
  ErrorSummary,
  FieldIdPrefix,
  FormSection,
  Icon,
  OrganizationPicker,
  SignInForm,
  TextField,
  ToastProvider,
  useSheetForm,
  useToast,
  Wide,
} from "@saas/ui";
import { errorText, fieldError } from "../errors.ts";
import { Card, TopBar } from "../shell.tsx";

export const rootRoute = createRootRoute({
  component: () => (
    <ToastProvider>
      <div className="min-h-screen bg-base-200">
        <Outlet />
      </div>
    </ToastProvider>
  ),
});

/** The start page and the sheets over it share one load. */
export const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "home",
  loader: async () => {
    // One call: session, organizations and open invitations.
    const started = await start(undefined, { invitations: true }).catch(() => null);
    if (!started) return { session: null, organizations: [] as Organization[], pending: [] as UserInvitation[] };
    return { session: started.session, organizations: started.organizations, pending: started.invitations };
  },
  component: Home,
});

export const indexRoute = createRoute({ getParentRoute: () => homeRoute, path: "/", component: () => null });

function Home() {
  const { session, organizations, pending } = homeRoute.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  if (!session) {
    return (
      <>
        <TopBar session={null} />
        <main className="mx-auto flex max-w-xl flex-col gap-4 p-4 sm:p-6">
          <SignInForm
            onSignIn={async (email, password) => {
              await auth.signIn(email, password);
              await router.invalidate();
            }}
          />
          <p>
            <Link to="/forgot-password" className="link">
              Forgot password?
            </Link>{" "}
            · Accounts are created from an invitation.
          </p>
        </main>
      </>
    );
  }
  const superadmin = platformRoleOf(session) === "superadmin";
  return (
    <>
      <TopBar session={session} />
      <main className="mx-auto flex max-w-4xl flex-col gap-6 p-4 sm:p-6">
        {superadmin && (
          <div className="flex justify-end">
            <Link to="/organizations/new" className="btn btn-primary">
              <Icon name="add" /> New organization
            </Link>
          </div>
        )}
        {pending.length > 0 && <PendingInvitations pending={pending} />}
        <OrganizationPicker
          organizations={organizations}
          platformRole={platformRoleOf(session)}
          onSelect={(org) => void navigate({ to: "/o/$slug/members", params: { slug: org.slug } })}
        />
      </main>
      <Outlet />
    </>
  );
}

function PendingInvitations({ pending }: { pending: UserInvitation[] }) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  return (
    <Card title="Your invitations">
      {error && (
        <div className="mb-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      <ul aria-label="Your invitations" className="flex flex-col divide-y divide-base-300">
        {pending.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              <span className="font-medium">{i.organizationName}</span> as {i.role ?? "member"}
            </span>
            <span className="flex flex-wrap gap-2">
              <Link to="/invite/$invitationId" params={{ invitationId: i.id }} className="btn btn-sm btn-primary">
                Open invitation to {i.organizationName}
              </Link>
              <Button
                size="sm"
                onClick={async () => {
                  setError(null);
                  try {
                    await invitations.reject(i.id);
                    toast("success", `Declined the invitation to ${i.organizationName}.`);
                    await router.invalidate();
                  } catch (e) {
                    setError(errorText(e));
                  }
                }}
              >
                Decline invitation to {i.organizationName}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// --- New organization (superadmins) --------------------------------------------------------------

const organizationSchema = z.object({
  name: z.string().trim().min(1, "Required.").max(100, "Too long."),
  slug: z
    .string()
    .trim()
    .min(1, "Required.")
    .max(63, "Too long.")
    .regex(/^[a-z]([a-z0-9-]*[a-z0-9])?$/, "A lowercase letter first, then lowercase letters, digits and dashes."),
  code: z
    .string()
    .trim()
    .refine((v) => v === "" || /^[A-Za-z][A-Za-z0-9]{3}$/.test(v), "A letter first, then three letters or digits."),
  ownerEmail: z.string().trim().min(1, "Required.").max(254, "Too long.").regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Not a valid email address."),
});
type OrganizationValues = z.infer<typeof organizationSchema>;
const ORGANIZATION_LABELS = { name: "Name", slug: "Slug", code: "Code", ownerEmail: "Owner email" };

export const newOrganizationRoute = createRoute({
  getParentRoute: () => homeRoute,
  path: "/organizations/new",
  component: NewOrganizationSheet,
});

function NewOrganizationSheet() {
  const { session } = homeRoute.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const form = useForm<OrganizationValues>({
    resolver: zodResolver(organizationSchema),
    defaultValues: { name: "", slug: "", code: "", ownerEmail: "" },
    mode: "onSubmit",
    shouldFocusError: false,
    reValidateMode: "onChange",
  });
  const { errors, submitCount } = form.formState;
  const close = () => void navigate({ to: "/" });
  const sheet = useSheetForm({
    form,
    path: "/organizations/new",
    describeError: errorText,
    applyFieldErrors: (e) =>
      fieldError(e, { SLUG_TAKEN: "slug", INVALID_SLUG: "slug", CODE_TAKEN: "code", INVALID_CODE: "code" }, (name, error) =>
        form.setError(name as keyof OrganizationValues, error),
      ),
  });
  const allowed = session && platformRoleOf(session) === "superadmin";
  const save = () =>
    sheet.submit(
      async (v) => {
        const result = await createOrganization(v.name, v.slug, v.code.toUpperCase(), v.ownerEmail);
        return () => {
          toast("success", `Created ${result.organization.name} (${result.organization.code}). The owner invitation was sent.`);
          close();
          void router.invalidate();
        };
      },
      { leaves: true },
    );
  return (
    <Dialog
      variant="sheet"
      title="New organization"
      onRequestClose={close}
      footer={
        <>
          <Button onClick={close}>{allowed ? "Cancel" : "Close"}</Button>
          {allowed && (
            <Button variant="primary" busy={sheet.busy} onClick={() => void save()}>
              Create organization
            </Button>
          )}
        </>
      }
    >
      {!allowed ? (
        <Alert tone="info">Only superadmins create organizations.</Alert>
      ) : (
        <>
          {sheet.error && (
            <div className="mb-4">
              <Alert tone="error">{sheet.error}</Alert>
            </div>
          )}
          <FormProvider {...form}>
            <FieldIdPrefix value="organization">
              <form
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  void save();
                }}
                className="flex flex-col gap-4"
              >
                <ErrorSummary errors={errors} submitCount={submitCount} labels={ORGANIZATION_LABELS} />
                <FormSection title="Organization">
                  <Wide>
                    <TextField<OrganizationValues> name="name" label="Name" autoComplete="off" />
                  </Wide>
                  <TextField<OrganizationValues> name="slug" label="Slug" hint="In the address: /o/slug" autoComplete="off" />
                  <TextField<OrganizationValues> name="code" label="Code" hint="4 characters, fixed once created; empty: suggested from the name" autoComplete="off" />
                </FormSection>
                <FormSection title="First owner">
                  <Wide>
                    <TextField<OrganizationValues> name="ownerEmail" label="Owner email" type="email" hint="Gets an invitation to become the owner" autoComplete="off" />
                  </Wide>
                </FormSection>
                <button type="submit" hidden tabIndex={-1} />
              </form>
            </FieldIdPrefix>
          </FormProvider>
        </>
      )}
      {sheet.guardDialog}
    </Dialog>
  );
}
