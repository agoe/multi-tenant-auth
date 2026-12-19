# P5 result: UI component layer and form library

Status: evaluated 2026-12-19. **Owner's decision (2026-12-19): variant B, Preline behind typed React wrappers**, against the recommendation below. **Revised the same day: Base UI replaces Preline** (see [Revision](#revision-base-ui-2026-12-19)). The question and criteria are in [FRONTEND](architecture/FRONTEND.md#component-layer-open-evaluation-p5); the code is in [`spikes/`](../spikes/README.md).

## Recommendation
**Variant A: daisyUI + our own React components, with React Hook Form + Zod.**

Preline saves no code. The wrappers are as long as our own components, and about a third of their lines work around plugin problems. Preline's accessibility is weaker than A's even after patching, and two gaps cannot be closed without forking it. It adds 39 kB (gzip) of JavaScript, 8 packages and a licence with a termination clause. TanStack Form works as well as React Hook Form, but takes more code for the same form and has no stable row ids for field arrays. No reason to switch.

## What was built
Both variants build the same screen from the same shared data and schema: a customer table with server-side sort and paging, an action menu, a tooltip, and a customer side sheet. The sheet has tabs with error counts, a searchable single select (60 people in 6 teams), a grouped searchable multi-select, a contact field array, a stacked project sheet, a dirty-guard and a toast. The sheet state lives in the URL (Back closes the top sheet, deep links open it).

One Playwright spec runs against both, under the production CSP and React StrictMode. It covers behaviour, keyboard use, axe (no serious or critical violations), console errors and CSP violations, focus restoration, and a leak check (window and document listeners and DOM nodes after 15 open/close cycles).

## Measurements
| Criterion | A: daisyUI + own components | B: daisyUI + Preline plugins |
|---|---|---|
| Spec (5 tests) | 5 pass | 5 pass, with 2 known gaps skipped (below) and 7 workarounds in the wrappers |
| axe serious/critical | 0 | 1 left: search field inside the listbox (`aria-required-children`) |
| Strict CSP | no violations | no violations |
| StrictMode, unmount, leaks | clean; listeners and nodes unchanged after 15 cycles | clean only with wrapper workarounds; unchanged after 15 cycles |
| JS, gzip | 114.9 kB | 153.5 kB (+38.6 kB) |
| CSS, gzip | 11.3 kB | 15.7 kB |
| Runtime packages (whole tree) | 8 | 16 (+5 Preline plugins, +3 Floating UI) |
| UI code we own | 683 lines (7 components) | 672 lines (5 wrappers, glue, plus table and toast from A) |
| Global listeners at rest | window 15, document 1 | window 18, document 4 |

Both variants share the same daisyUI theme fixes. daisyUI's default light theme fails WCAG AA contrast for the error colour, inactive tabs and group titles, and is corrected once in the theme tokens.

## Variant B findings (Preline 5.1.0)
Every point was hit by the spec and is commented where the wrapper handles it.
1. **Manual init:** with the "non-auto" entry points, a plugin cannot create its instance list in the minified build (it derives the name from its class name), so `destroy()` and the static methods throw. The wrapper creates the lists.
2. **Lifecycle:** `destroy()` does not cancel the plugins' own timers (open animation, backdrop, input sizing), which then throw on the destroyed instance. StrictMode's double mount triggers this on every sheet. The wrapper creates instances one microtask late and destroys them 100 ms late.
3. **Overlay (sheet, modal):** a `<div>`, not the native `<dialog>`, so there is no top layer and no inert background. It sets `aria-overlay`, which is not an ARIA attribute (axe: serious). Escape closes it without asking the owner, so the dirty-guard needs Preline's keyboard handling switched off. By default, opening a second overlay closes the first. Initial focus moves in a 50 ms timer.
4. **Keyboard order:** Preline handles keys in one document listener, after React's handlers. The dialog's Escape has to check whether a Preline select or menu inside it is open.
5. **Select, ARIA:** options have no `option` role or `aria-selected`. The search field has no combobox role, `aria-expanded` or `aria-controls`. The multi-select's input is removed from the Tab order (`tabindex="-1"`). Options get positive `tabindex` values (axe: serious). The wrapper patches all of this with a MutationObserver after every change.
6. **Select, unfixable without a fork (known gaps):** the search field sits inside the `listbox` element. Group titles are siblings of the options, so there is no `role="group"`, and empty group titles stay visible while searching.
7. **Select, keyboard and search:** ArrowDown from the search field went to the field's own wrapper, and in the multi-select it did nothing; the wrapper moves to the first option. Search matches the option text and description, not the group (the team name is put into the description). Search is debounced, so a key pressed right after typing acts on the unfiltered list.
8. **Single select pattern:** a button that opens a popup with a search field, not a field you type into. Both are valid ARIA patterns; the spec accepts either.
9. **Tooltip:** does not close on Escape (WCAG 1.4.13); patched.
10. **Tabs, menu:** the plugin owns the active tab, so React follows its change event and selects through `HSTabs.open`. The menu moves focus in a timer.
11. **Maintenance:** about 8 releases a year, with a major release in August 2026. The licence is MIT plus the "Preline UI Fair Use License": no competing UI product, attribution and the licence text on redistribution, and the author may terminate the rights if the terms are broken.

