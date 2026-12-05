import { createContext, useContext, useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { TOAST_AUTO_DISMISS_MS, TOAST_DISMISS_CODE } from "../models/toast.ts";
import type { ToastRecord } from "../models/toast.ts";
import type { ToastService } from "../services/toast.ts";

// Toast presentation (issue 09): a fixed, non-blocking region announced
// through an aria-live polite live region, one auto-dismiss timer per
// toast (TOAST_AUTO_DISMISS_MS), and a manual dismiss control per toast
// - the user always keeps control over the stack.

/** The toast context: the ToastService created by the composition root. */
const ToastContext = createContext<ToastService | undefined>(undefined);

/** Props of the ToastProvider. */
export interface ToastProviderProps {
  readonly service: ToastService;
  readonly children: ReactNode;
}

/** Provides the toast service and renders the toast region. */
export function ToastProvider(props: ToastProviderProps): ReactElement {
  const [toasts, setToasts] = useState<readonly ToastRecord[]>(props.service.list());
  useEffect(
    () =>
      props.service.subscribe(() => {
        setToasts(props.service.list());
      }),
    [props.service],
  );
  return (
    <ToastContext.Provider value={props.service}>
      {props.children}
      <div className="toast-region" aria-live="polite" data-testid="toast-region">
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} service={props.service} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Props of one toast item. */
interface ToastItemProps {
  readonly toast: ToastRecord;
  readonly service: ToastService;
}

/** One toast with its auto-dismiss timer and manual dismiss button. */
function ToastItem(props: ToastItemProps): ReactElement {
  const { toast, service } = props;
  useEffect(() => {
    const timer = setTimeout(() => service.dismiss(toast.id), TOAST_AUTO_DISMISS_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [toast.id, service]);
  return (
    <div className={`toast toast--${toast.variant}`} role={toast.variant === "error" ? "alert" : "status"}>
      <code data-toast-code={toast.code}>{toast.code}</code>
      <button
        type="button"
        className="toast__dismiss"
        aria-label={TOAST_DISMISS_CODE}
        onClick={() => service.dismiss(toast.id)}
      >
        {TOAST_DISMISS_CODE}
      </button>
    </div>
  );
}

/**
 * Accesses the toast service: push a toast with a variant and a stable
 * message code.
 */
export function useToastService(): ToastService {
  const service = useContext(ToastContext);
  if (service === undefined) {
    throw new Error("useToastService must be used under a ToastProvider");
  }
  return service;
}
