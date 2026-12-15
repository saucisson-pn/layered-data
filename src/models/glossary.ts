// The glossary (item 40, original #230, findings #323, #324, #325):
// the marked notions' definitions, one entry per concept, one name
// per concept. The glossary page of the original is not rebuilt
// (original #229 removed it): the definitions live in the tooltips
// of the marked terms, and the coverage property asserts that every
// mark of both tutorial locales resolves to one entry here - the
// finding #323 hole (the product's own core concepts without a
// definition) is closed by measurement, not by vigilance. The
// naming standard of finding #325 holds: "first-wins" is the
// mechanism's one name, "the first definition wins" is the prose;
// the lens/viewpoint pair is the only rendering-vocabulary (no
// "look", no "facet" - finding #324's five names are not rebuilt).

/** The canonical key of a glossary concept: a bare string can never
 * pose as one - the brand is acquired only at the boundaries that read
 * or declare keys (the prose parser, the glossary itself), never by
 * accident. */
export type GlossaryKey = string & { readonly brand: "GlossaryKey" };

/** Brands a string as a GlossaryKey at a boundary - the prose parse and
 * the glossary's own declarations; nowhere else. */
export function asGlossaryKey(value: string): GlossaryKey {
  return value as GlossaryKey;
}

/** One glossary entry: the canonical key, the localized term and the full definition - never truncated. */
export interface GlossaryEntry {
  /** The canonical key the prose marks - one name per concept. */
  readonly key: GlossaryKey;
  readonly term: { readonly en: string; readonly fr: string };
  readonly definition: { readonly en: string; readonly fr: string };
}

/** The closed set of the marked notions, in stable order. */
export const GLOSSARY: readonly GlossaryEntry[] = [
  {
    key: asGlossaryKey("layer"),
    term: { en: "layer", fr: "couche" },
    definition: {
      en: "A named block of definitions. Formalisms and models are layers; layers stack by refinement and read through one rule: the first definition wins.",
      fr: "Un bloc de définitions nommé. Les formalismes et les modèles sont des couches ; les couches s'empilent par raffinement et se lisent par une seule règle : la première définition l'emporte.",
    },
  },
  {
    key: asGlossaryKey("refinement"),
    term: { en: "refinement", fr: "raffinement" },
    definition: {
      en: "The stacking relation: a layer refines its parents, sees everything they define, and adds or overrides its own members.",
      fr: "La relation d'empilement : une couche raffine ses parents, voit tout ce qu'ils définissent, et ajoute ou surcharge ses propres membres.",
    },
  },
  {
    key: asGlossaryKey("first-wins"),
    term: { en: "first-wins", fr: "first-wins" },
    definition: {
      en: "The one read rule of the stack: walking the refinement order, the first definition found at an address is the value - by data, never by an engine's heuristic.",
      fr: "La règle unique de lecture de la pile : en suivant l'ordre de raffinement, la première définition trouvée à une adresse est la valeur - par les données, jamais par une heuristique du moteur.",
    },
  },
  {
    key: asGlossaryKey("late-binding"),
    term: { en: "late binding", fr: "liaison tardive" },
    definition: {
      en: "A written reference keeps its target unresolved until the read: the same source stacks differently over different parents.",
      fr: "Une référence écrite garde sa cible non résolue jusqu'à la lecture : la même source s'empile différemment sur des parents différents.",
    },
  },
  {
    key: asGlossaryKey("specification"),
    term: { en: "specification", fr: "spécification" },
    definition: {
      en: "The member of a layer that declares what it provides: its types and their abstract members, refined by the children into concrete values.",
      fr: "Le membre d'une couche qui déclare ce qu'elle fournit : ses types et leurs membres abstraits, raffinés par les enfants en valeurs concrètes.",
    },
  },
  {
    key: asGlossaryKey("abstract"),
    term: { en: "abstract", fr: "abstrait" },
    definition: {
      en: "Declared without a value: the member exists, and a child layer provides the value - the first one met on the refinement walk.",
      fr: "Déclaré sans valeur : le membre existe, et une couche enfant fournit la valeur - la première rencontrée sur la marche de raffinement.",
    },
  },
  {
    key: asGlossaryKey("reference"),
    term: { en: "reference", fr: "référence" },
    definition: {
      en: "What the language writes to name another layer or a path inside one: @layer, @layer/path - resolved at read time, late binding preserved.",
      fr: "Ce que le langage écrit pour nommer une autre couche ou un chemin à l'intérieur d'une : @layer, @layer/chemin - résolu au moment de la lecture, liaison tardive préservée.",
    },
  },
  {
    key: asGlossaryKey("address"),
    term: { en: "address", fr: "adresse" },
    definition: {
      en: "A layer and a path within it: the pair every read, closure and view of the workshop walks.",
      fr: "Une couche et un chemin en son sein : le couple que toute lecture, toute fermeture et toute vue de l'atelier parcourt.",
    },
  },
];

/** Fields of glossaryEntryOf. */
export interface GlossaryEntryOfOptions {
  readonly key: GlossaryKey;
}

/** The entry of one canonical key, null when the glossary does not carry it. */
export function glossaryEntryOf(options: GlossaryEntryOfOptions): GlossaryEntry | null {
  for (const entry of GLOSSARY) {
    if (entry.key === options.key) {
      return entry;
    }
  }
  return null;
}
