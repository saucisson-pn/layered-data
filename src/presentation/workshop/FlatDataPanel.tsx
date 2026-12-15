import type { ReactElement } from "react";
import { useAppTranslation } from "../i18n.ts";
import type { WorkshopAddress, KeyRow } from "../../models/workshopReads.ts";
import { addressLabelOf } from "../../models/workshopReads.ts";

// Panel 3 of the workshop (item 39, original #239): the flattened
// data at the current address - the address strip (the layer, the
// path segments, each clickable to pop back to it) and the visible
// keys with their first-wins winner (the address that provided the
// value, measured by the read model, never asserted). A view row
// opens its sub-address; the whole walk is data.

/** Props of the FlatDataPanel component. */
export interface FlatDataPanelProps {
  readonly address: WorkshopAddress;
  readonly rows: readonly KeyRow[];
  readonly selectedKey: string | null;
  readonly historyLength: number;
  readonly onBack: () => void;
  readonly onReset: () => void;
  readonly onSegment: (index: number) => void;
  readonly onOpen: (target: WorkshopAddress) => void;
  readonly onSelectKey: (key: string | null) => void;
}

/** Panel 3: the flattened data at the current address. */
export function FlatDataPanel(props: FlatDataPanelProps): ReactElement {
  const { t } = useAppTranslation();
  return (
    <section className="workshop-panel workshop-panel--flat" aria-labelledby="workshop-flat-heading">
      <h2 id="workshop-flat-heading">{t("workshop.flat.panel")}</h2>
      <div className="workshop-address" data-testid="workshop-address">
        <button
          type="button"
          className="workshop-address__back"
          onClick={props.onBack}
          disabled={props.historyLength === 0}
          aria-label={t("workshop.flat.back")}
        >
          {t("workshop.flat.back")}
        </button>
        <button type="button" className="workshop-address__segment" onClick={props.onReset}>
          @{props.address.layer}
        </button>
        {props.address.path.map((segment, index) => (
          <button
            key={index}
            type="button"
            className="workshop-address__segment"
            onClick={() => props.onSegment(index)}
          >
            {segment}
          </button>
        ))}
      </div>
      {props.rows.length === 0 ? (
        <p className="workshop-panel__empty">{t("workshop.flat.empty")}</p>
      ) : (
        // The bounded scroll region of the key table (item 43): one
        // row per key of the layer, capped by the bound so a large
        // specification scrolls inside the panel instead of growing
        // the page - the header stays readable while scrolling.
        <div className="workshop-panel__scroll">
          <table className="workshop-keys" data-testid="workshop-keys">
            <thead>
              <tr>
                <th scope="col">{t("workshop.flat.key")}</th>
                <th scope="col">{t("workshop.flat.value")}</th>
                <th scope="col">{t("workshop.flat.winner")}</th>
              </tr>
            </thead>
            <tbody>
              {props.rows.map((row) => (
                <tr
                  key={row.key}
                  className={props.selectedKey === row.key ? "workshop-keys__row workshop-keys__row--selected" : "workshop-keys__row"}
                >
                  <td className="workshop-keys__key">
                    {row.kind === "view" ? (
                      <button type="button" className="workshop-keys__view-key" onClick={() => props.onOpen(row.target ?? props.address)}>
                        {row.key}
                      </button>
                    ) : (
                      <button type="button" className="workshop-keys__plain-key" onClick={() => props.onSelectKey(props.selectedKey === row.key ? null : row.key)}>
                        {row.key}
                      </button>
                    )}
                  </td>
                  <td className="workshop-keys__value">
                    {row.kind === "view" ? (
                      <button type="button" className="workshop-keys__view-value" onClick={() => props.onOpen(row.target ?? props.address)}>
                        {row.label}
                      </button>
                    ) : (
                      <span className={`workshop-keys__label workshop-keys__label--${row.kind}`}>{row.label}</span>
                    )}
                  </td>
                  <td className="workshop-keys__winner">{row.winner === null ? "—" : addressLabelOf(row.winner)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
