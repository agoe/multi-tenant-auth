# Review changes: r1 → r2 (2026-12-17)

r1 was drafted in a ChatGPT session. r2 is a critical review checked against Better Auth's current docs and source. Facts marked "verified" were read in the Better Auth main branch in December 2026 (latest npm release 1.7.30) and must be re-checked against the pinned tag.

## Verified vendor facts that shape the design
| Fact | Source | Consequence |
|---|---|---|
| `POST /organization/has-permission` accepts `organizationId` in the body, falling back to the active organization | `plugins/organization/organization.ts` (not in the main docs page) | Org-in-URL design works without switching the active organization |
| `has-permission` checks membership and throws UNAUTHORIZED for non-members | same | Must be mapped to 403, never 401 |
| `getActiveMember` / `getActiveMemberRole` use only the active organization; `listMembers` and `getFullOrganization` accept `organizationId` | organization plugin docs | Do not use the "active" helpers for authorization |
| `createRole` refuses permissions the caller lacks; pre-defined roles cannot be deleted; last-owner protections exist in member role updates and leave | `routes/crud-access-control.ts`, `routes/crud-members.ts` | Rely on and test, do not rebuild |
| Dynamic access control needs a server-side `ac` and the `organizationRole` table; `maximumRolesPerOrganization` is available | organization plugin docs | Set a cap |
| Invitation acceptance requires the logged-in email to match; `requireEmailVerificationOnInvitation` exists | organization plugin docs | Turn it on |
| With pg Pool, a non-public schema is selected by `search_path`; the CLI does not create the schema | PostgreSQL adapter docs | P0 creates schema and roles first |
| Cookie cache is opt-in; when on, revoked sessions survive until `maxAge` | session management docs | Keep it off |
| Rate limiting is on by default only in production and keys on configurable IP headers | `init-options.ts` | Enable explicitly; define the trusted header |
| `toNodeHandler` is exported from `better-auth/node` | `integrations/node.ts` | No web framework needed |
| Spring Security 7 has `csrf { spa() }` | `CsrfConfigurer.java` | Standard SPA CSRF |

## Gaps fixed
1. **Email verification and password reset** were acceptance criteria but missing from requirements and milestone gates. Now mandatory, in P1.
2. **Invitation acceptance needed a UI before the frontend milestone.** A minimal unstyled shell now arrives in P1, the acceptance route in P2.
3. **Forwarding headers vs rate limiting.** r1 said not to trust browser forwarding headers but Better Auth needs a client IP and Origin. New header policy in SPRING-SECURITY.
4. **Service-to-service authentication** for internal endpoints was unspecified. Now a bearer token from a secret file plus network isolation.
5. **Business schema migrations** had no tool. Now Flyway with `ddl-auto=validate`, and separate migrator and runtime roles per schema.
6. **403 vs 404** was "where appropriate". Now a fixed status table.
7. **Local development** did not cover HTTPS, `__Secure-` cookies or the Vite dev server. Now Nginx with local TLS in front of both.
8. **Per-request cost** (2–3 auth calls, no cache) was unmeasured. Now one internal call and a latency measurement in P1.
9. **Kotlin `data class` entity** replaced with a regular class and the JPA/allopen plugins.
10. **Missing config pieces** in the Better Auth sketch: `search_path`, `trustedOrigins`, email senders, invitation verification, explicit rate limiting, IP header, role cap.
11. **Unknown reference** "modern-spring-ui" removed in r2; restored in r3 (see below).

## Things done differently
- **Roadmap reordered:** the Spring-to-auth integration moved from P3 to a P1 walking skeleton, so the riskiest assumption is tested before role administration is built. Security hardening is its own P3.
- **One internal authorize call** (`/internal/authorize`) instead of separate session, membership and permission calls from Spring.
- **Repositories extend `Repository`, not `JpaRepository`,** so unscoped `findById`/`findAll` cannot be called, enforced by an architecture test.
- **Composite tenant foreign keys** made concrete, so cross-tenant references fail in the database.
- **Component spike widened:** DaisyUI is CSS only and cannot provide an accessible multi-select or dialog alone, so the comparison is "DaisyUI + headless primitives" vs "selective Preline", time-boxed.
- **Open decisions table** with the milestone each one blocks and a proposed default.
- **Candidate versions** recorded (checked 2026-12-17), to confirm in P0.

## Unchanged
Scope, stack, session-first model, org-in-URL, sample domain, teams deferral and the separate migration initiative (future/MIGRATION.md untouched).

# Review changes: r2 → r3 (2026-12-17)

The owner supplied a summary of **modern-spring-ui**, their own server-rendered Spring starter (Thymeleaf, Alpine CSP, daisyUI, no Node at runtime, no auth or tenancy yet). r3 is based on that summary; the starter's code was not inspected.

