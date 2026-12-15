import { AddressView, LayerReference, PathReference } from "../domain/addresses.ts";
import type { RawValue, RawTree } from "../domain/addresses.ts";
import { asLayerName, asLayerPath } from "../domain/identifiers.ts";
import { makeSpace } from "../domain/space.ts";
import type { Space, ReadObservation, ReadStatus } from "../domain/space.ts";
import { parseLanguage } from "../domain/language/parser.ts";
import { compileLanguage } from "../domain/language/compiler.ts";

// The workshop's read model (item 39, original #200, #239): the pure
// bridge between the kernel's Space and the panels' view data. The
// panels never touch the Space directly - every row they render is
// measured here: the visible keys with their first-wins winner, the
// observable scan of one key (provides / transparent / absent, in
// walk order), the closure of an address, the refinement chain of
// the current line (bounded, cycle-guarded - the cascade strip's
// semantics), and the deterministic labels of the values. The
// assembly merges the built-in corpus with the user's shared
// formalisms into ONE space - the workshop reads the same kernel the
// specification harness judges; a user source that does not parse
// is a visible failure, never a silently thinner space.

/** The UI's address: a layer and a path, plain strings at the edge. */
export interface WorkshopAddress {
  readonly layer: string;
  readonly path: readonly string[];
}

/** One visible key of the flattened panel: its kind, label, winner and sub-address. */
export interface KeyRow {
  readonly key: string;
  readonly kind: "scalar" | "list" | "view" | "absent";
  readonly label: string;
  /** The sub-address the row opens when the value is a view. */
  readonly target: WorkshopAddress | null;
  /** The address that provided the value (first-wins), null when absent. */
  readonly winner: WorkshopAddress | null;
}

/** One row of the mechanism's observable scan. */
export interface ScanRow {
  readonly source: WorkshopAddress;
  readonly status: ReadStatus;
  readonly label: string;
}

/** The measured outcome of one key's read. */
export interface KeyScan {
  readonly rows: readonly ScanRow[];
  /** The index of the winning row in the walk, -1 when nothing provides. */
  readonly winnerIndex: number;
}

/** The assembled workshop: one space over the corpus and the shared formalisms. */
export interface AssembledWorkshop {
  readonly space: Space;
  /** Every layer of the space, sorted - the stable order of every listing. */
  readonly layerNames: readonly string[];
  /** Each layer's whole source: the corpus file or the shared wire payload. */
  readonly sources: Readonly<Record<string, string>>;
  /** The shared layers whose source did not parse - visible, never skipped silently. */
  readonly parseFailures: readonly string[];
}

/** The bound of the refinement chain - the cascade is read crank by crank. */
const CHAIN_MAX_DEPTH = 8;

/** The address of a kernel source, at the UI's edge. */
function addressOf(source: readonly [string, readonly string[]]): WorkshopAddress {
  return { layer: source[0], path: [...source[1]] };
}

/** The label of one address: @layer or @layer/seg/seg. */
export function addressLabelOf(address: WorkshopAddress): string {
  return address.path.length === 0 ? `@${address.layer}` : `@${address.layer}/${address.path.join("/")}`;
}

/** Fields of valueLabelOf. */
export interface ValueLabelOptions {
  readonly value: RawValue | AddressView | null;
}

/**
 * The deterministic label of one read value: scalars as themselves,
 * lists element by element, layer references as @layer, path
 * references as @anchor/seg/seg, address views as their address,
 * null as the absent marker. The label is data, never a guess.
 */
