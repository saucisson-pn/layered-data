import { toastReducer } from "../models/toast.ts";
import type { ToastCode, ToastRecord, ToastState, ToastVariant } from "../models/toast.ts";

// Toast orchestration (issue 09): a pure store over the domain reducer
// - monotonically increasing ids, subscribers notified on every change.
// The auto-dismiss timers are an effect and live in the presentation
// provider, not here.

/** The toast store handed to the presentation layer. */
export interface ToastService {
  list(): readonly ToastRecord[];
  push(options: { readonly variant: ToastVariant; readonly code: ToastCode }): number;
  dismiss(id: number): void;
  clear(): void;
  subscribe(listener: () => void): () => void;
}

/**
 * Creates the toast service: an empty stack, a monotonically
 * increasing id counter, and a subscriber set.
 */
export function createToastService(): ToastService {
  let state: ToastState = [];
  let nextId = 0;
  const listeners = new Set<() => void>();

  function emit(): void {
    for (const listener of listeners) listener();
  }

  return {
    list: () => state,
    push(options: { readonly variant: ToastVariant; readonly code: ToastCode }): number {
      const id = nextId;
      nextId += 1;
      state = toastReducer(state, { type: "add", id, variant: options.variant, code: options.code });
      emit();
      return id;
    },
    dismiss(id: number): void {
      state = toastReducer(state, { type: "dismiss", id });
      emit();
    },
    clear(): void {
      state = toastReducer(state, { type: "clear" });
      emit();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
