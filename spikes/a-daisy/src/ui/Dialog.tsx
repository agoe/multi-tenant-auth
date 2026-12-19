// Modal dialog and side sheet on the native <dialog> element: the browser provides the top
// layer, inert background, focus trap and Escape. Sheets stack: each is its own modal dialog.
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";

interface Props {
  title: string;
  /** Asked to close (Escape, close button, backdrop). The owner decides, e.g. after a dirty-guard. */
  onRequestClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  variant?: "modal" | "sheet";
  role?: "dialog" | "alertdialog";
  /** Where focus returns on close; default: the element focused when the dialog opened. */
  returnFocus?: HTMLElement | null;
}

export function Dialog({ title, onRequestClose, children, footer, variant = "modal", role = "dialog", returnFocus }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const onClose = useRef(onRequestClose);
  onClose.current = onRequestClose;

  useLayoutEffect(() => {
    const dialog = ref.current!;
    // Focus returns here on close, also when React unmounts the dialog without close().
    const opener = returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    if (!dialog.open) dialog.showModal();
    // React does not render the autofocus attribute (it calls focus() itself, before showModal()
    // moves focus to the first focusable element), so the initial focus is marked with data-autofocus.
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      // No dialog.close() here: removing the element ends the modal state anyway, and close()
      // would move focus to the dialog's own opener, which may be inside a sheet that is going
      // away in the same commit (found by the spike's focus-restoration test).
      // After the commit: while any modal dialog of this commit is still in the DOM, the opener is
      // inert and focus() does nothing.
      queueMicrotask(() => {
        if (opener?.isConnected) opener.focus();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per dialog
  }, []);

  useEffect(() => {
    const dialog = ref.current!;
    const cancel = (e: Event) => {
      e.preventDefault(); // the owner closes by unmounting
      onClose.current();
    };
    dialog.addEventListener("cancel", cancel);
    return () => dialog.removeEventListener("cancel", cancel);
  }, []);

  const sheet = variant === "sheet";
  return (
    <dialog ref={ref} role={role === "alertdialog" ? "alertdialog" : undefined} aria-labelledby={titleId} className={`modal ${sheet ? "modal-end" : ""}`}>
      <div className={`modal-box flex flex-col ${sheet ? "h-full max-h-none w-full max-w-2xl rounded-none" : ""}`}>
        <header className="flex items-start justify-between gap-4 mb-4">
          <h2 id={titleId} className="text-lg font-bold">
            {title}
          </h2>
          <button type="button" className="btn btn-sm btn-ghost btn-square" aria-label="Close" onClick={() => onClose.current()}>
            ✕
          </button>
        </header>
        <div className={sheet ? "grow overflow-y-auto" : ""}>{children}</div>
        {footer && <div className="modal-action">{footer}</div>}
      </div>
      <form method="dialog" className="modal-backdrop">
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => onClose.current()}
        >
          close
        </button>
      </form>
    </dialog>
  );
}

/** "Discard changes?" for a dirty form. Keep editing is the default (focused first). */
export function ConfirmDiscard({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return (
    <Dialog
      title="Discard changes?"
      role="alertdialog"
      onRequestClose={onKeep}
      footer={
        <>
          <button type="button" className="btn" data-autofocus onClick={onKeep}>
            Keep editing
          </button>
          <button type="button" className="btn btn-error" onClick={onDiscard}>
            Discard
          </button>
        </>
      }
    >
      <p>Your changes have not been saved.</p>
    </Dialog>
  );
}
