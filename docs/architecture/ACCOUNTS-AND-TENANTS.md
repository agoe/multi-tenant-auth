# Accounts, superusers and tenant URLs (P2)

Owner decisions of 2026-12-17 (design doc "Superusers, invite-only accounts and tenant URLs"):
the tenant slug goes in the path, superadmins get owner rights in every organization without
becoming members, only superadmins create organizations, invitations expire after 48 hours,
the router is TanStack Router, and superadmins manage members through platform endpoints of
our own. Better Auth facts below were checked in the 1.7.30 source.

## Platform roles
`user.platformRole` (a Better Auth `additionalFields` column, `input: false`, so no API can set
it) is separate from the roles a user has inside an organization:

| Platform role | Business data (`/internal/authorize`) | Platform endpoints |
|---|---|---|
| `user` (default) | Membership and organization role, as before | none |
| `superadmin` | Every permission in every existing organization | all `/platform/*` |
| `superviewer` | Only `read` actions in every existing organization | list organizations and members |

- Superusers are never members. Unknown organizations stay `not_member` (403). Each superuser
  decision is logged (`audit: platform-authorize`, user, role, organization, permissions).
- Set a platform role only with `scripts/platform-user.sh <email> <user|superadmin|superviewer>`;
  the seed creates `superadmin@example.test` and `viewer@example.test` for development.
- We use `additionalFields` instead of Better Auth's admin plugin: we need only the role, and the
  plugin's endpoints (impersonation, bans, user creation) would widen the surface.

## Invite-only accounts
- `emailAndPassword.disableSignUp: true`: `/sign-up/email` answers 400 for everyone.
- `organization.allowUserToCreateOrganization: false`: `/organization/create` is closed to all.
  Better Auth's create always makes the creator owner, so superadmins use
  `/platform/organization/create`, which creates the organization **without members** and mails
  an owner invitation to the address given.
- Invitations: 48 h (`invitationExpiresIn`), re-inviting cancels the earlier one, verified email
  required to accept. The mail link opens the account app at `/invite/<invitationId>`.
- Invitation page: an existing account signs in and accepts with Better Auth's
  `/organization/accept-invitation` (it checks that the signed-in email is the invited one). A new
  user uses our `/invitation/sign-up` (invitation ID, name, password): it checks that the
  invitation is pending and unexpired and that no account exists for the address, creates the
  account **verified** (the mailed link proves the address), signs it in, and the page then
  accepts. Rate limit: 3 per 10 s, like sign-up.
- `/invitation/details?id=` (no session) shows the organization, role, expiry and whether an
  account exists, so the page can offer sign-in or account creation.
- A user can accept invitations from several organizations.

## Organization administration
- Members of an organization use Better Auth's endpoints (`list-members`, `invite-member`,
  `update-member-role`, `remove-member`, `list-invitations`, `cancel-invitation`); Better Auth
  checks their permissions and the last-owner rule.
- Superadmins are not members, so those endpoints refuse them. They use `/platform/organization/`
  `members`, `invite`, `update-member-role`, `remove-member` and `cancel-invitation`, which work on
  Better Auth's tables through its adapter, accept only built-in or that organization's dynamic
  roles, keep at least one owner, and are logged (`audit: platform`). Superviewers may only list.
- The account app's members page uses one client interface for both (`organizationAdmin(session)`
  in `@saas/api-client`).
- A plain member sees the member list read-only; pending invitations are only fetched for owners
  and admins. Nobody changes their own role or membership on the members page.

## Custom roles (role-management policy)
- Owners create, edit and delete custom roles (Better Auth `ac` create/update/delete); admins and
  members can only read them. Superadmins manage them through `/platform/organization/`
  `create-role`, `update-role` and `delete-role`; superviewers read.
- Owners may assign any role. Anyone else may assign or invite with a role only if its permissions
  are a subset of their own, and never `owner` (`roles.ts` before-hook on `update-member-role` and
  `invite-member`; Better Auth itself only protects `owner`).
- Roles cannot be renamed (members would keep the old name); create a new role and reassign.
- A role assigned to members or named by a pending invitation cannot be deleted.
- At most 20 custom roles per organization. Custom roles grant actions of the static vocabulary
  only; `team` is left out while teams are disabled.
- `GET /roles/catalog?organizationId=` returns the vocabulary, every role with its permissions and
  member count, whether the caller may manage roles and which roles the caller may assign. The
  account app's roles page and role pickers use it.
- A role change takes effect on the next request (no session cookie cache).

## Declining invitations
- Signed in as the invited address, the invitation page offers "Accept invitation" and "Decline",
  and the account app's home page lists open invitations with "Decline" (Better Auth
  `list-user-invitations`, `reject-invitation`). Without an account an invitation simply expires
  after 48 hours.

## Tenant URLs and choosing an organization
- Client routes carry the slug: `https://<app>.<domain>/o/<slug>/...`. The SPA resolves the slug
  from the organizations the user can open (memberships, or every organization for superusers);
  API calls use the immutable organization code: `/api/organizations/{org}/...`. Renaming a slug breaks old
  bookmarks, never API calls.
- Opening an app without a slug: exactly one membership opens it directly; otherwise the
  organization picker shows (superusers always see the picker). The last organization used is
  stored in localStorage as a hint only. The header switcher changes the URL.
- A slug the user cannot open shows "No access"; Spring would answer 403 anyway.
- Spring serves `index.html` for client routes (`SpaWebConfig`), never for `api/` or `actuator/`
  paths or missing assets.

## Gateway allowlists
- Every app: sign-in, sign-out, get-session, `organization/list`, `platform/organizations`.
- Account app only: password reset, the invitation routes, member administration and all
  `/platform/*` routes (see `apps/account/backend/src/main/resources/application.yaml`).
