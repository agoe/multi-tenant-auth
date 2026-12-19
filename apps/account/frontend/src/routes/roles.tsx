// Roles of one organization: the list, with "New role" (/roles/new) and one custom role's
// permissions and deletion (/roles/$role) as sheets over it. Owners manage roles; others read.
import { useState } from "react";
import { createRoute, Link, Outlet, useNavigate, useRouter } from "@tanstack/react-router";
import { FormProvider, useController, useForm, useFormContext } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { roles, type Permission, type RoleCatalog } from "@saas/api-client";
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  ErrorSummary,
  FieldIdPrefix,
  FormSection,
  Icon,
  TextField,
  useFieldId,
  useSheetForm,
  useToast,
  Wide,
} from "@saas/ui";
import { errorText, fieldError } from "../errors.ts";
import { Card, PageHeader } from "../shell.tsx";
import { orgRoute, useAdministration } from "./organization.tsx";

/** Better Auth calls role management "ac" (access control). */
const resourceLabel = (resource: string) => (resource === "ac" ? "roles" : resource);

const describe = (permission: Permission) =>
  Object.entries(permission)
    .filter(([, actions]) => actions.length > 0)
    .map(([resource, actions]) => `${resourceLabel(resource)}: ${actions.join(", ")}`)
    .join("; ") || "no permissions";

const customCount = (catalog: RoleCatalog) => catalog.roles.filter((r) => !r.builtIn).length;

export const rolesRoute = createRoute({ getParentRoute: () => orgRoute, path: "roles", component: RolesPage });