## Added
- [architecture/MODERN-SPRING-UI.md](architecture/MODERN-SPRING-UI.md): what it is, comparison with the React SPA, patterns to borrow, and how this project's auth and tenancy plug into it (security chain, server-side sign-in, `/o/{orgId}` routes, tenant-aware ancestor-chain validation, permission-aware shell parameters, HTML status handling).
- `/internal/permissions` in the auth service: effective permissions for navigation and actions, as a UI hint only. Needed by either frontend.
- 422 with field-keyed errors in the status policy; page requests redirect to sign-in instead of 401; version sent as a string; URL-driven nested state as a shared requirement. All borrowed from modern-spring-ui.

## Changed, flagged for the owner
| Topic | Before | r3 | Why |
|---|---|---|---|
| Frontend | React SPA decided; component spike in P5 | **Open:** React SPA vs modern-spring-ui, decided in a P2 spike | The starter fits the "minimal JS footprint" goal and already has accepted form infrastructure |
| Roadmap | P1 skeleton with minimal React shell; frontend spike at P5 | P1 backend only; P2 frontend decision; later milestones shift by one | Every later milestone builds pages on the chosen stack |
| Preline | Candidate in the component spike | Dropped as default (re-add only if the spike shows a need) | Imperative plugins conflict with React-owned DOM; modern-spring-ui already covers the daisyUI path |
| Auth calls | Browser-facing gateway | Gateway for Option A; server-side calls from Spring controllers for Option B | Server-rendered forms remove the need to expose Better Auth routes at all |
| CSRF | SPA cookie + header | Per option; Option B uses native form token with eager loading | Matches modern-spring-ui's working setup |

## Open conflicts the owner needs to decide
| Topic | r2 | modern-spring-ui | Proposal |
|---|---|---|---|
| ID format | UUIDv7 as `uuid` | 24-hex ObjectId strings | ObjectId strings across both projects |
| Business migrations | Flyway | None; idempotent seeding | Keep Flyway here; the starter owns no persistence, so no conflict in practice |
| Gradle checksum verification | On | Removed on purpose (ADR 0026) | Follow ADR 0026 and record the deviation, or keep it on here |

# Review changes: r3 → r4 (2026-12-17)

Owner decisions:
- **React TSX is the frontend.** The P2 React-vs-modern-spring-ui spike is removed.
- **modern-spring-ui is the functional reference**, not an alternative: it shows the features and behaviour to implement. [MODERN-SPRING-UI.md](architecture/MODERN-SPRING-UI.md) is rewritten as a feature list with React equivalents, the behaviour rules to adopt, and what is not adopted.
- **Preline stays a candidate** in the P5 component evaluation (refined in r5).
- **Gradle artifact checksum verification skipped**, as in modern-spring-ui ADR 0026. Locks and wrapper integrity stay.

Resulting changes:
- Roadmap back to the r2 order: P1 walking skeleton with minimal React shell, P2 organizations and roles, P3 hardening, P4 tenant CRUD, P5 component and form spike, P6 full forms (now covering the reference's feature list).
- Auth gateway and SPA CSRF are the only integration path; the server-side sign-in path and Thymeleaf CSRF notes are removed.
- Kept from r3 because they are behaviour rules from the reference: 422 field errors, version as a string, URL-driven nested state with tenant-scoped ancestor validation, `/internal/permissions` for permission-aware navigation, targeted refresh, strict dirty navigation, baseline Undo.

ID format decided after r5: see below.

# Review changes: r4 → r5 (2026-12-17)

Owner: the UI library must not be decided early. r5 frames P5 as an open evaluation:
- **Question:** are daisyUI plus our own typed React components enough, or is a behaviour library such as Preline needed despite its friction with React?
- **Candidates:** A. daisyUI + own React components (native `<dialog>`, `popover` where possible); B. Preline, selectively, behind typed React wrappers. A headless accessibility package is only noted as a possible narrow fallback for single widgets, not built as a third candidate.
- **Same scope for both:** the hard widgets from the modern-spring-ui reference.
- **Criteria with measurement methods:** accessibility, React integration, strict CSP, size and dependencies, effort, maintenance, fit with the reference behaviour, visual consistency. Decision rule stated; the owner decides.
- Removed the earlier lean towards daisyUI + headless primitives from ARCHITECTURE, REQUIREMENTS, ROADMAP and ACCEPTANCE.

Amendment (2026-12-17): owner chose **24-hex ObjectId strings** for business IDs, as in modern-spring-ui. Replaces the r2 UUIDv7 proposal in ARCHITECTURE, MULTI-TENANCY, MODERN-SPRING-UI and AGENTS.

Amendment (2026-12-17): owner decided PostgreSQL needs no Docker. P0 uses an existing local install with an idempotent setup script; Compose removed from P0 and the other development services run as local processes (reading: no Docker needed for development at all). Open question flagged: Testcontainers (needs Docker) vs throwaway test databases on the local install.
Amendment (2026-12-17): owner chose throwaway test databases on the local PostgreSQL install; Testcontainers removed.
