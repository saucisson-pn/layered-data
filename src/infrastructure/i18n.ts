import i18next from "i18next";
import type { BackendModule, ResourceKey, i18n as I18nInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { DEFAULT_LOCALE, FALLBACK_LOCALE, LOCALES, TRANSLATION_NAMESPACE, isLocale, localeResourcePath } from "../models/i18n.ts";
import type { Locale } from "../models/i18n.ts";
import type { BaseUrl } from "../models/url.ts";
import { logEvent } from "./logging.ts";

// The i18next wiring of the app: one instance, English default with
// English fallback, both locales, one namespace, resources loaded over
// HTTP from /locales/<lng>/<ns>.json by a pluggable ResourceLoader (the
// fetch adapter in production, an in-memory reader in the harnesses).

/** Port: loads one locale resource by URL path. I/O lives behind this interface. */
export interface ResourceLoader {
  loadResource(options: { readonly path: string }): Promise<unknown>;
}

/** Typed error of locale resource loading; the cause chain is preserved. */
export class I18nResourceError extends Error {
  /** @param message log message; @param options optional Error cause */
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "I18nResourceError";
  }
}

/** Fields of createFetchResourceLoader. */
export interface FetchResourceLoaderOptions {
  readonly baseUrl: BaseUrl;
}

/**
 * Builds the fetch-based ResourceLoader against a validated base URL.
 * Named parameters only: the base URL must already be a BaseUrl.
 */
export function createFetchResourceLoader(options: FetchResourceLoaderOptions): ResourceLoader {
  const { baseUrl } = options;
  return {
    async loadResource(loadOptions): Promise<unknown> {
      const response = await fetch(`${baseUrl}${loadOptions.path}`, {
        headers: { accept: "application/json" },
      });
      if (!response.ok) {
        throw new I18nResourceError(`locale resource ${loadOptions.path} failed with status ${response.status}`);
      }
      const payload: unknown = await response.json();
      return payload;
    },
  };
}

/** Fields of initI18n. */
export interface InitI18nOptions {
  readonly loader: ResourceLoader;
  readonly locale?: Locale;
}

/**
 * Initializes the app i18next instance: the given locale (English by
 * default), English fallback, both supported locales, the single
 * translation namespace, no suspense (the composition root awaits this
 * before rendering). Resolves with the initialized instance.
 */
export async function initI18n(options: InitI18nOptions): Promise<I18nInstance> {
  const locale = options.locale ?? DEFAULT_LOCALE;
  const backend: BackendModule = {
    type: "backend",
    init: () => undefined,
    read: (language, namespace, callback) => {
      if (!isLocale(language)) {
        callback(new I18nResourceError(`unsupported locale requested: ${language}`), false);
        return;
      }
      const path = localeResourcePath({ locale: language, namespace });
      options.loader.loadResource({ path }).then(
        // Justification: the loader returns parsed JSON resources, i.e. i18next ResourceKey objects.
        (data) => callback(null, data as ResourceKey),
        (error: unknown) => callback(error instanceof Error ? error : new I18nResourceError(String(error)), false),
      );
    },
  };
  logEvent({
    level: "DEBUG",
    event: "i18n.init",
    fields: { locale, fallback: FALLBACK_LOCALE, locales: [...LOCALES], namespace: TRANSLATION_NAMESPACE },
  });
  const instance = i18next.createInstance();
  await new Promise<void>((resolve, reject) => {
    // The callback settles the wrapper promise; the returned promise is marked void.
    void instance.use(backend).use(initReactI18next).init(
      {
        lng: locale,
        fallbackLng: FALLBACK_LOCALE,
        supportedLngs: [...LOCALES],
        ns: [TRANSLATION_NAMESPACE],
        defaultNS: TRANSLATION_NAMESPACE,
        interpolation: { escapeValue: false },
        react: { useSuspense: false },
        returnEmptyString: false,
      },
      (error) => (error === undefined || error === null ? resolve() : reject(error instanceof Error ? error : new Error(String(error)))),
    );
  });
  return instance;
}
