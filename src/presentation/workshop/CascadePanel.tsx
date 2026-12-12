import type { ReactElement } from "react";
import { useAppTranslation } from "../i18n.ts";
import type { WorkshopAddress } from "../../models/workshopReads.ts";
import { addressLabelOf } from "../../models/workshopReads.ts";

// Panel 5 of the workshop (item 39): the resolution cascade - the
// semantics follow the walk. The history cards: the addresses
// visited, only the last one active, the others the past of the
// walk; then the chain of refined types of the current line, read
// crank by crank (bounded, cycle-guarded - measured by the read
// model, never asserted). Lazy-loaded: the cascade arrives with its
// chunk (original #200).

/** Props of the CascadePanel component. */
export interface CascadePanelProps {
  /** The addresses visited, oldest first; the last one is the active card. */
  readonly history: readonly WorkshopAddress[];
  /** The chain of refined types of the current address, in followed order. */
  readonly chain: readonly WorkshopAddress[];
}

/** Panel 5: the resolution cascade. */
export function CascadePanel(props: CascadePanelProps): ReactElement {
  const { t } = useAppTranslation();
  return (
    <section className="workshop-panel workshop-panel--cascade" aria-labelledby="workshop-cascade-heading">
      <h2 id="workshop-cascade-heading">{t("workshop.cascade.panel")}</h2>
      {props.history.length === 0 ? (
        <p className="workshop-panel__empty">{t("workshop.cascade.empty")}</p>
      ) : (
        <ol className="workshop-cascade" data-testid="workshop-cascade-cards">
          {props.history.map((entry, index) => (
            <li
              key={addressLabelOf(entry) + ":" + String(index)}
              className={index === props.history.length - 1 ? "workshop-cascade__card workshop-cascade__card--active" : "workshop-cascade__card"}
            >
              {addressLabelOf(entry)}
            </li>
          ))}
        </ol>
      )}
      <h3>{t("workshop.cascade.chain")}</h3>
      {props.chain.length === 0 ? (
        <p className="workshop-panel__empty">{t("workshop.cascade.no-chain")}</p>
      ) : (
        <ol className="workshop-chain" data-testid="workshop-chain">
          {props.chain.map((entry) => (
            <li key={addressLabelOf(entry)} className="workshop-chain__item">
              {addressLabelOf(entry)}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
