import { ApiError } from "@saas/api-client";

/** Better Auth and /platform error codes, as sentences. */
const KNOWN: Record<string, string> = {
  LAST_OWNER: "An organization needs at least one owner.",
  ALREADY_A_MEMBER: "This user is already a member.",
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: "This user is already a member.",
  USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: "This address already has a pending invitation.",
  SLUG_TAKEN: "This slug is already in use.",
  INVALID_SLUG: "A lowercase letter first, then lowercase letters, digits and dashes.",
  CODE_TAKEN: "This code is already in use.",
  INVALID_CODE: "A letter first, then three letters or digits.",
  INVITATION_NOT_FOUND: "This invitation is invalid, used or expired.",
  ACCOUNT_EXISTS: "An account exists for this address. Sign in to accept.",
  ROLE_EXCEEDS_YOUR_PERMISSIONS: "You can only assign roles that do not exceed your own permissions.",
  ROLE_IS_ASSIGNED_TO_MEMBERS: "Members have this role. Give them another role first.",
  ROLE_IS_USED_BY_INVITATIONS: "Pending invitations use this role. Cancel them first.",
  ROLE_NAME_IS_ALREADY_TAKEN: "A role with this name exists.",
  INVALID_ROLE_NAME: "Lowercase letters, digits and dashes, starting with a letter.",
  TOO_MANY_ROLES: "This organization has the maximum number of roles.",
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER: "You are not allowed to change this member.",
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER: "You are not allowed to remove this member.",
};

/** One sentence for a failed request, for the alert above a form or list. */
export function errorText(e: unknown): string {
  if (!(e instanceof ApiError)) return "The request failed. Try again.";
  if (KNOWN[e.reason]) return KNOWN[e.reason]!;
  switch (e.status) {
    case 401:
      return "Your session has ended. Sign in again.";
    case 403:
      return "You are not allowed to do this.";
    case 429:
      return "Too many requests. Wait a moment and try again.";
    default:
      return `The request failed (${e.status}). Try again.`;
  }
}

/**
 * Puts a known server error on its field (true when it did), so the message appears where the
 * user fixes it. `fields` maps error codes to field names of the form.
 */
export function fieldError(e: unknown, fields: Record<string, string>, setError: (name: string, error: { message: string }) => void): boolean {
  if (!(e instanceof ApiError)) return false;
  const name = fields[e.reason];
  if (!name) return false;
  setError(name, { message: KNOWN[e.reason] ?? "Not valid." });
  return true;
}
