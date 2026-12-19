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
P1 built minimal unstyled shells: the account app (sign up, verification landing, sign in, forgot/reset password, create organization) and the demo app (own sign-in, organizations, ping, sign out), on the shared `packages/api-client`. P2 moved both apps to TanStack Router: tenant routes `/o/$slug/...`, the organization picker and switcher (`packages/ui`), the invitation page `/invite/$invitationId` and the members page `/o/$slug/members` in the account app; sign-up and the verification landing are gone (invite-only, [ACCOUNTS-AND-TENANTS](ACCOUNTS-AND-TENANTS.md)). P6 added the component layer below and rebuilt the demo screens on it.

## Component layer (P6)
`packages/ui` is shared by both apps; each app's `src/main.css` imports `@saas/ui/styles.css`.

- **Look:** daisyUI 5 classes and theme tokens only (`packages/ui/src/styles.css`: the prototype theme `saas`, Inter as a self-hosted variable font, 17 px base). Field groups use `FormSection` (titled card, two columns from `sm` up; `Wide` spans both). No component hard-codes colours, sizes or fonts beyond Tailwind utilities on those tokens, so the final design replaces the theme, not the components (owner, 2026-12-19). Components accept `className` for layout.
- **Behaviour:** Base UI (`@base-ui/react` 1.9.0; owner decision 2026-12-19, replacing Preline): `Combobox` for the searchable select and the grouped multi-select with chips, `Dialog`/`AlertDialog` for sheets, modals and confirms, `Tabs`, `Menu`, `Tooltip`. Our wrappers keep their own typed props; apps never import Base UI directly. The table (`DataTable`, server-side sort) and money formatting (`Intl.NumberFormat`) stay our own.
- **Stacked sheets:** Base UI only stacks modal dialogs that are nested in React. A sheet that opens over another (a child route's sheet) is passed to the parent's `Dialog` as `nested` and renders inside its popup; two sibling modals would each hide the other from assistive technology.
- **CSP:** `UiProvider` (wrap each app once) sets Base UI's `CSPProvider disableStyleElements`, so Base UI never injects `<style>` elements under our `style-src 'self'`.
- **Popups:** option lists and menus open in a portal; they are tied to their input by `aria-controls`, not placed inside the dialog. On touch screens an open list hides the rest of the page from assistive technology until it closes.
- **Forms:** React Hook Form + Zod. Fields (`TextField`, `TextAreaField`, `SelectField`, `MoneyField`) read their errors from the form context; `ErrorSummary` appears after a failed submit, takes the focus and links to the fields; `applyServerErrors` maps a 422 (`errors` keyed by field path, e.g. `contacts.1.email`) onto the fields. Wrap each form in `FieldIdPrefix` with its own prefix: stacked sheets show two forms at once. Save through `handleSubmit` (it counts the attempt, so the summary shows), with `shouldFocusError: false` (the summary takes the focus). Zod runs `jitless` (`src/zod-config.ts`, imported first): its eval probe would be reported under the strict CSP.
- **Sheets:** creating and editing happen in a sheet whose state is the URL (`/o/{slug}/customers/{id}/projects/{projectId}`, `/o/{slug}/members/invite`, `/o/{slug}/roles/{role}`); closing navigates to the parent and keeps the list's search. Every form in a sheet uses `useSheetForm` (`packages/ui/src/sheet/sheet-form.tsx`): `submit(action, { leaves })` validates, runs one request at a time, makes the form clean and then runs what the action returns (a toast, a navigation); `run(action)` does the same for a delete; it keeps the server error, a 409's current version (`ConflictAlert`) and the leave-guard (`useLeaveGuard`: Escape, Close, links and browser back ask while the form is dirty). Undo resets to the last saved state.
- **Icons:** Lucide (`lucide-react`), only through `Icon` with a meaning (`<Icon name="add" />`, `<Button icon="delete">`); the map in `components/Icon.tsx` is the one place to change the icon set. Icons beside text are hidden from assistive technology; an icon-only control gets a label.
- **Routes:** each app's `router.tsx` only builds the route tree; routes live in `src/routes/` by feature.
- **Catalogue:** `/catalogue` in the demo app's dev build shows every component; the production bundle leaves it out.
- **Tests:** `e2e/tests/ui.spec.ts` (keyboard, focus, dirty navigation, Undo, field arrays, 422 mapping, money, axe WCAG 2.1 A/AA) and `e2e/tests/mobile.spec.ts` (the `mobile` Playwright project, Pixel 7 profile: sheets fill the screen, selects, chips, tabs and close by tap, no sideways scrolling, axe). Run them against `DEV_FRONTEND=built` too, for the strict CSP.
- **Narrow screens:** the page never scrolls sideways; a wide table scrolls inside its own focusable region, and the top bar wraps.

## Component layer: open evaluation (P5)
**Result (2026-12-19):** the owner chose variant B, Preline behind typed React wrappers, then replaced Preline with Base UI the same day after weighing the EAA/BFSG, mobile and footprint requirements; see [P5-UI-EVALUATION](../P5-UI-EVALUATION.md#revision-base-ui-2026-12-19).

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
