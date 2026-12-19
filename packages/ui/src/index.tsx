// @saas/ui: the components every app shares. Behaviour, keyboard handling and ARIA of selects,
// dialogs, menus, tabs and tooltips come from Base UI (owner decision 2026-12-19, replacing
// Preline); the look comes only from semantic daisyUI theme tokens, so a new design replaces the
// theme, not the components.
export { UiProvider } from "./components/UiProvider.tsx";
export * from "./session.tsx";
export * from "./components/Button.tsx";
export { DataTable, type Column } from "./components/DataTable.tsx";
export { ConfirmDialog, ConfirmDiscard, Dialog } from "./components/Dialog.tsx";
export { Menu, type MenuItem } from "./components/Menu.tsx";
export { FormSection, Wide } from "./components/FormSection.tsx";
export { Select, type SelectOption, type SelectProps } from "./components/Select.tsx";
export { Tabs, type TabSpec } from "./components/Tabs.tsx";
export { ToastProvider, useToast } from "./components/Toast.tsx";
export { Tooltip } from "./components/Tooltip.tsx";
export { fieldId, FieldIdPrefix, useFieldId, errorOf, MoneyField, MoneyInput, SelectField, TextAreaField, TextField } from "./form/fields.tsx";
export { formatMoney, parseMoney } from "./form/money.ts";
export { applyServerErrors, ErrorSummary, errorCountsByTab, flattenErrors, type FieldErrorEntry } from "./form/summary.tsx";
export { ConflictAlert, useFollowLoaded, useLeaveGuard, useSheetForm, type SheetForm } from "./sheet/sheet-form.tsx";
export { Icon, type IconName } from "./components/Icon.tsx";
