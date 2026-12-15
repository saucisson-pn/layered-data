// The view inventory (rebuild item 47, original #283): every view of
// the corpus, DERIVED from the assembled space - never a hand-written
// list. A view is a layer whose root closure carries view-scheme: it
// binds a model (the layer seen), a display (the lens that dresses
// it) and a zoom (the reading level), and it may pose positions -
// the viewpoint's own placement decisions, data exactly like the
// model's. petrinet-view is the measured proof the binding is
// partial by design: a bound lens over an unbound model (the family
// viewpoint); kahn-course is the full binding - the dinner through
// the Kahn lens, with the legal degradation to the generic circle.
// Everything here is a pure observation of the space: nothing is
// written, no verdict changes, and a missing binding is null -
// stated, never guessed.

import { AddressView } from "../domain/addresses.ts";
import { asLayerName, asLayerPath } from "../domain/identifiers.ts";
import type { LayerName } from "../domain/identifiers.ts";
import type { Space } from "../domain/space.ts";

/** The scheme every view refines: the marker of the view zone. */
export const VIEW_SCHEME_NAME: LayerName = asLayerName("view-scheme");

/** Fields of the view-binding reads. */
interface ViewBinding {
  readonly model: LayerName | null;
  readonly display: LayerName | null;
  readonly zoom: string | null;
}

/**
 * One derived inventory entry: the view's name, its bindings and the
 * member keys of the positions block it carries (the viewpoint's own
 * decisions, empty when the model carries them or none exist).
 */
export interface ViewInventoryEntry {
  readonly name: LayerName;
  readonly model: LayerName | null;
  readonly display: LayerName | null;
  readonly zoom: string | null;
  readonly positions: readonly string[];
}

/** Fields of isViewLayer. */
export interface IsViewLayerOptions {
  readonly space: Space;
  readonly layer: LayerName;
}

/**
 * Is this layer a view? The answer is DERIVED: the root closure of a
 * view carries view-scheme's root address. A layer that merely cites
 * a view is not a view - the closure is the only judge.
 */
export function isViewLayer(options: IsViewLayerOptions): boolean {
  const closure = options.space.closure({ layer: options.layer, path: [] });
  return closure.some(([layer]) => layer === VIEW_SCHEME_NAME);
}

/** Fields of viewBindingOf. */
export interface ViewBindingOfOptions {
  readonly space: Space;
  readonly layer: LayerName;
}

/**
 * Reads one view's bindings: the model and the display resolve
 * through the space (a layer reference becomes the designated
 * layer), the zoom is the declared reading level. An abstract slot or
 * a missing key is null - the binding is partial, stated as what it
 * is, never coerced.
 */
export function viewBindingOf(options: ViewBindingOfOptions): ViewBinding {
  const model = options.space.read({ layer: options.layer, path: [], key: "model" });
  const display = options.space.read({ layer: options.layer, path: [], key: "display" });
  const zoom = options.space.read({ layer: options.layer, path: [], key: "zoom" });
  return {
    model: model instanceof AddressView ? model.layer : null,
    display: display instanceof AddressView ? display.layer : null,
    zoom: typeof zoom === "string" ? zoom : null,
  };
}

/** Fields of viewOf. */
export interface ViewOfOptions {
  readonly space: Space;
  readonly layer: LayerName;
}

/**
 * One view's full inventory entry, null when the layer is not a view.
 * The positions are the member keys of the view's own positions
 * block - the placement decisions the viewpoint poses itself.
 */
export function viewOf(options: ViewOfOptions): ViewInventoryEntry | null {
  if (!isViewLayer({ space: options.space, layer: options.layer })) {
    return null;
  }
  const binding = viewBindingOf({ space: options.space, layer: options.layer });
  const positionsPath = asLayerPath(["positions"]);
  const positionsNode = options.space.raw({ layer: options.layer, path: positionsPath });
  const positions = positionsNode !== null ? options.space.keys({ layer: options.layer, path: positionsPath }) : [];
  return { name: options.layer, ...binding, positions };
}

/** Fields of viewInventoryOf. */
export interface ViewInventoryOfOptions {
  readonly space: Space;
}

/**
 * The whole view inventory, derived from the space in the layers'
 * stable order: every layer whose root closure carries view-scheme,
 * with its bindings and its own positions. The scheme itself is not
 * listed - it POSES the slots, it views nothing. The inventory is
 * measured off the corpus - adding a view to the corpus adds it
 * here, nothing is hand-written.
 */
export function viewInventoryOf(options: ViewInventoryOfOptions): readonly ViewInventoryEntry[] {
  const inventory: ViewInventoryEntry[] = [];
  const names = Object.keys(options.space.layers).map(asLayerName).sort();
  for (const name of names) {
    if (name === VIEW_SCHEME_NAME) {
      continue;
    }
    const entry = viewOf({ space: options.space, layer: name });
    if (entry !== null) {
      inventory.push(entry);
    }
  }
  return inventory;
}