export function valueLabelOf(options: ValueLabelOptions): string {
  const { value } = options;
  if (value === null) {
    return "∅";
  }
  if (value instanceof AddressView) {
    return addressLabelOf({ layer: value.layer, path: [...value.path] });
  }
  if (value instanceof LayerReference) {
    return `@${value.layer}`;
  }
  if (value instanceof PathReference) {
    return `@${value.anchor}/${value.path.join("/")}`;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => valueLabelOf({ value: item })).join(", ")}]`;
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  return String(value);
}

/** Fields of visibleKeyRowsOf. */
export interface VisibleKeyRowsOptions {
  readonly space: Space;
  readonly address: WorkshopAddress;
}

/**
 * The visible keys of an address (panel 3, the flattened data): every
 * key in closure order with its first-wins winner and its sub-address
 * when the value opens one - the special keys never surface.
 */
export function visibleKeyRowsOf(options: VisibleKeyRowsOptions): readonly KeyRow[] {
  const layer = asLayerName(options.address.layer);
  const path = asLayerPath(options.address.path);
  const rows: KeyRow[] = [];
  for (const key of options.space.keys({ layer, path })) {
    const scan: ReadObservation[] = [];
    const value = options.space.read({ layer, path, key, scan });
    const winnerRow = scan.find((observation) => observation.status === "provides");
    const winner = winnerRow === undefined ? null : addressOf(winnerRow.source);
    if (value instanceof AddressView) {
      rows.push({ key, kind: "view", label: valueLabelOf({ value }), target: { layer: value.layer, path: [...value.path] }, winner });
      continue;
    }
    if (value === null) {
      rows.push({ key, kind: "absent", label: valueLabelOf({ value: null }), target: null, winner });
      continue;
    }
    if (Array.isArray(value)) {
      rows.push({ key, kind: "list", label: valueLabelOf({ value }), target: null, winner });
      continue;
    }
    rows.push({ key, kind: "scalar", label: valueLabelOf({ value }), target: null, winner });
  }
  return rows;
}

/** Fields of scanOf. */
export interface ScanOfOptions {
  readonly space: Space;
  readonly address: WorkshopAddress;
  readonly key: string;
}

/**
 * The observable scan of one key (panel 4, the mechanism): every
 * source of the closure in walk order with its status and raw label,
 * and the winning row - the first-wins read made visible crank by
 * crank.
 */
export function scanOf(options: ScanOfOptions): KeyScan {
  const layer = asLayerName(options.address.layer);
  const path = asLayerPath(options.address.path);
  const scan: ReadObservation[] = [];
  options.space.read({ layer, path, key: options.key, scan });
  const rows: ScanRow[] = scan.map((observation) => ({
    source: addressOf(observation.source),
    status: observation.status,
    label: valueLabelOf({ value: observation.raw }),
  }));
  const winnerIndex = rows.findIndex((row) => row.status === "provides");
  return { rows, winnerIndex };
}

/** Fields of closureOf. */
export interface ClosureOfOptions {
  readonly space: Space;
  readonly address: WorkshopAddress;
}

/**
 * The closure of an address as the mechanism's fold: the ordered,
 * deduplicated list of the addresses that define it, from the most
 * specific to the most generic.
 */
export function closureOf(options: ClosureOfOptions): readonly WorkshopAddress[] {
  return options.space
    .closure({ layer: asLayerName(options.address.layer), path: asLayerPath(options.address.path) })
    .map(addressOf);
}

/** Fields of refinementChainOf. */
export interface RefinementChainOptions {
  readonly space: Space;
  readonly address: WorkshopAddress;
}

/**
 * The chain of refined types of the current line (panel 5, the
 * resolution cascade): the refines declared at the address, followed
 * step by step - bounded and cycle-guarded, the chain is read crank
 * by crank exactly like the original's.
 */
export function refinementChainOf(options: RefinementChainOptions): readonly WorkshopAddress[] {
  const chain: WorkshopAddress[] = [];
  const seen = new Set<string>();
  let current: WorkshopAddress = options.address;
  while (chain.length < CHAIN_MAX_DEPTH) {
    const key = addressLabelOf(current);
    if (seen.has(key)) {
      break;
    }
    seen.add(key);
    const layer = asLayerName(current.layer);
    const path = asLayerPath(current.path);
    const scan: ReadObservation[] = [];
    const refines = options.space.read({ layer, path, key: "refines", scan });
    if (!Array.isArray(refines)) {
      break;
    }
    let next: WorkshopAddress | null = null;
    for (const entry of refines) {
      if (entry instanceof PathReference) {
        next = { layer: entry.anchor, path: [...entry.path] };
        break;
      }
      if (entry instanceof LayerReference) {
        next = { layer: entry.layer, path: [] };
        break;
      }
    }
    if (next === null || seen.has(addressLabelOf(next))) {
      break;
    }
    chain.push(next);
    current = next;
  }
  return chain;
}

/** Fields of assembleWorkshopSpace. */
export interface AssembleWorkshopSpaceOptions {
  /** The built-in corpus's compiled trees and their sources (the build-time corpus of item 38). */
  readonly builtinTrees: Readonly<Record<string, RawTree>>;
  readonly builtinSources: Readonly<Record<string, string>>;
  /** The shared formalisms of the wire: name and whole source. */
  readonly userLayers: readonly Readonly<{ name: string; source: string }>[];
}

/**
 * Assembles the workshop's ONE space: the built-in corpus and the
 * shared formalisms, compiled through the same kernel, merged - a
 * user formalism's namespaced name never collides with a bare
 * built-in. A shared source that does not parse joins the visible
 * parse failures and stays out of the space - never a silently
 * thinner assembly. The layer names keep the stable sorted order.
 */
export function assembleWorkshopSpace(options: AssembleWorkshopSpaceOptions): AssembledWorkshop {
  const trees: Record<string, RawTree> = {};
  const sources: Record<string, string> = {};
  for (const [name, tree] of Object.entries(options.builtinTrees)) {
    trees[name] = tree;
    sources[name] = options.builtinSources[name] ?? "";
  }
  const parseFailures: string[] = [];
  for (const layer of options.userLayers) {
    const parsed = parseLanguage({ source: layer.source });
    if (parsed.diagnostics.length > 0) {
      parseFailures.push(layer.name);
      continue;
    }
    const compiled = compileLanguage({ layers: parsed.layers });
    for (const [name, tree] of Object.entries(compiled.layers)) {
      trees[name] = tree;
      sources[name] = layer.source;
    }
  }
  return {
    space: makeSpace({ trees: trees }),
    layerNames: Object.keys(trees).sort(),
    sources,
    parseFailures,
  };
}
