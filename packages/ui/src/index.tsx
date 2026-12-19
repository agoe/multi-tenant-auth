// @saas/ui: the components every app shares. Behaviour of selects, dialogs, menus, tabs and
// tooltips comes from Preline plugins behind typed wrappers (P5 decision); the look comes only
// from semantic daisyUI theme tokens, so a new design replaces the theme, not the components.
export * from "./session.tsx";
export * from "./components/Button.tsx";
export { DataTable, type Column } from "./components/DataTable.tsx";
export { ConfirmDialog, ConfirmDiscard, Dialog } from "./components/Dialog.tsx";
export { Menu, type MenuItem } from "./components/Menu.tsx";
export { Select, type SelectOption, type SelectProps } from "./components/Select.tsx";
export { Tabs, type TabSpec } from "./components/Tabs.tsx";
export { ToastProvider, useToast } from "./components/Toast.tsx";
export { Tooltip } from "./components/Tooltip.tsx";
export { fieldId, FieldIdPrefix, useFieldId, errorOf, MoneyField, MoneyInput, SelectField, TextAreaField, TextField } from "./form/fields.tsx";
export { formatMoney, parseMoney } from "./form/money.ts";
export { applyServerErrors, ErrorSummary, errorCountsByTab, flattenErrors, type FieldErrorEntry } from "./form/summary.tsx";
