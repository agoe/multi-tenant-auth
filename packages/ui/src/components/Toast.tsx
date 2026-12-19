// Toasts in a polite live region; daisyUI's toast/alert classes for the look.
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Icon } from "./Icon.tsx";

type Kind = "success" | "error" | "info";
interface Toast {
  id: number;
  kind: Kind;
  text: string;
}
const kindClass: Record<Kind, string> = { success: "alert-success", error: "alert-error", info: "alert-info" };
const ToastContext = createContext<(kind: Kind, text: string) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const show = useCallback((kind: Kind, text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div role="status" aria-live="polite" className="toast toast-end z-[90]">
        {toasts.map((t) => (
          <div key={t.id} className={`alert ${kindClass[t.kind]}`}>
            <span>{t.text}</span>
            <button type="button" className="btn btn-xs btn-ghost" aria-label="Dismiss" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}>
              <Icon name="close" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext>
  );
}

export const useToast = () => useContext(ToastContext);
