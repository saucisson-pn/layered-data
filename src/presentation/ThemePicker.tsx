import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { THEME_CHOICES, THEME_PICKER_LABEL_CODE } from "../models/theme.ts";
import type { ThemeChoice } from "../models/theme.ts";
import type { ThemeController } from "../services/theme.ts";

// The theme picker (issue 09): one toggle button per theme choice,
// pressed state from the controller, persisted through it. The visible
// label of a choice is its identifier until the i18n layer lands.

/** Props of the ThemePicker component. */
export interface ThemePickerProps {
  readonly theme: ThemeController;
}

/** The theme picker of the app shell header. */
export function ThemePicker(props: ThemePickerProps): ReactElement {
  const [choice, setChoice] = useState<ThemeChoice>(props.theme.getChoice());
  useEffect(
    () =>
      props.theme.subscribe((_resolved, nextChoice) => {
        setChoice(nextChoice);
      }),
    [props.theme],
  );
  return (
    <div className="theme-picker" role="group" aria-label={THEME_PICKER_LABEL_CODE} data-testid="theme-picker">
      {THEME_CHOICES.map((option) => (
        <button
          key={option}
          type="button"
          className="theme-picker__option"
          aria-pressed={option === choice}
          data-theme-choice={option}
          onClick={() => props.theme.setChoice(option)}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
