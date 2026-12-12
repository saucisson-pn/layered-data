import { LayerReference, PathReference, isDictionary } from "../domain/addresses.ts";
import type { RawTree, RawValue } from "../domain/addresses.ts";
import { REFINES_KEY } from "../domain/specialKeys.ts";

// The workshop inventory (item 38, original #202, #223, #231, #235):
// the measured shape of the corpus every public page reads. The
// corpus's compiled trees are walked once and answer a closed set of
// facts: the layers in a stable order (sorted by name, never the file
// read order - original #223), the refinement edges (inheritance:
// `refines` at the layer level) and the use edges (a formalism
// referenced in a member of another - a LayerReference value or a
// path reference anchored to another layer, original #235), the
// families (the generic grouping of original #231: one family per
// principal parent - the first `refines` target - a layer without a
// principal parent heading its own family), and the generation of
// each layer (the longest refinement walk from a root). Every count
// the pages display is measured here, never hardcoded (standing
// criterion of section 4).

/** One layer of the corpus: its name and its two edge lists, both stable-sorted. */
export interface InventoryLayer {
  readonly name: string;
  /** The layers this one refines (inheritance), in declared order. */
  readonly refines: readonly string[];
  /** The other layers this one uses in its members, sorted and deduplicated. */
  readonly uses: readonly string[];
}

/** One edge of the refinement graph: inheritance (refines) or use (original #235). */
export interface InventoryEdge {
  readonly kind: "refines" | "use";
  readonly from: string;
  readonly to: string;
}

/** One family of the hierarchy grouping (original #231): a head and its members. */
export interface InventoryFamily {
  /** The family's name: the principal parent, or the head layer itself when it has none. */
  readonly name: string;
  /** The family's members, sorted by name; the head included. */
  readonly members: readonly string[];
}

/** The measured counts of the corpus, displayed as data (never hardcoded). */
export interface InventoryCounts {
  readonly layers: number;
  readonly refinements: number;
  readonly uses: number;
  readonly generations: number;
  readonly families: number;
}

/** The workshop inventory: the corpus as one measured graph. */
export interface WorkshopInventory {
  /** Every layer, sorted by name - the stable order of every listing. */
  readonly layers: readonly InventoryLayer[];
  /** Every edge: all refinements first, then all uses, each in stable order. */
  readonly edges: readonly InventoryEdge[];
  /** The families, sorted by name (original #231). */
  readonly families: readonly InventoryFamily[];
  /** The generation of each layer: 0 for a root, else 1 + the deepest parent. */
  readonly ranks: Readonly<Record<string, number>>;
  readonly counts: InventoryCounts;
}

/** Fields of buildWorkshopInventory. */
export interface BuildWorkshopInventoryOptions {
  /** The compiled trees of the corpus, layer name to raw tree (the catalog's own shape). */
  readonly trees: Readonly<Record<string, RawTree>>;
}

/** The refinement targets of one layer's tree: the declared `refines` entries, in order. */
function refinesOf(tree: RawTree): readonly string[] {
  const entries = tree[REFINES_KEY];
  if (!Array.isArray(entries)) {
    return [];
  }
  const targets: string[] = [];
  for (const entry of entries) {
    if (entry instanceof LayerReference) {
      targets.push(entry.layer);
    } else if (entry instanceof PathReference) {
      // Defensive: a path reference in a layer-level refines list
      // still names a layer - its anchor.
      targets.push(entry.anchor);
    }
  }
  return targets;
}

/** Collects the other layers one tree uses: references in member values. */
function collectUses(options: { tree: RawTree; host: string; used: Set<string> }): void {
  for (const [key, value] of Object.entries(options.tree)) {
    if (key === REFINES_KEY) {
      // The layer-level refines list is inheritance, not use.
      continue;
    }
    collectUsesFromValue({ value, host: options.host, used: options.used });
  }
}

