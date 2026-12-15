import type { ReactElement } from "react";
import type { InventoryLayer } from "../../models/workshopInventory.ts";
import { useAppTranslation } from "../i18n.ts";

// The editor's new-model form (item 41, original #198): the name,
// the parent formalism and the display formalism, picked from the
// corpus - submitting opens the canvas on the chosen display's palette.

/** The new-model form's state. */
export interface NewModelDraft {
  readonly name: string;
  readonly formalism: string;
  readonly display: string;
}

/** The new-model form: name, formalism and display, then the canvas opens. */
export function NewModelForm(props: {
  readonly draft: NewModelDraft;
  readonly onDraftChange: (next: NewModelDraft) => void;
  readonly layers: readonly InventoryLayer[];
  readonly displaysOf: (formalism: string) => readonly string[];
  readonly onCreate: () => void;
}): ReactElement {
  const { t } = useAppTranslation();
  const { draft } = props;
  return (
    <form
      className="editor__new"
      onSubmit={(event) => {
        event.preventDefault();
        props.onCreate();
      }}
    >
      <h2>{t("editor.new.title")}</h2>
      <label htmlFor="editor-model-name">{t("editor.new.name")}</label>
      <input
        id="editor-model-name"
        value={draft.name}
        onChange={(event) => props.onDraftChange({ ...draft, name: event.target.value })}
        placeholder={t("editor.new.name-placeholder")}
        required
      />
      <label htmlFor="editor-model-formalism">{t("editor.new.formalism")}</label>
      <select
        id="editor-model-formalism"
        value={draft.formalism}
        onChange={(event) => props.onDraftChange({ ...draft, formalism: event.target.value, display: "" })}
        required
      >
        <option value="">—</option>
        {props.layers
          .filter((layer) => !layer.name.startsWith("@"))
          .map((layer) => (
            <option key={layer.name} value={layer.name}>
              {layer.name}
            </option>
          ))}
      </select>
      <label htmlFor="editor-model-display">{t("editor.new.display")}</label>
      <select
        id="editor-model-display"
        value={draft.display}
        onChange={(event) => props.onDraftChange({ ...draft, display: event.target.value })}
        required
      >
        <option value="">—</option>
        {props.displaysOf(draft.formalism).map((display) => (
          <option key={display} value={display}>
            {display}
          </option>
        ))}
      </select>
      <button type="submit" className="editor__new-submit">
        {t("editor.new.create")}
      </button>
    </form>
  );
}
