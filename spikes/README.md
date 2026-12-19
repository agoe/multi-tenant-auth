# P5 spikes: UI component layer

Throwaway code for the P5 evaluation ([docs/P5-UI-EVALUATION.md](../docs/P5-UI-EVALUATION.md)). Not used by the apps.

| Folder | What |
|---|---|
| `shared/` | Mock data, a fake server (sort, paging, stale versions), the Zod schema and URL state, used by both variants |
| `a-daisy/` | Variant A: daisyUI + our own React components on native HTML (`<dialog>`, `popover`) |
| `b-preline/` | Variant B: daisyUI + Preline 5.1 plugins (select, overlay, dropdown, tabs, tooltip) behind typed React wrappers |
| `tests/` | One Playwright spec for both: behaviour, keyboard, axe, strict CSP, leak check |

Both are served by `vite preview` with the production CSP of the Spring apps.

```sh
pnpm install
cd spikes/tests
SPIKE=a npx playwright test            # variant A on :5291
SPIKE=b npx playwright test            # variant B on :5292
VITE_FORM=tanstack SPIKE=a npx playwright test   # A with the TanStack Form editor
```

In a container without a Playwright browser of the matching version, set `PW_CHROMIUM_PATH`.
