// Domain model of the toast system (issue 09): variants, records and
// the pure reducer. The toast message is a stable code (never a
// pre-rendered sentence); user-facing text is resolved from the code
// by the i18n layer of issue 04.

/** The closed set of toast variants. */
export type ToastVariant = "success" | "error" | "info" | "warning";

/** The closed set of toast variants, single-sourced. */
export const TOAST_VARIANTS: readonly ToastVariant[] = ["success", "error", "info", "warning"];

/** How long a toast stays visible before auto-dismiss, in milliseconds. */
export const TOAST_AUTO_DISMISS_MS = 5000;

/** The maximum number of toasts stacked in the region at once. */
export const MAX_VISIBLE_TOASTS = 5;

/** The stable code of the per-toast dismiss action. */
export const TOAST_DISMISS_CODE = "toast.dismiss";

/** The closed set of toast message codes (each has a locale entry in en and fr). */
export const TOAST_MESSAGE_CODES = ["probe-failed"] as const;

/** A stable toast message code, a member of the closed set. */
export type ToastCode = (typeof TOAST_MESSAGE_CODES)[number];

/** Type guard narrowing a string to the closed ToastCode set. */
export function isToastCode(value: string): value is ToastCode {
  return (TOAST_MESSAGE_CODES as readonly string[]).includes(value);
}

/** Validates a string into a ToastCode, throwing on an unknown code. */
export function toastCode(value: string): ToastCode {
  if (!isToastCode(value)) {
    throw new Error(`unknown toast code: ${value}`);
  }
  return value;
}

/** One toast: a variant and a stable message code. */
export interface ToastRecord {
  readonly id: number;
  readonly variant: ToastVariant;
  readonly code: ToastCode;
}

/** The state of the toast stack: an ordered list of records. */
export type ToastState = readonly ToastRecord[];

/** Reducer actions of the toast stack. */
export type ToastAction =
  | { readonly type: "add"; readonly id: number; readonly variant: ToastVariant; readonly code: ToastCode }
  | { readonly type: "dismiss"; readonly id: number }
  | { readonly type: "clear" };

/**
 * Type guard narrowing an unknown value to ToastVariant.
 */
export function isToastVariant(value: unknown): value is ToastVariant {
  // Justification: includes() on the closed set narrows the string to ToastVariant.
  return typeof value === "string" && TOAST_VARIANTS.includes(value as ToastVariant);
}

/**
 * Pure reducer: add appends (dropping the oldest beyond the visible
 * cap), dismiss removes exactly one toast, clear empties the stack.
 */
export function toastReducer(state: ToastState, action: ToastAction): ToastState {
  switch (action.type) {
    case "add": {
      const appended: ToastState = [...state, { id: action.id, variant: action.variant, code: action.code }];
      return appended.length > MAX_VISIBLE_TOASTS ? appended.slice(appended.length - MAX_VISIBLE_TOASTS) : appended;
    }
    case "dismiss":
      return state.filter((toast) => toast.id !== action.id);
    case "clear":
      return [];
    default: {
      // Exhaustiveness guard over the closed action set.
      const exhaustive: never = action;
      throw new Error(`unknown toast action: ${String(exhaustive)}`);
    }
  }
}
