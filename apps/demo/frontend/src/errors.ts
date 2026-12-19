import { ApiError } from "@saas/api-client";

/** One sentence for a failed request, for the alert above a form or list. */
export function describeError(e: unknown, thing = "customer"): string {
  if (!(e instanceof ApiError)) return "The request failed. Try again.";
  switch (e.status) {
    case 401:
      return "Your session has ended. Sign in again.";
    case 403:
      return "You are not allowed to do this in this organization.";
    case 409:
      return e.reason === "has_projects"
        ? `This customer still has ${String(e.body.projects ?? "some")} project(s). Delete them first.`
        : `Someone else changed this ${thing} in the meantime.`;
    case 404:
      return `This ${thing} does not exist in this organization.`;
    case 422:
      return "Please correct the marked fields.";
    case 429:
      return "Too many requests. Wait a moment and try again.";
    default:
      return "The request failed. Try again.";
  }
}

const MESSAGES: Record<string, string> = {
  required: "Required.",
  too_long: "Too long.",
  too_many: "Too many entries.",
  too_large: "Too large.",
  not_found: "This customer does not exist in this organization.",
  immutable: "A project stays with its customer.",
};

/** The message for a server field error (422), by field and code. */
export function describeFieldError(field: string, code: string): string {
  if (code === "invalid") {
    if (field.endsWith("email")) return "Not a valid email address.";
    if (field.endsWith("phone")) return "Not a valid phone number.";
    if (field === "budget") return "Not a valid amount.";
    return "Not a valid choice.";
  }
  return MESSAGES[code] ?? "Invalid.";
}

/** A 409 for a stale version: the server's current version, else null. */
export const staleVersionOf = (e: unknown): string | null =>
  e instanceof ApiError && e.status === 409 && typeof e.body.currentVersion === "string" ? e.body.currentVersion : null;
