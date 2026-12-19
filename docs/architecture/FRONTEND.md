# Frontend architecture

Decision (2026-12-17, owner): **React + TypeScript + TSX**, chosen for typed props, generics, composition, refactoring and reusable forms. Vite builds static assets that Spring serves; there is no Node runtime in production. React owns the DOM and form state. Features and behaviour follow the functional reference [modern-spring-ui](MODERN-SPRING-UI.md).

## Development workflow
Developers open the same HTTPS origin as production (for example `https://demo.saas.localhost:8443` through the local Nginx, one host name per app). Nginx routes `/api/*` to Spring and everything else to the Vite dev server (with HMR over the same origin), so cookies, CSRF and Origin behave as in production. Production builds are copied into Spring's static resources.

## Structure
```
apps/<app>/frontend/src/
  api/          # typed REST client, CSRF header, error contract (status policy, 422 field errors)
  auth/         # session and organization context, effective permissions
  components/ui/
  components/forms/
  features/organizations/
  features/invitations/
  features/customers/
  features/projects/
  routes/       # /o/{slug}/... client routes, URL-driven nested state
```
P1 built minimal unstyled shells: the account app (sign up, verification landing, sign in, forgot/reset password, create organization) and the demo app (own sign-in, organizations, ping, sign out), on the shared `packages/api-client`. P2 moved both apps to TanStack Router: tenant routes `/o/$slug/...`, the organization picker and switcher (`packages/ui`), the invitation page `/invite/$invitationId` and the members page `/o/$slug/members` in the account app; sign-up and the verification landing are gone (invite-only, [ACCOUNTS-AND-TENANTS](ACCOUNTS-AND-TENANTS.md)). Styling and widget libraries wait for the P5 evaluation.

## Component layer: open evaluation (P5)
**Result (2026-12-19):** the owner chose variant B, Preline behind typed React wrappers; see [P5-UI-EVALUATION](../P5-UI-EVALUATION.md).

**Question:** are daisyUI styling plus our own typed React components enough, or do we need a behaviour library such as Preline, accepting its friction with React? Nothing is preselected. Preline is the named candidate to evaluate.

### Candidates
| | A. daisyUI + own React components | B. daisyUI/Tailwind + Preline (selective) |
|---|---|---|
| Styling | daisyUI semantic classes | Preline styles or daisyUI, decided in the spike |
| Behaviour (open/close, focus, keyboard, positioning) | Written by us, on native HTML where possible (`<dialog>`, `popover`, `<details>`) | Preline's JavaScript plugins, behind typed React wrappers |
| Main risk | Hard widgets (combobox, multi-select, positioned popovers) take time and are easy to get subtly inaccessible | Plugins mutate DOM that React also controls; init, re-render, value sync, cleanup and strict CSP must all be proven |

If A turns out insufficient for one or two widgets only, a narrow fallback is a single headless accessibility package for those widgets. Record it as an option to consider in the result, not as a third candidate built in full.

### What both variants build (same scope)
The hard widgets from the [modern-spring-ui reference](MODERN-SPRING-UI.md), in the invite-user and customer/project forms:
- grouped searchable multi-select and searchable single select
- stacked side sheets and a modal dialog with dirty-guard on close
- tabs with error counts
- dynamic field array
- action menu, tooltip, toast
- data table with server-side sort and pagination

### Criteria (record a value or verdict for each)
| Criterion | How measured |
|---|---|
| Accessibility | axe with zero serious violations; manual keyboard walkthrough; screen-reader spot check (NVDA or VoiceOver) on combobox, dialog, tabs |
| React integration (B mainly) | Survives re-render, route change and unmount without leaks or duplicate listeners; controlled value stays in sync with the form library; StrictMode double-mount works |
| Strict CSP | No `unsafe-eval` or inline script; violations logged in the browser count as failures |
| Size and dependencies | Compressed JS and CSS for the spike pages; direct and transitive runtime dependencies |
| Effort | Hours to build each widget, lines of code we own |
| Maintenance | Release cadence, React-version support and licence of the library; code we must maintain ourselves |
| Fit with the reference behaviour | Dirty-guard, focus restoration, URL-driven sheet state work as in modern-spring-ui |
| Visual consistency | Theming through the same semantic tokens; brand-independent |

### Decision rule
Prefer the variant with less code to own, **only if** it passes accessibility, CSP and React-integration without workarounds we would not accept in production. Record the result, the measurements and any widget-level exceptions in PROJECT-STATUS. The owner makes the final call.

## Forms and data
- Evaluate React Hook Form + Zod against TanStack Form in the same spike; ship one.
- Server state today (P1 to P4): TanStack Router loaders fetch per route, and `router.invalidate()` reloads after writes and sign-in or sign-out; there is no client cache to clear. Whether P6 adds TanStack Query (keys including the organization code, cleared on logout and organization change) is part of the P5 evaluation.
- Router: **TanStack Router** (owner decision 2026-12-17), code-based routes, typed params and search params, plain Vite SPA. Compared with React Router 8.5.5, whose typed routes need its framework mode and code generation; bundle cost was about the same (26 KB vs 30 KB gzipped).
- Generate API types from an OpenAPI description produced by Spring if it proves cheap; otherwise hand-written types checked by contract tests.
- Behaviour rules from the reference: 422 field errors with tab counts and a linked summary, strict dirty navigation, baseline Undo, duplicate-submit prevention, 409 with edits kept, version as a string, money as decimal strings.
- Navigation and actions use the effective permissions from `GET /api/me?org=<slug>` (the auth service's context endpoint) as a hint; the server authorizes every request. API paths name the organization by its code (`/api/organizations/ACME/...`), client URLs by its slug (`/o/acme/...`).
