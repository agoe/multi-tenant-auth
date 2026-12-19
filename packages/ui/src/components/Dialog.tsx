// Modal dialog and side sheet on Preline's HSOverlay, behind a typed React wrapper.
// HSOverlay is a <div> overlay (not the native <dialog>): no top layer and no inert background.
// It traps Tab and closes on Escape through Preline's global keyboard manager.
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { HSOverlay, usePreline } from "./preline.ts";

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
  const ref = useRef<HTMLDivElement>(null);
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const titleId = `${id}-title`;
  const onClose = useRef(onRequestClose);
  onClose.current = onRequestClose;

  // Focus returns here on close, also when React unmounts the dialog.
  useLayoutEffect(() => {
    const opener = returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    return () => {
      queueMicrotask(() => {
        if (opener?.isConnected) opener.focus();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per dialog
  }, []);
  usePreline(
    () =>
      new HSOverlay(ref.current!, {
        // Sheets stack; Preline's default closes the open overlay before opening the next.
        isClosePrev: false,
        backdropClasses: "fixed inset-0 bg-black/40",
      }),
    (overlay) => {
      const el = ref.current!;
      overlay.open();
      // Preline marks the open overlay with aria-overlay, which is not an ARIA attribute (axe: serious).
      el.removeAttribute("aria-overlay");
      // Preline focuses the overlay itself after a 50 ms timer; the marked element gets focus after it.
      const focusTimer = setTimeout(() => el.querySelector<HTMLElement>("[data-autofocus]")?.focus(), 60);
      return () => {
        clearTimeout(focusTimer);
        // close() animates and restores focus to its own opener later. React removes the element
        // now, so the overlay is closed at once (backdrop, body scroll lock) and focus is ours.
        overlay.close(true);
      };
    },
  );

  // data-hs-overlay-keyboard="false" stops Preline from closing on Escape by itself, so the owner
  // can ask first (dirty-guard). React's listener runs before Preline's document listener.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    // An open Preline select or menu inside the dialog closes first. Preline handles its Escape in a
    // document listener, which runs after this React handler, so the dialog has to ask the DOM.
    const target = e.target as HTMLElement;
    if (target.closest(".hs-select")?.querySelector("[data-hs-select-dropdown]:not(.hidden)")) return;
    if (target.closest(".hs-dropdown.open")) return;
    e.stopPropagation();
    onClose.current();
  };

  const sheet = variant === "sheet";
  return (
    <div
      ref={ref}
      id={id}
      role={role}
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      data-hs-overlay-keyboard="false"
      onKeyDown={onKeyDown}
      className={`hs-overlay hidden fixed inset-0 z-[80] flex pointer-events-none ${sheet ? "justify-end" : "items-center justify-center"}`}
    >
      <div
        className={`pointer-events-auto flex flex-col bg-base-100 p-6 shadow-xl ${sheet ? "h-full w-full max-w-2xl" : "m-4 w-full max-w-lg rounded-box"}`}
      >
        <header className="flex items-start justify-between gap-4 mb-4">
          <h2 id={titleId} className="text-lg font-bold">
            {title}
          </h2>
          <button type="button" className="btn btn-sm btn-ghost btn-square" aria-label="Close" onClick={() => onClose.current()}>
            ✕
          </button>
        </header>
        <div className={sheet ? "grow overflow-y-auto overflow-x-hidden px-1" : ""}>{children}</div>
        {footer && <div className="mt-6 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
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
  return (
    <Dialog
      title={title}
      role="alertdialog"
      onRequestClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" data-autofocus onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className={`btn ${danger ? "btn-error" : "btn-primary"}`} disabled={busy} onClick={onConfirm}>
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