/** Walks one raw value, collecting the foreign layers it references. */
function collectUsesFromValue(options: { value: RawValue; host: string; used: Set<string> }): void {
  const { value, host, used } = options;
  if (value instanceof LayerReference) {
    if (value.layer !== host) {
      used.add(value.layer);
    }
    return;
  }
  if (value instanceof PathReference) {
    if (value.anchor !== host) {
      used.add(value.anchor);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectUsesFromValue({ value: item, host, used });
    }
    return;
  }
  if (isDictionary(value)) {
    for (const child of Object.values(value)) {
      collectUsesFromValue({ value: child, host, used });
    }
  }
}

/** Fields of ranksOf. */
interface RanksOfOptions {
  readonly refinesByLayer: Readonly<Record<string, readonly string[]>>;
  readonly names: readonly string[];
}

/**
 * The generation of each layer: the longest refinement walk from a
 * root, computed by relaxation - a layer without parents is 0, every
 * other layer is 1 + the deepest parent. The walk is capped at the
 * layer count, so a malformed cyclic corpus answers a finite rank
 * instead of looping; the kernel's own gates refuse such a corpus
 * elsewhere.
 */
function ranksOf(options: RanksOfOptions): Readonly<Record<string, number>> {
  const ranks: Record<string, number> = {};
  for (const name of options.names) {
    ranks[name] = 0;
  }
  for (let round = 0; round < options.names.length; round += 1) {
    let moved = false;
    for (const name of options.names) {
      for (const target of options.refinesByLayer[name] ?? []) {
        const candidate = (ranks[target] ?? 0) + 1;
        if (candidate > (ranks[name] ?? 0)) {
          ranks[name] = candidate;
          moved = true;
        }
      }
    }
    if (!moved) {
      break;
    }
  }
  return ranks;
}

/**
 * Builds the workshop inventory from the corpus's compiled trees: one
 * walk, every fact measured. Edges whose target the corpus does not
 * serve are kept in the layer's list but carry no use edge - a use is
 * a relation between two served layers, and a dangling name is not a
 * node of the graph.
 */
export function buildWorkshopInventory(options: BuildWorkshopInventoryOptions): WorkshopInventory {
  const names = Object.keys(options.trees).sort();
  const refinesByLayer: Record<string, readonly string[]> = {};
  const usesByLayer: Record<string, readonly string[]> = {};
  for (const name of names) {
    const tree = options.trees[name] ?? {};
    const refines = refinesOf(tree);
    refinesByLayer[name] = refines;
    const used = new Set<string>();
    collectUses({ tree, host: name, used });
    usesByLayer[name] = [...used].filter((target) => target !== name && target in options.trees).sort();
  }
  const layers: InventoryLayer[] = names.map((name) => ({ name, refines: refinesByLayer[name] ?? [], uses: usesByLayer[name] ?? [] }));
  const edges: InventoryEdge[] = [];
  for (const layer of layers) {
    for (const target of layer.refines) {
      if (target in options.trees) {
        edges.push({ kind: "refines", from: layer.name, to: target });
      }
    }
  }
  for (const layer of layers) {
    for (const target of layer.uses) {
      edges.push({ kind: "use", from: layer.name, to: target });
    }
  }
  // The family grouping (original #231): the principal parent is the
  // first refinement target; a layer without one heads its own family.
  const familyByLayer: Record<string, string> = {};
  for (const layer of layers) {
    const principal = layer.refines.find((target) => target in options.trees) ?? null;
    familyByLayer[layer.name] = principal ?? layer.name;
  }
  const familyNames = [...new Set(Object.values(familyByLayer))].sort();
  const families: InventoryFamily[] = familyNames.map((family) => ({
    name: family,
    members: names.filter((name) => familyByLayer[name] === family),
  }));
  const ranks = ranksOf({ refinesByLayer, names });
  const generations = new Set(Object.values(ranks)).size;
  return {
    layers,
    edges,
    families,
    ranks,
    counts: {
      layers: layers.length,
      refinements: edges.filter((edge) => edge.kind === "refines").length,
      uses: edges.filter((edge) => edge.kind === "use").length,
      generations,
      families: families.length,
    },
  };
}
