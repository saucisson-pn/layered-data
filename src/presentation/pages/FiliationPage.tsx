import type { ReactElement } from "react";
import { useAppTranslation } from "../i18n.ts";

// The filiation page (item 38): the history of the idea and the
// comparison with the existing systems - where layered data comes
// from (frames, defaults, object languages, the cascade) and what it
// borrows, echoes or refuses, told for the honesty of the story. The
// tutorial says how the workshop works; this page says where the
// idea was born. Every string is a literal t() call - the i18n gate
// reads the source, computed keys would be invisible to it - and the
// corpus count is measured, passed by the shell.

/** One era section: its years chip and its two literal keys. */
function Era(props: { years: string; title: string; text: string }): ReactElement {
  return (
    <section className="filiation__era">
      <h2>
        <span className="filiation__era-years">{props.years}</span> {props.title}
      </h2>
      <p>{props.text}</p>
    </section>
  );
}

/** Props of the FiliationPage component. */
export interface FiliationPageProps {
  readonly corpusCount: number;
}

/** The filiation page: the history of the idea, honestly told. */
export function FiliationPage(props: FiliationPageProps): ReactElement {
  const { t } = useAppTranslation();
  return (
    <article data-testid="filiation-page" className="filiation">
      <h1>{t("filiation.title")}</h1>
      <p className="filiation__intro">{t("filiation.intro", { count: props.corpusCount })}</p>
      <Era years="1974–1985" title={t("filiation.era1.title")} text={t("filiation.era1.text")} />
      <Era years="1980–1991" title={t("filiation.era2.title")} text={t("filiation.era2.text")} />
      <Era years="1987–2003" title={t("filiation.era3.title")} text={t("filiation.era3.text")} />
      <Era years="1998–today" title={t("filiation.era4.title")} text={t("filiation.era4.text")} />
      <section className="filiation__closing">
        <h2>{t("filiation.closing.title")}</h2>
        <p>{t("filiation.closing.text")}</p>
      </section>
    </article>
  );
}
