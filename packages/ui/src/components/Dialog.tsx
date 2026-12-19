// Modal dialog and side sheet on Base UI's Dialog (alert dialogs on AlertDialog): focus trap,
// inert background, scroll lock, Escape and outside press, focus return, and nested dialogs are
// Base UI's. The dialog is open while it is mounted; closing is the owner's decision
// (onRequestClose), so a dirty form can ask first. The look is daisyUI tokens only.
import { useRef, type ReactNode, type RefObject } from "react";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Icon } from "./Icon.tsx";

interface Props {
  title: string;
  /** Asked to close (Escape, close button, outside press). The owner decides, e.g. after a dirty-guard. */
  onRequestClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  variant?: "modal" | "sheet";
  role?: "dialog" | "alertdialog";
  /** Where focus returns on close; default: the element focused when the dialog opened. */
  returnFocus?: HTMLElement | null;
  /** Focused when the dialog opens; default: the first focusable element. */
  initialFocus?: RefObject<HTMLElement | null>;
  /**
   * A dialog that opens on top of this one, such as a child route's sheet. It must render inside
   * this popup: Base UI only stacks modal dialogs that are nested in React, and two sibling
   * modals would each hide the other from assistive technology.
   */
  nested?: ReactNode;
}

export function Dialog({ title, onRequestClose, children, footer, variant = "modal", role = "dialog", returnFocus, initialFocus, nested }: Props) {
  const onClose = useRef(onRequestClose);
  onClose.current = onRequestClose;
  // Focus goes back to the element that was focused when the dialog opened, also when the owner
  // closes it by navigating (the dialog unmounts instead of animating out).
  const opener = useRef<HTMLElement | null>(returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const Base = role === "alertdialog" ? AlertDialog : BaseDialog;
  const sheet = variant === "sheet";
  return (
    <Base.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose.current();
      }}
    >
      <Base.Portal>
        <Base.Backdrop className="fixed inset-0 z-[80] bg-black/40" />
        <Base.Popup
          initialFocus={initialFocus}
          finalFocus={opener}
          className={`fixed z-[80] flex flex-col shadow-xl outline-none ${
            sheet
              ? // A full-screen page on phones, a side sheet from sm up. The body is tinted so form
                // sections on base-100 stand out; header and footer stay on base-100.
                "inset-0 bg-base-200 sm:inset-y-0 sm:start-auto sm:end-0 sm:w-full sm:max-w-2xl"
              : "start-1/2 top-1/2 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-box bg-base-100 p-4 sm:p-6"
          }`}
        >
          <header
            className={`flex items-start justify-between gap-4 ${
              sheet ? "border-b border-base-300 bg-base-100 px-4 py-4 sm:px-6" : "mb-4"
            }`}
          >
            <Base.Title className={sheet ? "text-xl font-semibold" : "text-lg font-bold"}>{title}</Base.Title>
            {role === "dialog" && (
              <BaseDialog.Close className="btn btn-sm btn-ghost btn-square" aria-label="Close">
                <Icon name="close" />
              </BaseDialog.Close>
            )}
          </header>
          <div className={sheet ? "grow overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6" : ""}>{children}</div>
          {footer && (
            <div className={`flex flex-wrap justify-end gap-2 ${sheet ? "border-t border-base-300 bg-base-100 px-4 py-3 sm:px-6" : "mt-6"}`}>{footer}</div>
          )}
          {nested}
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}

/** A question with a confirm and a cancel button. Cancel is focused first. */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      title={title}
      role="alertdialog"
      onRequestClose={onCancel}
      initialFocus={cancel}
      footer={
        <>
          <button ref={cancel} type="button" className="btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className={`btn ${danger ? "btn-error" : "btn-primary"}`} aria-disabled={busy || undefined} onClick={() => !busy && onConfirm()}>
            {confirmLabel}
          </button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

/** "Discard changes?" for a dirty form. Keep editing is the default (focused first). */
export function ConfirmDiscard({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return (
    <ConfirmDialog title="Discard changes?" confirmLabel="Discard" cancelLabel="Keep editing" danger onConfirm={onDiscard} onCancel={onKeep}>
      <p>Your changes have not been saved.</p>
    </ConfirmDialog>
  );
}