function RolesPage() {
  const { organization, admin } = useAdministration();
  const c = admin.catalog;
  const full = customCount(c) >= c.maxRoles;
  return (
    <>
      <PageHeader
        title={`${organization.name}: roles`}
        actions={
          c.canManageRoles &&
          !full && (
            <Link to="/o/$slug/roles/new" params={{ slug: organization.slug }} className="btn btn-primary">
              <Icon name="add" /> New role
            </Link>
          )
        }
      />
      {!c.canManageRoles && <Alert tone="info">Only owners can create or change roles.</Alert>}
      {c.canManageRoles && full && <Alert tone="info">This organization has the maximum of {c.maxRoles} custom roles.</Alert>}
      <Card title="Roles">
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={`Roles of ${organization.name}`}>
          <table className="table">
            <caption className="sr-only">Roles of {organization.name}</caption>
            <thead>
              <tr>
                <th scope="col">Role</th>
                <th scope="col">Permissions</th>
                <th scope="col">Members</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {c.roles.map((r) => (
                <tr key={r.name}>
                  <td className="font-medium">
                    {r.name}
                    {r.builtIn && <span className="ms-2 badge badge-ghost badge-sm">built in</span>}
                  </td>
                  <td>{describe(r.permission)}</td>
                  <td>{r.members}</td>
                  <td className="text-end">
                    {c.canManageRoles && !r.builtIn && (
                      <Link to="/o/$slug/roles/$role" params={{ slug: organization.slug, role: r.name }} className="btn btn-sm">
                        <Icon name="edit" /> Edit {r.name}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Outlet />
    </>
  );
}

const roleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Required.")
    .max(40, "Too long.")
    .regex(/^[a-z][a-z0-9-]*$/, "Lowercase letters, digits and dashes, starting with a letter."),
  permission: z.record(z.string(), z.array(z.string())),
});
type RoleValues = z.infer<typeof roleSchema>;

export const newRoleRoute = createRoute({ getParentRoute: () => rolesRoute, path: "new", component: () => <RoleSheet /> });

export const roleRoute = createRoute({
  getParentRoute: () => rolesRoute,
  path: "$role",
  component: function EditRole() {
    const { role } = roleRoute.useParams();
    return <RoleSheet key={role} name={role} />;
  },
});

/** Create (name undefined) or edit one custom role. */
function RoleSheet({ name }: { name?: string }) {
  const { session, organization, admin } = useAdministration();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const c = admin.catalog;
  const role = name === undefined ? undefined : c.roles.find((r) => r.name === name && !r.builtIn);
  const close = () => void navigate({ to: "/o/$slug/roles", params: { slug: organization.slug } });
  const editable = c.canManageRoles && (name === undefined ? customCount(c) < c.maxRoles : role !== undefined);
  const api = roles(session);
  const form = useForm<RoleValues>({
    resolver: zodResolver(roleSchema),
    defaultValues: { name: name ?? "", permission: Object.fromEntries(Object.keys(c.resources).map((r) => [r, role?.permission[r] ?? []])) },
    mode: "onSubmit",
    shouldFocusError: false,
    reValidateMode: "onChange",
  });
  const { errors, submitCount, isDirty } = form.formState;
  const sheet = useSheetForm({
    form,
    path: `/o/${organization.slug}/roles/${name ?? "new"}`,
    describeError: errorText,
    applyFieldErrors: (e) =>
      fieldError(e, { ROLE_NAME_IS_ALREADY_TAKEN: "name", INVALID_ROLE_NAME: "name" }, (field, error) => form.setError(field as keyof RoleValues, error)),
  });
  const permissionOf = (values: RoleValues): Permission =>
    Object.fromEntries(Object.entries(values.permission).filter(([, actions]) => actions.length > 0));
  const save = () =>
    sheet.submit(
      async (v) => {
        if (role) await api.update(organization.id, role.name, permissionOf(v));
        else await api.create(organization.id, v.name.toLowerCase(), permissionOf(v));
        return () => {
          toast("success", role ? `Saved ${role.name}.` : `Created role ${v.name.toLowerCase()}.`);
          close();
          void router.invalidate();
        };
      },
      { leaves: true },
    );
  const remove = async () => {
    if (!role) return;
    await sheet.run(
      async () => {
        await api.remove(organization.id, role.name);
        return () => {
          toast("success", `Deleted ${role.name}.`);
          close();
          void router.invalidate();
        };
      },
      { leaves: true },
    );
    setConfirmDelete(false);
  };

  if (name !== undefined && !role) {
    return (
      <Dialog variant="sheet" title="Role" onRequestClose={close} footer={<Button onClick={close}>Close</Button>}>
        <Alert tone="info">{organization.name} has no custom role named {name}.</Alert>
      </Dialog>
    );
  }
  return (
    <Dialog
      variant="sheet"
      title={role ? `Role ${role.name}` : "New role"}
      onRequestClose={close}
      footer={
        <>
          {role && editable && (
            <Button variant="danger" icon="delete" className="me-auto" disabled={role.members > 0} onClick={() => setConfirmDelete(true)}>
              Delete {role.name}
            </Button>
          )}
          <Button onClick={close}>{editable ? "Cancel" : "Close"}</Button>
          {editable && (
            <Button variant="primary" busy={sheet.busy} disabled={role !== undefined && !isDirty} onClick={() => void save()}>
              {role ? `Save ${role.name}` : "Create role"}
            </Button>
          )}
        </>
      }
    >
      {!editable && (
        <div className="mb-4">
          <Alert tone="info">{c.canManageRoles ? `This organization has the maximum of ${c.maxRoles} custom roles.` : "Only owners can create or change roles."}</Alert>
        </div>
      )}
      {role && role.members > 0 && editable && (
        <div className="mb-4">
          <Alert tone="info">
            {role.members} member(s) have this role, so it cannot be deleted. Changes apply to them on their next request.
          </Alert>
        </div>
      )}
      {sheet.error && (
        <div className="mb-4">
          <Alert tone="error">{sheet.error}</Alert>
        </div>
      )}
      <FormProvider {...form}>
        <FieldIdPrefix value="role">
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (editable) void save();
            }}
          >
            <ErrorSummary errors={errors} submitCount={submitCount} labels={{ name: "Role name" }} />
            <fieldset disabled={!editable} className="flex flex-col gap-4">
              {!role && (
                <FormSection title="Role">
                  <Wide>
                    <TextField<RoleValues> name="name" label="Role name" hint="Lowercase letters, digits and dashes; cannot be renamed later" autoComplete="off" />
                  </Wide>
                </FormSection>
              )}
              <FormSection title="Permissions" columns={2}>
                {Object.entries(c.resources).map(([resource, actions]) => (
                  <PermissionGroup key={resource} resource={resource} actions={actions} roleName={role?.name ?? "the new role"} />
                ))}
              </FormSection>
            </fieldset>
            <button type="submit" hidden tabIndex={-1} />
          </form>
        </FieldIdPrefix>
      </FormProvider>
      {confirmDelete && role && (
        <ConfirmDialog
          title={`Delete the role ${role.name}?`}
          confirmLabel="Yes, delete"
          cancelLabel="Keep it"
          danger
          busy={sheet.busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirmDelete(false)}
        >
          <p>This cannot be undone.</p>
        </ConfirmDialog>
      )}
      {sheet.guardDialog}
    </Dialog>
  );
}

/** The actions of one resource as checkboxes, kept as an array of action names. */
function PermissionGroup({ resource, actions, roleName }: { resource: string; actions: string[]; roleName: string }) {
  const { control } = useFormContext<RoleValues>();
  const { field } = useController({ control, name: `permission.${resource}` });
  const id = useFieldId()(`permission.${resource}`);
  const chosen = (field.value as string[] | undefined) ?? [];
  return (
    <fieldset className="fieldset" aria-label={`${resourceLabel(resource)} permissions of ${roleName}`}>
      <legend className="fieldset-legend capitalize">{resourceLabel(resource)}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {actions.map((action) => (
          <label key={action} className="inline-flex cursor-pointer items-center gap-2" htmlFor={`${id}-${action}`}>
            <input
              id={`${id}-${action}`}
              type="checkbox"
              className="checkbox checkbox-sm checkbox-primary"
              checked={chosen.includes(action)}
              onChange={(e) => field.onChange(e.target.checked ? [...chosen, action] : chosen.filter((a) => a !== action))}
              onBlur={field.onBlur}
            />
            <span>
              <span className="sr-only">{resourceLabel(resource)} </span>
              {action}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
