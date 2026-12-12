import type { ReactElement } from "react";
import { useAppTranslation } from "../i18n.ts";
import type { KeyScan, WorkshopAddress } from "../../models/workshopReads.ts";
import { addressLabelOf } from "../../models/workshopReads.ts";

// Panel 4 of the workshop (item 39): the mechanism - the last crank
// in detail. The observable scan of the selected key: every source
// of the closure in walk order with its status (provides /
// transparent / absent) and its raw value, the winner highlighted -
// the first-wins read made visible crank by crank - plus the fold of
// the closure itself, the ordered list of the addresses that define
// the current address. Pure presentation; the state lives in the
// page. Lazy-loaded: the mechanism arrives with its chunk, never
// with the workshop's first paint (original #200).

/** Props of the MechanismPanel component. */
export interface MechanismPanelProps {
  readonly scan: KeyScan | null;
  readonly selectedKey: string | null;
  readonly closure: readonly WorkshopAddress[];
}

/** Panel 4: the mechanism - the observable scan and the closure fold. */
export function MechanismPanel(props: MechanismPanelProps): ReactElement {
  const { t } = useAppTranslation();
  // The status labels are literal t() calls - the i18n gate reads
  // them from the source, computed keys would be invisible to it.
  const statusLabels: Readonly<Record<string, string>> = {
    provides: t("workshop.mechanism.statuses.provides"),
    transparent: t("workshop.mechanism.statuses.transparent"),
    absent: t("workshop.mechanism.statuses.absent"),
  };
  return (
    <section className="workshop-panel workshop-panel--mechanism" aria-labelledby="workshop-mechanism-heading">
      <h2 id="workshop-mechanism-heading">{t("workshop.mechanism.panel")}</h2>
      {props.scan === null || props.selectedKey === null ? (
        <p className="workshop-panel__empty">{t("workshop.mechanism.empty")}</p>
      ) : (
        <table className="workshop-scan" data-testid="workshop-scan">
          <thead>
            <tr>
              <th scope="col">{t("workshop.mechanism.source")}</th>
              <th scope="col">{t("workshop.mechanism.status-col")}</th>
              <th scope="col">{t("workshop.mechanism.raw")}</th>
            </tr>
          </thead>
          <tbody>
            {props.scan.rows.map((row, index) => (
              <tr
                key={addressLabelOf(row.source)}
                className={index === props.scan?.winnerIndex ? "workshop-scan__row workshop-scan__row--winner" : "workshop-scan__row"}
              >
                <td className="workshop-scan__source">{addressLabelOf(row.source)}</td>
                <td className="workshop-scan__status">
                  <span className={`workshop-scan__pill workshop-scan__pill--${row.status}`}>
                    {statusLabels[row.status] ?? row.status}
                  </span>
                </td>
                <td className="workshop-scan__raw">{row.label}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>{t("workshop.mechanism.closure")}</h3>
      <ol className="workshop-closure" data-testid="workshop-closure">
        {props.closure.map((source) => (
          <li key={addressLabelOf(source)} className="workshop-closure__item">
            {addressLabelOf(source)}
          </li>
        ))}
      </ol>
    </section>
  );
}
