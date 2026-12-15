import type { ReactElement } from "react";
import type { LayerName } from "../../domain/identifiers.ts";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import { useAppTranslation } from "../i18n.ts";

// The formalisms page (item 38, original #223, #226): the layer list
// on the LEFT of the screen - the original listed them on top and
// wasted the height - in the corpus's stable order (sorted names,
// never the file read order), every entry a real link to its own
// formalism address, the selected one carrying aria-current. The
// right side shows one formalism's measured facts: its family, its
// generation, the two edge kinds in both directions, and its whole
// source file (the unit of writing, issue 23). The flattened view
// and the source highlighting are items 39 and 40; this page states
// the corpus's own truth and links into itself.

/** The generation of a layer the corpus does not rank: a root's. */
const ROOT_GENERATION = 0;

/** The route prefix of the single formalism page. */
const FORMALISM_ROUTE_PREFIX = "/formalism/";

/** Props of the FormalismsPage component. */
export interface FormalismsPageProps {
  readonly corpus: WorkshopCorpus;
  /** The selected formalism's name, undefined on the bare list page. */
  readonly layer?: LayerName;
}

/** One fact row of the formalism panel: its label and its values as links. */
function FactRow(props: { label: string; values: readonly string[] }): ReactElement {
  const unknown = props.values.length === 0 ? <span className="formalism__none">—</span> : null;
  return (
    <p className="formalism__fact">
      <span className="formalism__fact-label">{props.label}</span>
      {props.values.map((value) => (
        <a key={value} className="formalism__fact-link" href={`${FORMALISM_ROUTE_PREFIX}${value}`}>
          {value}
        </a>
      ))}
      {unknown}
    </p>
  );
}

/** The formalisms page: the stable list on the left, one formalism on the right. */
export function FormalismsPage(props: FormalismsPageProps): ReactElement {
  const { t } = useAppTranslation();
  const inventory = props.corpus.inventory;
  const selected = props.layer !== undefined ? inventory.layers.find((layer) => layer.name === props.layer) : undefined;
  const familyOf = (name: LayerName): string => {
    for (const family of inventory.families) {
      if (family.members.includes(name)) {
        return family.name;
      }
    }
    return t("formalisms.unknown");
  };
  const reverse = (options: { readonly name: string; readonly kind: "refines" | "use" }): readonly string[] => {
    const { name, kind } = options;
    const sources = inventory.edges
      .filter((edge) => edge.kind === kind && edge.to === name)
      .map((edge) => edge.from);
    return [...new Set(sources)].sort();
  };
  return (
    <article data-testid="formalisms-page" className="formalisms">
      <h1>{t("formalisms.title")}</h1>
      <div className="formalisms__layout">
        <nav className="formalisms__list" aria-label={t("formalisms.list.label")}>
          {inventory.layers.map((layer) => (
            <a
              key={layer.name}
              href={`${FORMALISM_ROUTE_PREFIX}${layer.name}`}
              className="formalisms__list-link"
              aria-current={selected !== undefined && selected.name === layer.name ? "page" : undefined}
            >
              {layer.name}
            </a>
          ))}
        </nav>
        <div className="formalisms__panel">
          {selected === undefined ? (
            props.layer !== undefined ? (
              <p className="formalisms__missing" data-testid="formalisms-missing">
                {t("formalisms.not-found", { name: props.layer })}
              </p>
            ) : (
              <p className="formalisms__prompt">{t("formalisms.empty")}</p>
            )
          ) : (
            <section className="formalism" data-testid="formalism-panel">
              <h2>{selected.name}</h2>
              <FactRow label={t("formalisms.family")} values={[familyOf(selected.name)]} />
              <FactRow label={t("formalisms.generation")} values={[String(inventory.ranks[selected.name] ?? ROOT_GENERATION)]} />
              <FactRow label={t("formalisms.refines")} values={selected.refines} />
              <FactRow label={t("formalisms.refined-by")} values={reverse({ name: selected.name, kind: "refines" })} />
              <FactRow label={t("formalisms.uses")} values={selected.uses} />
              <FactRow label={t("formalisms.used-by")} values={reverse({ name: selected.name, kind: "use" })} />
              <h3>{t("formalisms.source")}</h3>
              <pre className="formalism__source">{props.corpus.sources[selected.name] ?? ""}</pre>
            </section>
          )}
        </div>
      </div>
    </article>
  );
}