## Variant A notes
Built on native `<dialog>` (top layer, inert background, Escape) and `popover`, so the hard parts come from the browser. The spec found real bugs that are now fixed: popover hiding against daisyUI's `.menu` display, focus restoration with stacked dialogs, autofocus inside `showModal()`, a race between the menu's focus and Enter, and validation on blur moving the button being clicked. The combobox (202 lines) is the largest piece of code to own. If more hard widgets come (date picker, tree), a single headless package for them stays the fallback named in FRONTEND.

## Forms: React Hook Form vs TanStack Form 1.33
The customer editor was built twice on variant A (`VITE_FORM=tanstack` builds the second); both pass the same spec.

| | React Hook Form 7.94 + Zod | TanStack Form 1.33 + Zod |
|---|---|---|
| Editor size | 188 lines | 240 lines |
| JS, gzip (whole page) | 114.9 kB | 113.2 kB |
| Field array | `useFieldArray` with stable row ids and `shouldFocus` | `mode="array"`, index keys only, focus by hand |
| Validation timing | `mode: "onSubmit"`, `reValidateMode: "onChange"` | `revalidateLogic({ mode: "submit", modeAfterSubmission: "change" })` |
| Typing | typed paths | typed paths, including `contacts[0].email` |
| Pitfall found | `formState` fields are only tracked when read during render | errors are Standard Schema issue objects, not strings |

## Not done here
- Screen-reader spot check (NVDA or VoiceOver) on the combobox, dialog and tabs: needs a person at a machine.
- Hours per widget: not measured; lines of code are the effort figure.
- TanStack Query: unchanged since P4. The router loaders cover what P6 needs so far.

## Decision
The owner chose variant B on 2026-12-19. P6 moves the wrappers from `spikes/b-preline/src/ui` (with `preline.ts`, the table and the toast) into `packages/ui`, keeps every workaround and its comment, and keeps the two known gaps listed until Preline fixes them. Forms stay on React Hook Form + Zod. The Preline licence text goes into the shipped apps' third-party notices.

## Revision: Base UI (2026-12-19)
After P6 was built on Preline, the owner asked why the workarounds were fragile and which alternatives meet their requirements: keyboard accessibility compliant with the EAA and BFSG (EN 301 549, i.e. WCAG 2.1 AA), mobile and touch support, a decent look, and a small footprint because of supply-chain risk. Candidates weighed: React Aria Components (strongest on accessibility and mobile screen readers, about 12 packages), Base UI (about 8 packages), Radix (a package per widget), and own components on native `<dialog>`. The owner chose **Base UI** (`@base-ui/react`, pinned at 1.9.0) on 2026-12-19, keeping our own sortable table and `Intl` number formatting. shadcn components are copied in only where they give a big benefit; no date picker library for now.

Result in P6 (`packages/ui`): select, multi-select with chips and groups, dialog and stacked sheets, confirm dialogs, tabs, action menu and tooltip are Base UI parts styled with daisyUI tokens. `preline.ts` and its workarounds are gone, along with both open accessibility gaps (the search field now is the combobox; groups have their group role). The five wrappers shrank from about 610 lines (with workarounds) to 414. Runtime packages: `@base-ui/react` plus `@base-ui/utils`, Floating UI (2), `use-sync-external-store` and `@babel/runtime`, replacing the 5 Preline plugins and their Floating UI copy. Demo bundle: 197 kB gzip JavaScript (188 kB with Preline).
