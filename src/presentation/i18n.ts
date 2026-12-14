import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { kernelMessageKey } from "../models/messages.ts";
import type { KernelMessage } from "../models/messages.ts";

// The presentation edge of the i18n plumbing: components read localized
// strings through the typed hook, and kernel messages are rendered here
// - never inside the domain, which carries codes and named params only.

/** The app's closed locale set: the shipped locales, nothing else. */
export type Language = "en" | "fr";

/**
 * The app translation hook: the single typed entry point components use
 * to read localized strings, and the active language for the pages
 * that carry whole editorial documents per locale (item 38's
 * tutorial).
 */
export function useAppTranslation(): { readonly t: TFunction; readonly language: Language } {
  const { t, i18n } = useTranslation();
  // i18next reports regional tags (fr-FR); narrow to the shipped set: fr variants resolve to fr, everything else to the en fallback. A bare render without an i18n instance has no active language: fall back to en.
  const active: string | undefined = i18n?.language;
  return { t, language: active?.startsWith("fr") ? "fr" : "en" };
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
