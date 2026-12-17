// Typed same-origin client shared by every app's SPA. The browser talks only to its own app's
// Spring backend; auth calls go through that app's gateway allowlist (MULTI-APP.md).

/** Status policy (SPRING-SECURITY.md). 401 means: show sign-in. */
export class ApiError extends Error {
  readonly status: number;
  readonly reason: string;
  constructor(status: number, reason: string) {
    super(`${status} ${reason}`);
    this.status = status;
    this.reason = reason;
  }
}

/** The raw CSRF token from Spring's XSRF-TOKEN cookie (host-only, readable by this app's SPA). */
function csrfCookie(): string | undefined {
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith("XSRF-TOKEN="))
    ?.slice("XSRF-TOKEN=".length);
}

/**
 * The header Spring's SPA CSRF support expects: the cookie value, echoed. GET /api/csrf makes
 * Spring issue the cookie when there is none yet.
 */
async function csrfHeader(): Promise<Record<string, string>> {
  let token = csrfCookie();
  if (!token) {
    const res = await fetch("/api/csrf", { credentials: "same-origin" });
    if (!res.ok) throw new ApiError(res.status, "csrf_unavailable");
    token = csrfCookie();
  }
  if (!token) throw new ApiError(403, "csrf_unavailable");
  return { "X-XSRF-TOKEN": decodeURIComponent(token) };
}

async function reasonOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { reason?: string; code?: string; message?: string };
    return body.reason ?? body.code ?? body.message ?? "error";
  } catch {
    return "error";
  }
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", headers: { accept: "application/json" } });
  if (!res.ok) throw new ApiError(res.status, await reasonOf(res));
  return (await res.json()) as T;
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const send = async () =>
    fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", accept: "application/json", ...(await csrfHeader()) },
      body: JSON.stringify(body),
    });
  const res = await send();
  if (!res.ok) throw new ApiError(res.status, await reasonOf(res));
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export interface Session {
  user: { id: string; email: string; name: string; emailVerified: boolean };
  session: { expiresAt: string };
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
}

export const auth = {
  /** null when signed out. */
  getSession: () => apiGet<Session | null>("/api/auth/get-session"),
  signIn: (email: string, password: string) => apiPost<unknown>("/api/auth/sign-in/email", { email, password }),
  signOut: () => apiPost<unknown>("/api/auth/sign-out", {}),
  listOrganizations: () => apiGet<Organization[]>("/api/auth/organization/list"),
};

/** The central account app's origin, derived from this app's host (<app>.<domain> -> account.<domain>). */
export function accountOrigin(): string {
  const { protocol, host } = window.location;
  return `${protocol}//${host.replace(/^[^.]+\./, "account.")}`;
}
