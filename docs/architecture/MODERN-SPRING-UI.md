# modern-spring-ui as functional reference

Decision (2026-12-17, owner): the prototype's frontend is **React + TSX**. modern-spring-ui is **not** a frontend alternative. It is the reference for *what* to build and *how it should behave*: features, interaction rules and quality bar. Its implementation (Thymeleaf fragments, Alpine CSP) is not reused.

Source: the owner's summary (snapshot M3.6 accepted, M4 planned, archive dated 2026-12-14). The owner's local Git repository is authoritative; the code was not inspected for this document.

## What modern-spring-ui is
The owner's server-rendered, Spring-first UI starter: Kotlin 2.5, Spring Boot 4.2 MVC, Thymeleaf, Alpine.js CSP build with about 850 lines of TypeScript, Tailwind 4.3 and daisyUI 5.8, strict CSP, no Node at runtime. Proven by the *Mini Pimms-UI* demo (nested vehicle, configuration and pricing sheets, catalogue CRUD). It has no authentication, users, roles or tenants.

## Features to implement in React
| modern-spring-ui feature | React prototype equivalent |
|---|---|
| Application shell with navigation, page header, breadcrumbs | Layout route with shell, organization switcher, permission-aware navigation |
| Buttons, icon buttons, semantic action variants (primary, secondary, danger) | Typed `Button` with `variant` prop; Lucide icons |
| Badges, static alerts | `Badge`, `Alert` components |
| Form fields with inline errors, tab error counts, linked error summary | Typed field wrappers bound to the form library; tab headers show error counts; summary links focus the field |
| Currency input (German format), money as decimal strings | `MoneyInput` with locale formatting, decimal string in JSON |
| Dynamic field arrays | Field-array component from the chosen form library |
| Grouped searchable multi-select | Accessible combobox/multi-select, built per the P5 evaluation result |
| Server-rendered tables with sorting and pagination via GET | Table driven by URL search params, server-side sort and pagination |
| Native modal dialogs and stacked side sheets, same-document navigation keeping ancestors | Accessible dialog and stacked sheets driven by URL state |
| Deletion confirmation, persistent record actions | Confirm dialog; action bar per record |
| `/catalogue` living component reference | A `/catalogue` route in the dev build (no Storybook) |
| Planned in its M4.3: toast, tooltip, searchable single select, action menus, loading/empty/error states, URL-backed filter toolbar | Same list, built in P6 |

## Behaviour rules to adopt
- **URL-driven nested state:** `/o/{orgId}/customers?customer={id}&project={id}` (this project: `/o/{slug}/customers/{id}/projects/{projectId}`); the deepest valid state wins; the server validates the ancestor chain, now scoped by organization, and an unknown or foreign ID falls back to the valid prefix.
- **Strict dirty navigation:** forms must be clean or explicitly discarded before leaving, including sheet close, route change and browser back.
- **Baseline Undo:** return to the last saved state.
- **Server-authoritative validation:** native constraint validation on the client as a convenience; 422 responses with errors keyed by field name are merged into the fields.
- **Optimistic locking:** version sent as a string; 409 keeps the user's edits and lets them reconcile manually; no automatic retry.
- **Targeted refresh** after a successful write: invalidate only the affected queries (the React counterpart of `msui:persisted`).
- **Separation of local UI state and server state.**
- **Duplicate-submit prevention** and same-origin unsafe requests only, no automatic retries.
- **Strict CSP:** `default-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`, no `unsafe-eval`, no inline scripts, no CDN.
- **Brand independence:** components use semantic daisyUI/Tailwind tokens; themes change visuals only.
- **Supply chain:** Gradle dependency locks and wrapper integrity, artifact checksum verification skipped as in its ADR 0026; pnpm frozen lockfile and build-script trust policy; Renovate.

## Not adopted
- Thymeleaf fragments, Alpine.js and the `data-msui-*` attribute conventions.
- Native Spring form CSRF token (the SPA uses Spring Security's SPA CSRF support).
- No Flyway with idempotent seeding: this project also starts without Flyway (Hibernate `ddl-auto=update`, owner decision 2026-12-17) but keeps schema changes non-destructive and role-separated.

## Shared conventions
Business IDs are 24-hex ObjectId strings in both projects (owner decision 2026-12-17).
