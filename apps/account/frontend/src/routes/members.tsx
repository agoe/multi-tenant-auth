// Members of one organization: the list and pending invitations, with "Invite member"
// (/members/invite) and one member's role and removal (/members/$memberId) as sheets over it.
import { useState } from "react";
import { createRoute, Link, Outlet, useNavigate, useRouter } from "@tanstack/react-router";
import { FormProvider, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { organizationAdmin, platformRoleOf, type MemberRow } from "@saas/api-client";
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  ErrorSummary,
  FieldIdPrefix,
  FormSection,
  Icon,
  SelectField,
  TextField,
  useSheetForm,
  useToast,
  Wide,
} from "@saas/ui";
import { errorText, fieldError } from "../errors.ts";
import { Card, PageHeader } from "../shell.tsx";
import { orgRoute, useAdministration } from "./organization.tsx";

export const membersRoute = createRoute({ getParentRoute: () => orgRoute, path: "members", component: MembersPage });

function MembersPage() {
  const { session, organization, admin } = useAdministration();
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<{ id: string; email: string } | null>(null);
  const superviewer = platformRoleOf(session) === "superviewer";
  const plainMember = !superviewer && admin.invitations === null;
  const manageable = (m: MemberRow) => manages(admin, m, session.user.id);

  const cancelInvitation = async () => {
    if (!cancelling) return;
    setError(null);
    try {
      await organizationAdmin(session).cancelInvitation(cancelling.id);
      toast("success", `Cancelled the invitation for ${cancelling.email}.`);
      await router.invalidate();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCancelling(null);
    }
  };

  return (
    <>
      <PageHeader
        title={`${organization.name}: members`}
        actions={
          admin.canInvite && (
            <Link to="/o/$slug/members/invite" params={{ slug: organization.slug }} className="btn btn-primary">
              <Icon name="invite" /> Invite member
            </Link>
          )
        }
      />
      {superviewer && <Alert tone="info">Read-only view.</Alert>}
      {plainMember && <Alert tone="info">Only owners and admins of {organization.name} can invite or manage members.</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      <Card title="Members">
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={`Members of ${organization.name}`}>
          <table className="table">
            <caption className="sr-only">Members of {organization.name}</caption>
            <thead>
              <tr>
                <th scope="col">Email</th>
                <th scope="col">Name</th>
                <th scope="col">Role</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {admin.members.map((m) => (
                <tr key={m.id}>
                  <td className="break-all">
                    {m.email}
                    {m.userId === session.user.id && " (you)"}
                  </td>
                  <td>{m.name}</td>
                  <td>
                    <span className="badge badge-soft badge-primary">{m.role}</span>
                  </td>
                  <td className="text-end">
                    {manageable(m) && (
                      <Link to="/o/$slug/members/$memberId" params={{ slug: organization.slug, memberId: m.id }} className="btn btn-sm">
                        <Icon name="member" /> Manage {m.email}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {admin.invitations && (
        <Card title="Pending invitations">
          {admin.invitations.length === 0 ? (
            <p>None.</p>
          ) : (
            <ul aria-label="Pending invitations" className="flex flex-col divide-y divide-base-300">
              {admin.invitations.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium break-all">{i.email}</span> as {i.role ?? "member"}, until{" "}
                    {new Date(i.expiresAt).toLocaleString()}
                  </span>
                  {admin.canCancelInvitations && (
                    <Button size="sm" variant="ghost" icon="delete" className="text-error" onClick={() => setCancelling({ id: i.id, email: i.email })}>
                      Cancel invitation for {i.email}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {cancelling && (
        <ConfirmDialog
          title={`Cancel the invitation for ${cancelling.email}?`}
          confirmLabel="Yes, cancel it"
          cancelLabel="Keep"
          danger
          onConfirm={() => void cancelInvitation()}
          onCancel={() => setCancelling(null)}
        >
          <p>The invitation link stops working.</p>
        </ConfirmDialog>
      )}
      <Outlet />
    </>
  );
}

/**
 * Whether the caller may change this member: not themselves (that is "leave", not "remove"), and
 * only a member whose role they could assign (an admin cannot change an owner).
 */
function manages(admin: ReturnType<typeof useAdministration>["admin"], m: MemberRow, self: string) {
  return m.userId !== self && (admin.canUpdateMembers || admin.canRemoveMembers) && admin.catalog.assignable.includes(m.role);
}

const roleOptions = (roles: string[]) => roles.map((r) => ({ value: r, label: r }));

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// --- Invite --------------------------------------------------------------------------------------

const inviteSchema = z.object({
  email: z.string().trim().min(1, "Required.").max(254, "Too long.").regex(EMAIL, "Not a valid email address."),
  role: z.string().min(1, "Required."),
});
type InviteValues = z.infer<typeof inviteSchema>;

export const inviteRoute = createRoute({ getParentRoute: () => membersRoute, path: "invite", component: InviteSheet });

function InviteSheet() {
  const { session, organization, admin } = useAdministration();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const assignable = admin.catalog.assignable;
  const form = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: "", role: assignable.includes("member") ? "member" : (assignable[0] ?? "") },
    mode: "onSubmit",
    shouldFocusError: false,
    reValidateMode: "onChange",
  });
  const { errors, submitCount } = form.formState;
  const close = () => void navigate({ to: "/o/$slug/members", params: { slug: organization.slug } });
  const sheet = useSheetForm({
    form,
    path: `/o/${organization.slug}/members/invite`,
    describeError: errorText,
    applyFieldErrors: (e) =>
      fieldError(
        e,
        { ALREADY_A_MEMBER: "email", USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: "email", USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: "email", ROLE_EXCEEDS_YOUR_PERMISSIONS: "role" },
        (name, error) => form.setError(name as keyof InviteValues, error),
      ),
  });
  const save = () =>
    sheet.submit(
      async (v) => {
        await organizationAdmin(session).invite(organization.id, v.email, v.role);
        return () => {
          toast("success", `Invitation sent to ${v.email}.`);
          close();
          void router.invalidate();
        };
      },
      { leaves: true },
    );
  return (
    <Dialog
      variant="sheet"
      title="Invite member"
      onRequestClose={close}
      footer={
        <>
          <Button onClick={close}>{admin.canInvite ? "Cancel" : "Close"}</Button>
          {admin.canInvite && (
            <Button variant="primary" busy={sheet.busy} onClick={() => void save()}>
              Send invitation
            </Button>
          )}
        </>
      }
    >
      {!admin.canInvite ? (
        <Alert tone="info">You cannot invite members to {organization.name}.</Alert>
      ) : (
        <>
          {sheet.error && (
            <div className="mb-4">
              <Alert tone="error">{sheet.error}</Alert>
            </div>
          )}
          <FormProvider {...form}>
            <FieldIdPrefix value="invite">
              <form
                noValidate
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save();
                }}
              >
                <ErrorSummary errors={errors} submitCount={submitCount} labels={{ email: "Email", role: "Role" }} />
                <FormSection title="Invitation">
                  <Wide>
                    <TextField<InviteValues> name="email" label="Email" type="email" hint="The invitation link is valid for 48 hours" autoComplete="off" />
                  </Wide>
                  <SelectField<InviteValues> name="role" label="Role" options={roleOptions(assignable)} />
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

// --- One member ----------------------------------------------------------------------------------

const memberSchema = z.object({ role: z.string().min(1, "Required.") });
type MemberValues = z.infer<typeof memberSchema>;

export const memberRoute = createRoute({ getParentRoute: () => membersRoute, path: "$memberId", component: MemberSheet });

function MemberSheet() {
  const { session, organization, admin } = useAdministration();
  const { memberId } = memberRoute.useParams();
  const member = admin.members.find((m) => m.id === memberId);
  const navigate = useNavigate();
  const close = () => void navigate({ to: "/o/$slug/members", params: { slug: organization.slug } });
  if (!member) {
    return (
      <Dialog variant="sheet" title="Member" onRequestClose={close} footer={<Button onClick={close}>Close</Button>}>
        <Alert tone="info">This member is not in {organization.name} (any more).</Alert>
      </Dialog>
    );
  }
  return <MemberForm key={member.id} member={member} editable={manages(admin, member, session.user.id)} onClose={close} />;
}

function MemberForm({ member, editable, onClose }: { member: MemberRow; editable: boolean; onClose: () => void }) {
  const { session, organization, admin } = useAdministration();
  const router = useRouter();
  const toast = useToast();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const canUpdate = editable && admin.canUpdateMembers;
  const canRemove = editable && admin.canRemoveMembers;
  const form = useForm<MemberValues>({
    resolver: zodResolver(memberSchema),
    defaultValues: { role: member.role },
    mode: "onSubmit",
    shouldFocusError: false,
  });
  const { isDirty } = form.formState;
  const api = organizationAdmin(session);
  const sheet = useSheetForm({
    form,
    path: `/o/${organization.slug}/members/${member.id}`,
    describeError: errorText,
    applyFieldErrors: (e) =>
      fieldError(e, { ROLE_EXCEEDS_YOUR_PERMISSIONS: "role", LAST_OWNER: "role" }, (name, error) => form.setError(name as keyof MemberValues, error)),
  });
  const save = () =>
    sheet.submit(
      async (v) => {
        await api.updateRole(organization.id, member.id, v.role);
        return () => {
          toast("success", `${member.email} is now ${v.role}.`);
          onClose();
          void router.invalidate();
        };
      },
      { leaves: true },
    );
  const remove = async () => {
    await sheet.run(
      async () => {
        await api.remove(organization.id, member.id);
        return () => {
          toast("success", `Removed ${member.email} from ${organization.name}.`);
          onClose();
          void router.invalidate();
        };
      },
      { leaves: true },
    );
    setConfirmRemove(false);
  };
  return (
    <Dialog
      variant="sheet"
      title={member.email ?? "Member"}
      onRequestClose={onClose}
      footer={
        <>
          {canRemove && (
            <Button variant="danger" icon="delete" className="me-auto" onClick={() => setConfirmRemove(true)}>
              Remove {member.email}
            </Button>
          )}
          <Button onClick={onClose}>{canUpdate ? "Cancel" : "Close"}</Button>
          {canUpdate && (
            <Button variant="primary" busy={sheet.busy} disabled={!isDirty} onClick={() => void save()}>
              Save
            </Button>
          )}
        </>
      }
    >
      {!editable && (
        <div className="mb-4">
          <Alert tone="info">Read-only: you cannot change this member.</Alert>
        </div>
      )}
      {sheet.error && (
        <div className="mb-4">
          <Alert tone="error">{sheet.error}</Alert>
        </div>
      )}
      <FormProvider {...form}>
        <FieldIdPrefix value="member">
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (canUpdate) void save();
            }}
          >
            <FormSection title="Member">
              <div>
                <p className="fieldset-legend">Name</p>
                <p>{member.name || "–"}</p>
              </div>
              <div>
                <p className="fieldset-legend">Email</p>
                <p className="break-all">{member.email}</p>
              </div>
            </FormSection>
            <fieldset disabled={!canUpdate}>
              <FormSection title="Membership">
                <SelectField<MemberValues> name="role" label="Role" options={roleOptions(canUpdate ? admin.catalog.assignable : [member.role])} />
              </FormSection>
            </fieldset>
            <button type="submit" hidden tabIndex={-1} />
          </form>
        </FieldIdPrefix>
      </FormProvider>
      {confirmRemove && (
        <ConfirmDialog
          title={`Remove ${member.email} from ${organization.name}?`}
          confirmLabel="Yes, remove"
          cancelLabel="Keep"
          danger
          busy={sheet.busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirmRemove(false)}
        >
          <p>They lose access to {organization.name} at once.</p>
        </ConfirmDialog>
      )}
      {sheet.guardDialog}
    </Dialog>
  );
}
