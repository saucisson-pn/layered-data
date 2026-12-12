import type { ReactElement } from "react";
import { useAppTranslation } from "../i18n.ts";

// The editor page (item 39, original #216): the second main tab, its
// own route - never a sub-tab of the workshop. The graphical model
// editor itself is item 41 of the plan (the palette, the canvas, the
// shared resumable session, the streamed validation); this page is
// the tab's honest door: it says what arrives and links to the
// workshop that already works, promising nothing unshipped.

/** The editor page: the second main tab's honest door. */
export function EditorPage(): ReactElement {
  const { t } = useAppTranslation();
  return (
    <article data-testid="editor-page" className="editor">
      <h1>{t("editor.title")}</h1>
      <p>{t("editor.intro")}</p>
      <p className="editor__later" data-testid="editor-later">
        {t("editor.later")}
      </p>
      <nav className="editor__links" aria-label={t("menu.label")}>
        <a href="/workshop">{t("menu.workshop")}</a>
      </nav>
    </article>
  );
}
