import { useMemo } from "react";
import type { ReactElement } from "react";
import { parseLanguage } from "../../domain/language/parser.ts";
import { buildSourceLines } from "../../models/layerSourceView.ts";
import type { SourceTarget } from "../../models/layerSourceView.ts";
import { useAppTranslation } from "../i18n.ts";
import type { WorkshopAddress } from "../../models/workshopReads.ts";

// Panel 2 of the workshop (item 39, rebuilt by item 40, original
// #224): the formalism of the current layer - its declared
// refinements (measured off the space, in declared order) and the
// flattened DSL source view: every line with its indentation
// preserved, the comment lines attached to the element they
// document, and a click on a line opening its address in the
// flattened formalism beside it - the address is the artifact, the
// source and the flat view are two readings of it.

/** Props of the FormalismPanel component. */
export interface FormalismPanelProps {
  readonly address: WorkshopAddress;
  /** The declared refinement labels, in declared order (measured off the space). */
  readonly declaredRefines: readonly string[];
  readonly source: string;
  /** Opens one source line's address in the flattened formalism (original #224). */
  readonly onGoto: (target: SourceTarget) => void;
}

/** Panel 2: the formalism of the current layer, source view included. */
export function FormalismPanel(props: FormalismPanelProps): ReactElement {
  const { t } = useAppTranslation();
  const sourceLines = useMemo(() => {
    const parsed = parseLanguage({ source: props.source });
    if (parsed.diagnostics.length > 0) {
      // The workshop's sources parse (the assembly refuses the rest),
      // but the panel never lies: a source that does not parse
      // renders raw, without targets.
      return null;
    }
    return buildSourceLines({ source: props.source, parsed });
  }, [props.source]);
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
      <p className="workshop-panel__hint">{t("workshop.formalism.click-hint")}</p>
      {sourceLines === null ? (
        <pre className="workshop-panel__source">{props.source}</pre>
      ) : (
        <div className="source-view" data-testid="source-view">
          {sourceLines.map((line) =>
            line.target === null ? (
              <span key={line.number} className={`source-view__line source-view__line--${line.kind}`}>
                {line.text === "" ? "\u00a0" : line.text}
              </span>
            ) : (
              <button
                key={line.number}
                type="button"
                className={`source-view__line source-view__line--${line.kind} source-view__line--target`}
                onClick={() => props.onGoto(line.target ?? props.address)}
              >
                {line.text}
              </button>
            ),
          )}
        </div>
      )}
    </section>
  );
}
