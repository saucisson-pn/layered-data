import type { ReactElement } from "react";
import { LOCALES } from "../../models/i18n.ts";
import type { Locale } from "../../models/i18n.ts";
import type { AuthState } from "../../models/auth.ts";
import type { LanguageController } from "../../services/language.ts";
import type { ThemeController } from "../../services/theme.ts";
import { ThemePicker } from "../ThemePicker.tsx";
import { useAppTranslation } from "../i18n.ts";

// The Preferences page of the account (item 46, ADR-0110): the
// signed-in visitor's interface choices - the language of the whole
// shell (persisted, applied before the next first render) and the
// theme (the shared picker). An anonymous visitor sees the honest
// sign-in prompt, the same rule as the workshop. The personal API
// token of plan item 57 (M9) lands on THIS page when its time comes;
// the page does not promise it yet.

/** Each locale's own name, written in itself - never a translation key. */
const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  en: "English",
  fr: "Français",
};

/** Props of the PreferencesPage component. */
export interface PreferencesPageProps {
  readonly auth: AuthState;
  readonly language: LanguageController;
  readonly theme: ThemeController;
}

/** The preferences page: the account's interface choices. */
export function PreferencesPage(props: PreferencesPageProps): ReactElement {
  const { t } = useAppTranslation();
  if (props.auth.kind !== "authenticated") {
    return (
      <article data-testid="preferences-page" className="preferences">
        <h1>{t("preferences.title")}</h1>
        <p>{t("preferences.sign-in-required")}</p>
      </article>
    );
  }
  return (
    <article data-testid="preferences-page" className="preferences">
      <h1>{t("preferences.title")}</h1>
      <fieldset className="preferences__group">
        <legend>{t("preferences.language")}</legend>
        {LOCALES.map((locale) => (
          <label key={locale} className="preferences__option">
            <input
              type="radio"
              name="preferences-language"
              value={locale}
              checked={props.language.getLanguage() === locale}
              onChange={() => props.language.setLanguage(locale)}
            />{" "}
            {LOCALE_NAMES[locale]}
          </label>
        ))}
      </fieldset>
      <fieldset className="preferences__group">
        <legend>{t("preferences.theme")}</legend>
        <ThemePicker theme={props.theme} />
      </fieldset>
    </article>
  );
}
