import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { kernelMessageKey } from "../models/messages.ts";
import type { KernelMessage } from "../models/messages.ts";

// The presentation edge of the i18n plumbing: components read localized
// strings through the typed hook, and kernel messages are rendered here
// - never inside the domain, which carries codes and named params only.

/**
 * The app translation hook: the single typed entry point components use
 * to read localized strings.
 */
export function useAppTranslation(): { readonly t: TFunction } {
  const { t } = useTranslation();
  return { t };
}

/** Fields of renderKernelMessage. */
export interface RenderKernelMessageOptions {
  readonly t: TFunction;
  readonly message: KernelMessage;
}

/**
 * Renders a kernel message at the UI edge: the stable code resolves to
 * the locale key and the named params interpolate into it.
 */
export function renderKernelMessage(options: RenderKernelMessageOptions): string {
  return options.t(kernelMessageKey(options.message.code), options.message.params);
}
