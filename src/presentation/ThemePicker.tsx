import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { THEME_CHOICES } from "../models/theme.ts";
import type { ThemeChoice } from "../models/theme.ts";
import type { ThemeController } from "../services/theme.ts";
import { useAppTranslation } from "./i18n.ts";
import type { TFunction } from "i18next";

// The theme picker (issue 09): one toggle button per theme choice,
// pressed state from the controller, persisted through it. All visible
// copy resolves through the i18n layer; the t() keys are string
// literals so the extraction gate sees them.

/** Fields of choiceLabel. */
interface ChoiceLabelOptions {
  readonly translate: TFunction;
  readonly choice: ThemeChoice;
}

/** The localized label of one theme choice: exhaustive over the closed set. */
function choiceLabel(options: ChoiceLabelOptions): string {
  const { translate, choice } = options;
  // Local alias so the i18n extraction gate sees the literal key calls.
  const t = translate;
  switch (choice) {
    case "light":
      return t("theme.choice.light");
    case "dark":
      return t("theme.choice.dark");
    case "system":
      return t("theme.choice.system");
    default: {
      const exhaustive: never = choice;
      throw new Error(`unknown theme choice: ${String(exhaustive)}`);
    }
  }
}

/** Props of the ThemePicker component. */
export interface ThemePickerProps {
  readonly theme: ThemeController;
}

/** The theme picker of the app shell header. */
export function ThemePicker(props: ThemePickerProps): ReactElement {
  const { t } = useAppTranslation();
  const [choice, setChoice] = useState<ThemeChoice>(props.theme.getChoice());
  useEffect(
    () =>
      props.theme.subscribe((_resolved, nextChoice) => {
        setChoice(nextChoice);
      }),
    [props.theme],
  );
  return (
    <div className="theme-picker" role="group" aria-label={t("theme.picker.label")} data-testid="theme-picker">
      {THEME_CHOICES.map((option) => (
        <button
          key={option}
          type="button"
          className="theme-picker__option"
          aria-pressed={option === choice}
          data-theme-choice={option}
          onClick={() => props.theme.setChoice(option)}
        >
          {choiceLabel({ translate: t, choice: option })}
        </button>
      ))}
    </div>
  );
}
