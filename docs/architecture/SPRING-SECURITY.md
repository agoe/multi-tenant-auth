# Spring Security integration

The browser talks same-origin HTTPS to Nginx; Nginx proxies everything to Spring. Session cookies are HttpOnly, Secure and set by Better Auth (`__Secure-` prefix under HTTPS). Spring is the only caller of the auth service.

## Auth gateway
Spring forwards an explicit allowlist of `(method, path)` pairs under `/api/auth/*` to a fixed upstream URL. Each app lists its own pairs in `saas.auth-gateway.routes` (implementation: `platform/security` `AuthGatewayController`); the account app forwards the account routes, other apps only sign-in, sign-out, get-session and what their UI needs ([MULTI-APP](MULTI-APP.md)). Everything else is 404. `/internal/*` is never forwarded.
- Bounded body size, connect and read timeouts, no redirect following.
- Preserve status codes and every `Set-Cookie` header; forward the `Cookie` and `Origin` headers unchanged.
- Never log cookies, bodies or Authorization headers.

## Forwarding header policy
The r1 rule "do not trust browser-supplied forwarding headers" left Better Auth without a client IP for rate limiting and without a defined Origin. r2 fixes it:
1. Nginx is the only trusted proxy. It overwrites `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` with its own values.
2. Spring uses `server.forward-headers-strategy=native` and trusts only Nginx's address.
3. On every upstream call Spring removes all inbound `X-Forwarded-*`, `Forwarded` and `X-Real-IP` headers, then sets `X-Real-IP` to the resolved client address. Better Auth reads only that header.
4. `Origin` is passed through; Better Auth checks it against `trustedOrigins`.

## Request guard, headers and limits (P3)
- `RequestGuardFilter` (before CSRF) on state-changing requests under `/api/`: a browser request
  marked `Sec-Fetch-Site: cross-site` or `same-site` (another app of the shared domain) is 403
  `cross_site`; a declared body over `saas.request-guard.max-body-bytes` (256 KiB) is 413; a body
  without a declared length is 411. Requests without fetch metadata (non-browsers) go on to CSRF.
- Security headers on every response: strict CSP (`CONTENT_SECURITY_POLICY` in `SecurityConfig`:
  only `'self'`, no inline scripts or styles, no eval, `frame-ancestors 'none'`), `X-Frame-Options:
  DENY`, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a Permissions-Policy, and
  same-origin COOP and CORP. HSTS comes from nginx. React's `style` props go through the CSSOM and
  are not affected by `style-src`.
- Timeouts: auth calls 2 s connect, 5 s (authorize) or 10 s (gateway) read; Tomcat drops idle
  connections after 20 s; nginx gives Spring 30 s. Bodies: nginx 1 MiB, the guard 256 KiB, the auth
  gateway 64 KiB, the auth service 64 KiB (`/api/auth`) and 16 KiB (`/internal`).

## CSRF
Spring Security's SPA CSRF support (`csrf { it.spa() }`, Spring Security 7; the 7.2 Kotlin DSL has no `spa()`) protects all state-changing requests, including forwarded auth routes such as sign-in. `GET /api/csrf` makes Spring issue the `XSRF-TOKEN` cookie (host-only, per app); the SPA echoes the cookie value in `X-XSRF-TOKEN` (`packages/api-client`). No blanket exemptions. Better Auth's own origin check stays enabled as a second layer.

## Request lifecycle (business endpoints)
1. Route `/api/organizations/{org}/...` names the organization by its code (`ACME`, see [Multi-tenancy](MULTI-TENANCY.md)) and declares the required permission, for example `customer:update`. A malformed code is 404 before any call.
2. `TenantAuthorizationInterceptor` (handlers declare `@RequiresPermission(resource, action)`; a handler without it is refused) calls `POST /internal/authorize` with the forwarded cookie, the service token, `organizationCode` and the permission. Spring MVC, blocking `HttpClient`; Spring caches nothing. The auth service answers from its own cache, which database notifications keep exact ([AUTH-SERVICE](AUTH-SERVICE.md#authorization-cache)).
3. Map the result: no session → 401; `not_member` or `missing_permission` → 403; timeout, connection failure or 5xx → 503; malformed response → 503 and alert. Fail closed in every unhandled case.
4. On success, check that the answer names the requested code, then build a request-scoped `TenantPrincipal(userId, organizationId, org)`: the organization from the route that was authorized, never from the body or the session's active organization. `org` (the code) is the tenant key of every business query.
5. Services and repositories enforce resource ownership; a resource from another tenant is 404 (see [Multi-tenancy](MULTI-TENANCY.md)).

```kotlin
data class TenantPrincipal(val userId: String, val organizationId: String, val org: String)
```
Do not propagate the security context to async tasks without explicit design. No independent Spring login session.

## Status policy
| Situation | Status |
|---|---|
| No or expired session | 401; the SPA redirects to sign-in with a same-origin return path |
| Authenticated, not a member of the organization, or an unknown code | 403 |
| Malformed organization code in the path | 404 |
| Member without the permission | 403 |
| Resource missing or owned by another organization | 404 (nested client routes fall back to the valid ancestor prefix) |
| Stale `version` on update or delete | 409, edits preserved on the client |
| Validation failure | 422 with errors keyed by field name |
| Auth service unreachable or erroring | 503 |
The SPA renders themed 403, 404 and 503 states. Spring serves `index.html` for client routes under `/o/**` and other non-API paths.

## Performance
Each protected request costs one internal HTTP call. The auth service answers it from its cache without reading a table (one `SELECT 1` barrier), in 1 to 2 ms locally; revocation stays immediate because Postgres triggers evict changed entries before the next request is answered. Measurements in [PROJECT-STATUS](../PROJECT-STATUS.md) (P4 part 2a); `AuthorizationLatencyTest` guards the p95.

## Tests
Login/logout through the gateway, cookie forwarding with multiple `Set-Cookie`, CSRF missing or wrong, disallowed auth routes, `/internal/*` unreachable from outside, spoofed `X-Forwarded-For` and `X-Real-IP`, untrusted Origin, expired session, membership and role revocation on the next request, two tabs in different organizations, auth outage, forged `orgId`. JWT is deferred.
