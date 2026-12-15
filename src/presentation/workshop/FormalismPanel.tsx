import type { ReactElement } from "react";
import { useAppTranslation } from "../i18n.ts";
import type { WorkshopAddress } from "../../models/workshopReads.ts";

// Panel 2 of the workshop (item 39, original #239): the formalism of
// the current layer - its declared refinements (measured off the
// space, in declared order) and its whole source. The flattened DSL
// view with comments, indentation and line targets is item 40; this
// panel states the source verbatim.

/** Props of the FormalismPanel component. */
export interface FormalismPanelProps {
  readonly address: WorkshopAddress;
  /** The declared refinement labels, in declared order (measured off the space). */
  readonly declaredRefines: readonly string[];
  readonly source: string;
}

/** Panel 2: the formalism of the current layer. */
export function FormalismPanel(props: FormalismPanelProps): ReactElement {
  const { t } = useAppTranslation();
  return (
    <section className="workshop-panel workshop-panel--formalism" aria-labelledby="workshop-formalism-heading">
      <h2 id="workshop-formalism-heading">
        {t("workshop.formalism.panel")} <code className="workshop-panel__address">@{props.address.layer}</code>
      </h2>
      <p className="workshop-panel__note">
        <span className="workshop-panel__fact-label">{t("workshop.formalism.refines")}</span>
        {props.declaredRefines.length === 0 ? (
          <span className="workshop-panel__none">—</span>
        ) : (
          props.declaredRefines.map((label) => (
            <code key={label} className="workshop-panel__refines">
              {label}
            </code>
          ))
        )}
      </p>
      <h3>{t("workshop.formalism.source")}</h3>
      <pre className="workshop-panel__source">{props.source}</pre>
    </section>
  );
}
