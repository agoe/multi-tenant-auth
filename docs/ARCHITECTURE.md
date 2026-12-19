# Master architecture — Spring SaaS prototype

Status: revised baseline (r5) | 2026-12-17. Changes in each revision and their reasons are in [REVIEW-CHANGES](REVIEW-CHANGES.md).

## Goal
Build a clean reference SaaS with a minimal production JavaScript server footprint, typed TSX composition, strong tenant isolation and reusable form infrastructure. Dependency counts and vulnerability reports are measurements, not guarantees of security.

```mermaid
flowchart TD
 B[Browser: React TSX SPA] -->|HTTPS, same origin| N[Nginx: TLS, only public listener]
 N --> S[Spring Boot: static assets, REST, auth gateway]
 S -->|Allowlisted public auth routes, forwarded| A[Private Better Auth Node service]
 S -->|/internal/authorize, /internal/permissions, service token| A
 S --> D[(PostgreSQL schema per app, e.g. demo)]
 A --> E[(PostgreSQL schema auth)]
```

## Decisions
- **React + TypeScript + Vite SPA** (owner decision 2026-12-17); no Next.js or Node at runtime. Tailwind and daisyUI are the styling base. Whether our own React components suffice or a behaviour library such as Preline is needed is an open evaluation in P5 (see [Frontend](architecture/FRONTEND.md)).
- **[modern-spring-ui](architecture/MODERN-SPRING-UI.md) is the functional reference:** the owner's server-rendered starter defines the features, behaviour rules and quality bar the React UI must meet. Its Thymeleaf/Alpine implementation is not reused.
- **Supply chain:** Gradle dependency locks and wrapper integrity; artifact checksum verification skipped, as in modern-spring-ui ADR 0026 (owner decision 2026-12-17).
- Spring Boot/Kotlin on Spring MVC (servlet, not WebFlux), Spring Security, Spring Data JPA, PostgreSQL; server-authoritative validation. Hibernate maintains the business schema for now (`ddl-auto=update` in an explicit step with the migration role; runtime `validate`). Flyway is deferred (owner decision 2026-12-17).
- Better Auth with a direct pg Pool, organization plugin and dynamic access control. No Drizzle. The auth schema is created by the Better Auth CLI; the business schema by the Hibernate schema-update step. Separate database roles per schema, and separate migration and runtime roles.
- Session-first integration: opaque session cookie, authoritative session and permission check on every protected request, fail closed. Better Auth's cookie cache off. No JWT initially. The auth service answers the per-request check from its own cache, which Postgres notifications keep exact, so revocation is still immediate ([AUTH-SERVICE](architecture/AUTH-SERVICE.md#authorization-cache)).
- **One internal authorization call per request.** The auth service exposes `POST /internal/authorize`, which validates the session and evaluates permissions for an explicit organization using Better Auth server APIs. Spring never forwards `/internal/*` and never reads auth tables.
- Organization is explicit in business URLs (`/api/organizations/{org}/...` with the organization code for the API, `/o/{slug}/...` for client routes). The session's active organization is never used for business authorization. Better Auth owns identity, memberships and roles; Spring owns business authorization enforcement and data isolation.
- Fixed HTTP status policy: 401 unauthenticated (the SPA redirects to sign-in), 403 not a member or missing permission, 404 resource not found in this organization (including resources owned by other tenants), 409 stale version, 422 validation errors keyed by field, 503 auth service unavailable.
- **Business IDs:** application-assigned, immutable 24-hex ObjectId strings, the same convention as modern-spring-ui (owner decision 2026-12-17).
- Sample domain: tenant-owned customers and projects, with read/create/update/delete permissions and optimistic locking.
- Local development uses an existing local PostgreSQL install, no Docker; all services run as local processes behind a local Nginx with TLS; automated tests use a throwaway database per run on the same install, so cookies, CSRF and origin behaviour match production.
- **Several apps, one identity** (owner decision 2026-12-17): apps on subdomains share one login session through a parent-domain cookie and one Better Auth service. Each app has its own sign-in dialog; a central account app owns sign-up, verification, recovery and account administration. Monorepo with a Gradle multi-project build: `build-logic`, `platform/*`, `apps/<name>`. See [Multi-app](architecture/MULTI-APP.md).
- Teams deferred until core acceptance; migration of the existing SaaS is a separate initiative.

## Detailed design
| Document | Purpose |
|---|---|
| [Requirements](REQUIREMENTS.md) | Scope and constraints |
| [Roadmap](ROADMAP.md) | Milestones and gates |
| [Status](PROJECT-STATUS.md) | Verified progress |
| [Review changes](REVIEW-CHANGES.md) | What each revision changed and why; verified vendor facts |
| [Auth service](architecture/AUTH-SERVICE.md) | Better Auth, PostgreSQL, roles, internal authorize |
| [Spring Security](architecture/SPRING-SECURITY.md) | Gateway, headers, CSRF, request lifecycle |
| [Multi-app](architecture/MULTI-APP.md) | Several apps, shared session, account app, repository layout |
| [Multi-tenancy](architecture/MULTI-TENANCY.md) | Persistence and isolation |
| [Frontend](architecture/FRONTEND.md) | React structure, forms, component spike, dev workflow |
| [modern-spring-ui](architecture/MODERN-SPRING-UI.md) | Functional reference: features and behaviour to implement |
| [Deployment](architecture/DEPLOYMENT-SECURITY.md) | Security and operations |
| [Acceptance](testing/ACCEPTANCE-CRITERIA.md) | Test gates |
| [Migration](future/MIGRATION.md) | Separate future initiative |

## Open decisions
| Decision | Needed by | Proposed default |
|---|---|---|
| Pinned versions | P0 | Latest releases seen on 2026-12-17: Pinned in P0 (see PROJECT-STATUS): Spring Boot 4.2.0, Kotlin 2.5.0, Gradle 9.9.4, Node 26.15.0, pnpm 12.29.0, Better Auth 1.7.30, pg 8.23.1, React 19.3.1, Vite 8.4.4, TypeScript 7.0.2. Tailwind waits for P5. |
| Auth service HTTP adapter | P0 | `node:http` with `toNodeHandler` from `better-auth/node`; no web framework. |
| Service-to-service authentication | P1 | Static bearer token read from a secret file, required on `/internal/*`, plus network isolation. mTLS later if needed. |
| Frontend router | P1 | Lightweight router with typed params, picked when the minimal shell is built. |
| Role-management policy | P2 | Only owners manage roles initially; admins manage members. |
| Component behaviour: own React components on daisyUI, or a behaviour library | P5 | Decided 2026-12-19: Base UI behind our wrappers, daisyUI styling (Preline was chosen first and replaced). |
| Form library | P5 | React Hook Form + Zod vs TanStack Form, in the same evaluation. |
| Email provider | After P8 | Mail sink only in the prototype. |
| RLS | After P4 | Evaluate as defence in depth once scoped repositories pass tests. |
| Teams semantics | P7 | Deferred. |

No existing production schema or code has been inspected. Code examples are illustrative and must be verified against pinned versions.
