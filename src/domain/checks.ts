// The checks: the registry's algorithms, the reader of its data, and
// the two strates of the constraint semantics (rebuild plan item
// 15; original ADR-0101, ADR-0102, ADR-0105).
//
// One rule throughout: a check is a LABEL carried by the data (the
// `checks` special key), inherited through the closure; only its
// resolution lives here. The CONTRACTS are data since ADR-0102: the
// `check-registry` layer of the corpus declares where every label
// judges and which slots it must read, and this file only READS it
// (`registryContractsOf`) and binds the label to its ALGORITHM
// (`checkRegistry`). The data declares what a check means, the
// kernel says how it executes, and the meta-audit
// (`registryAuditOf`) holds the two answer for each other.
//
// Two strates, one reading: the algorithmic table is the base's
// execution (`runChecks` - the original ADR-0102 registry binding);
// the declarative strate (`runChecksFirstOrder`) judges the labels that
// carry a COUPLE - the check definitions written in the language
// itself (`check name { ... }`, original ADR-0105) - with the
// witnesses free of the falsifying assignment. The specification
// harness measures the two against each other, address by address;
// a falsified sentence ships EVERY witness, an exhausted formula
// never judges in silence.
//
// The algorithms read NO domain name in hard - neither collection,
// nor role, nor layer name. They declare their slots; the carrying
// layers bind them under the `bindings` special key (an abstract
// slot at the generic level, bound by the formalism that fixes it),
// first-winner per slot across the closure. An unbound slot is
// never guessed - the check withdraws and records its vacancy.

import { asLayerName, type LayerName, type LayerPath, asPathSegment, flatAddressKey, encodeKeySegment } from "./identifiers.ts";
import {
  type Address,
  AddressView,
  type RawValue,
  addressesEqual,
  isDictionary,
} from "./addresses.ts";
import type { Space } from "./space.ts";
import { fact } from "./messages.ts";
import { designatedAddress } from "./desugaring.ts";
import {
  canonicalFormula,
  evaluateFormula,
  quantifiedVariablesOf,
  renderJudgmentMessage,
  templateTermsOf,
  tryParseFormula,
} from "./formulas.ts";

// ---- the shared vocabulary of the checks ---------------------------

/** The separator inside an edge-end signature - a control character
 * that never occurs in a rendered address. */
const SIGNATURE_SEPARATOR = "\u0002";

/** The separator inside a deduplication key, between the address and
 * the carried label - a control character that never occurs in a
 * rendered address or an encoded key segment. */
const DEDUPLICATION_SEPARATOR = "\u0001";

/** The rendering of one address - the one quoting of the kernel:
 * `layer::path`, the root as `layer::.`. The check errors prefix
 * it (specification section 9), the witnesses quote it. */
function addressRepresentation(address: Address): string {
  return address[0] + "::" + (address[1].join("/") || ".");
}

/** The concrete node a view designates: the first source of the
 * address's closure - the most specific address that defines it -
 * or the view's own address when the closure is empty. */
function concreteNodeOf({ space, view }: { space: Space; view: AddressView }): Address {
  const designated = designatedAddress({ space, layer: view.layer, path: view.path });
  return designated !== null ? designated : [view.layer, view.path];
}

/** The flattened view of one layer: every address of its own tree,
 * pre-order, the siblings in key order - the walk the checks judge
 * on (specification section 9: the walk of the layer's flattened
 * view). A member resolves into the walked layer or the walk does
 * not descend it: the flattened view is the layer's own. */
export function walkFlattened({ space, layer }: { space: Space; layer: LayerName }): Address[] {
  const output: Address[] = [];
  const stack: Address[] = [[layer, []]];
  while (stack.length > 0) {
    const top = stack.pop();
    if (top === undefined) break;
    output.push(top);
    const [walkLayer, walkPath] = top;
    const keys = space.keys({ layer: walkLayer, path: walkPath });
    for (let index = keys.length - 1; index >= 0; index--) {
      const key = keys[index];
      if (key === undefined) continue;
      const value = space.read({ layer: walkLayer, path: walkPath, key });
      if (value instanceof AddressView && value.layer === walkLayer) {
        stack.push([walkLayer, [...walkPath, asPathSegment(key)]]);
      }
    }
  }
  return output;
}

/** The first-winner bound value of one slot across the closure of
 * an address: the `bindings` dictionaries of the closure sources,
 * read in specificity order. Null when no source binds the slot. */
function boundSlotValue({
  space,
  view,
  slot,
}: {
  space: Space;
  view: AddressView;
  slot: string;
}): RawValue {
  for (const [sourceLayer, sourcePath] of space.closure({ layer: view.layer, path: view.path })) {
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (isDictionary(node) && isDictionary(node["bindings"])) {
      const value = node["bindings"][slot];
      if (value !== null && value !== undefined) return value;
    }
  }
  return null;
}

/** The bound string of a slot, or null: the slot names a key of the
 * judged address (a collection, a role). */
function boundKey({
  space,
  view,
  slot,
}: {
  space: Space;
  view: AddressView;
  slot: string;
}): string | null {
  const value = boundSlotValue({ space, view, slot });
  return typeof value === "string" ? value : null;
}

// ---- the two generic checks of the original kernel ------------------

/** containers: every field with a `container` in its specification
 * references an element of that container. The check reads the
 * specification views as they stand - no slot, no domain name. */
function checkContainers({ space, view }: { space: Space; view: AddressView }): string[] {
  const specification = space.read({ layer: view.layer, path: view.path, key: "specification" });
  if (!(specification instanceof AddressView)) return [];
  const record = space.read({
    layer: specification.layer,
    path: specification.path,
    key: "record",
  });
  if (!(record instanceof AddressView)) return [];
  const errors: string[] = [];
  for (const field of space.keys({ layer: record.layer, path: record.path })) {
    const fieldSpecification = space.read({ layer: record.layer, path: record.path, key: field });
    if (!(fieldSpecification instanceof AddressView)) continue;
    const container = space.read({
      layer: fieldSpecification.layer,
      path: fieldSpecification.path,
      key: "container",
    });
    if (!(container instanceof AddressView)) continue;
    const value = space.read({ layer: view.layer, path: view.path, key: field });
    if (!(value instanceof AddressView)) continue;
    if (!isMemberOf({ space, value, container })) {
      errors.push(
        "containers: field '" +
          field +
          "' = " +
          addressRepresentation([value.layer, value.path]) +
          " out of " +
          addressRepresentation([container.layer, container.path]),
      );
    }
  }
  return errors;
}

/** Membership is enumeration: a value belongs to a container when
 * the concrete node it designates is also designated by a member
 * of the container. The shortcut holds for a direct child only. */
function isMemberOf({
  space,
  value,
  container,
}: {
  space: Space;
  value: AddressView;
  container: AddressView;
}): boolean {
  if (
    value.layer === container.layer &&
    value.path.length === container.path.length + 1 &&
    container.path.every((segment, index) => value.path[index] === segment)
  ) {
    return true;
  }
  const wanted = concreteNodeOf({ space, view: value });
  for (const key of space.keys({ layer: container.layer, path: container.path })) {
    const designated = designatedAddress({
      space,
      layer: container.layer,
      path: [...container.path, asPathSegment(key)],
    });
    if (designated !== null && addressesEqual({ first: designated, second: wanted })) return true;
  }
  return false;
}

/** cardinality: the minimum and maximum of the collection the
 * specification designates, read across the view (inherited). */
function checkCardinality({ space, view }: { space: Space; view: AddressView }): string[] {
  const specification = space.read({ layer: view.layer, path: view.path, key: "specification" });
  if (!(specification instanceof AddressView)) return [];
  const collection = space.read({
    layer: specification.layer,
    path: specification.path,
    key: "collection",
  });
  if (!(collection instanceof AddressView)) return [];
  const minimum = space.read({ layer: collection.layer, path: collection.path, key: "minimum" });
  const maximum = space.read({ layer: collection.layer, path: collection.path, key: "maximum" });
  if (minimum === null && maximum === null) return [];
  const count = space.keys({ layer: view.layer, path: view.path }).length;
  const errors: string[] = [];
  if (typeof minimum === "number" && count < minimum) {
    errors.push("cardinality: " + count + " < min=" + minimum);
  }
  if (typeof maximum === "number" && count > maximum) {
    errors.push("cardinality: " + count + " > max=" + maximum);
  }
  return errors;
}

// ---- the end algebra of edges and arcs ------------------------------

/** The ends of an edge through its arrows: the concrete nodes the
 * arrows point, deduplicated; `empty` says the edge declares no
 * visible arrow. The roles are bindings, never constants. */
function edgeEnds({
  space,
  view,
  arrows,
  vertexRole,
}: {
  space: Space;
  view: AddressView;
  arrows: string;
  vertexRole: string;
}): { ends: Address[]; empty: boolean } {
  const arrowPath: LayerPath = [...view.path, asPathSegment(arrows)];
  const arrowKeys = space.keys({ layer: view.layer, path: arrowPath });
  const ends: Address[] = [];
  for (const arrowKey of arrowKeys) {
    const vertex = space.read({
      layer: view.layer,
      path: [...arrowPath, asPathSegment(arrowKey)],
      key: vertexRole,
    });
    if (!(vertex instanceof AddressView)) continue;
    const concrete = concreteNodeOf({ space, view: vertex });
    if (!ends.some((existing) => addressesEqual({ first: existing, second: concrete }))) ends.push(concrete);
  }
  return { ends, empty: arrowKeys.length === 0 };
}

/** The ordered pair (source, target) of an arc - the multidigraph
 * idiom. The role names are bindings (`end-source` /
 * `end-target`), and the binding lives on the TYPE, not at the
 * root: the type is in the arc's closure, the root never is. */
function orderedEnds({
  space,
  view,
}: {
  space: Space;
  view: AddressView;
}): [Address, Address] | null {
  const sourceRole = boundKey({ space, view, slot: "end-source" });
  const targetRole = boundKey({ space, view, slot: "end-target" });
  if (sourceRole === null || targetRole === null) return null;
  const source = space.read({ layer: view.layer, path: view.path, key: sourceRole });
  const target = space.read({ layer: view.layer, path: view.path, key: targetRole });
  if (source instanceof AddressView && target instanceof AddressView) {
    return [
      concreteNodeOf({ space, view: source }),
      concreteNodeOf({ space, view: target }),
    ];
  }
  return null;
}

// ---- the hypergraph checks ------------------------------------------

/** simple (generalized): unique edges. Layer level; the view the
 * `edges` binding designates (the alias, if any) is authoritative.
 * `ordered` true: the ordered pair - a loop, then two arcs with
 * the same pair, are the violations; false or unbound: the edge is
 * a set of ends - intra-edge repetition, then two edges with the
 * same end-set. */
/** The signature deduplication shared by the simple check's two
 * branches: a repeated signature is the `multiple edge` error, a
 * fresh one is remembered under its edge key. */
function noteEdgeSignature({
  seen,
  errors,
  edgeKey,
  signature,
  renderEnds,
}: {
  seen: Array<{ key: string; signature: string }>;
  errors: string[];
  edgeKey: string;
  signature: string;
  renderEnds: (parameters: { duplicateKey: string; currentKey: string }) => string;
}): void {
  const duplicate = seen.find((entry) => entry.signature === signature);
  if (duplicate !== undefined) {
    errors.push(renderEnds({ duplicateKey: duplicate.key, currentKey: edgeKey }));
  } else {
    seen.push({ key: edgeKey, signature });
  }
}

/** The directed branch of the simple check: the ordered ends, a
 * loop is its own error, the signature is the ordered pair. */
function checkDirectedEdge({
  space,
  edgeView,
  edgeKey,
  seen,
  errors,
}: {
  space: Space;
  edgeView: AddressView;
  edgeKey: string;
  seen: Array<{ key: string; signature: string }>;
  errors: string[];
}): void {
  const pair = orderedEnds({ space, view: edgeView });
  if (pair === null) return;
  const [source, target] = pair;
  if (addressesEqual({ first: source, second: target })) {
    errors.push("simple: loop (" + edgeKey + " : " + addressRepresentation(source) + ")");
    return;
  }
  const signature =
    flatAddressKey({ layer: source[0], path: source[1] }) +
    SIGNATURE_SEPARATOR +
    flatAddressKey({ layer: target[0], path: target[1] });
  noteEdgeSignature({
    seen,
    errors,
    edgeKey,
    signature,
    renderEnds: ({ duplicateKey, currentKey }) =>
      "simple: multiple edge (" +
      duplicateKey +
      " == " +
      currentKey +
      " : (" +
      addressRepresentation(source) +
      ", " +
      addressRepresentation(target) +
      "))",
  });
}

/** The unordered branch of the simple check: the edge is a set of
 * ends. Intra-edge repetition reads the RAW arrows, before
 * deduplication; the signature is the sorted end set. */
function checkUnorderedEdge({
  space,
  view,
  edgeView,
  edgeKey,
  seen,
  errors,
}: {
  space: Space;
  view: AddressView;
  edgeView: AddressView;
  edgeKey: string;
  seen: Array<{ key: string; signature: string }>;
  errors: string[];
}): void {
  const arrowsKey = boundKey({ space, view, slot: "arrows" });
  const vertexRole = boundKey({ space, view, slot: "arrow-vertex" });
  if (arrowsKey === null || vertexRole === null) {
    space.recordDiagnostic({
      kind: "check-vacant",
      address: [view.layer, view.path],
      fact: fact({ code: "slots-unbound", parameters: { slots: "arrows / arrow-vertex" } }),
    });
    return;
  }
  const arrowPath: LayerPath = [...edgeView.path, asPathSegment(arrowsKey)];
  const rawEnds: Address[] = [];
  for (const arrowKey of space.keys({ layer: view.layer, path: arrowPath })) {
    const vertex = space.read({
      layer: view.layer,
      path: [...arrowPath, asPathSegment(arrowKey)],
      key: vertexRole,
    });
    if (!(vertex instanceof AddressView)) continue;
    const concrete = concreteNodeOf({ space, view: vertex });
    if (rawEnds.some((existing) => addressesEqual({ first: existing, second: concrete }))) {
      errors.push("simple: repeated vertex (" + edgeKey + " : " + addressRepresentation(concrete) + ")");
      return;
    }
    rawEnds.push(concrete);
  }
  const ends = edgeEnds({ space, view: edgeView, arrows: arrowsKey, vertexRole });
  if (ends.empty) return; // empty: that is the nonempty check's cause
  const signature = ends.ends
    .map((address) => flatAddressKey({ layer: address[0], path: address[1] }))
    .sort()
    .join(SIGNATURE_SEPARATOR);
  noteEdgeSignature({
    seen,
    errors,
    edgeKey,
    signature,
    renderEnds: ({ duplicateKey, currentKey }) =>
      "simple: multiple edge (" +
      duplicateKey +
      " == " +
      currentKey +
      " : {" +
      ends.ends.map((address) => addressRepresentation(address)).join(", ") +
      "})",
  });
}

function checkSimple({ space, view }: { space: Space; view: AddressView }): string[] {
  const edgesKey = boundKey({ space, view, slot: "edges" });
  if (edgesKey === null) {
    space.recordDiagnostic({
      kind: "check-vacant",
      address: [view.layer, view.path],
      fact: fact({ code: "slots-unbound", parameters: { slots: "edges" } }),
    });
    return [];
  }
  const edges = space.read({ layer: view.layer, path: view.path, key: edgesKey });
  if (!(edges instanceof AddressView)) return [];
  const directed = boundSlotValue({ space, view, slot: "ordered" }) === true;
  const errors: string[] = [];
  const seen: Array<{ key: string; signature: string }> = [];
  for (const edgeKey of space.keys({ layer: edges.layer, path: edges.path })) {
    const edgeView = new AddressView({ layer: edges.layer, path: [...edges.path, asPathSegment(edgeKey)] });
    if (directed) {
      checkDirectedEdge({ space, edgeView, edgeKey, seen, errors });
    } else {
      checkUnorderedEdge({ space, view, edgeView, edgeKey, seen, errors });
    }
  }
  return errors;
}

/** nonempty: the edges are non-empty parts - every edge carries at
 * least one visible arrow. */
function checkNonempty({ space, view }: { space: Space; view: AddressView }): string[] {
  const edgesKey = boundKey({ space, view, slot: "edges" });
  const arrowsKey = boundKey({ space, view, slot: "arrows" });
  const vertexRole = boundKey({ space, view, slot: "arrow-vertex" });
  if (edgesKey === null || arrowsKey === null || vertexRole === null) {
    space.recordDiagnostic({
      kind: "check-vacant",
      address: [view.layer, view.path],
      fact: fact({ code: "slots-unbound", parameters: { slots: "edges / arrows / arrow-vertex" } }),
    });
    return [];
  }
  const edges = space.read({ layer: view.layer, path: view.path, key: edgesKey });
  if (!(edges instanceof AddressView)) return [];
  const errors: string[] = [];
  for (const edgeKey of space.keys({ layer: edges.layer, path: edges.path })) {
    const edgeView = new AddressView({ layer: edges.layer, path: [...edges.path, asPathSegment(edgeKey)] });
    const ends = edgeEnds({ space, view: edgeView, arrows: arrowsKey, vertexRole });
    if (ends.empty) errors.push("nonempty: empty edge (" + edgeKey + ")");
  }
  return errors;
}

/** The end-set of every non-empty edge, keyed by its edge key - the
 * sperner check's raw material. */
function edgeEndSetsOf({
  space,
  edges,
  arrowsKey,
  vertexRole,
}: {
  space: Space;
  edges: AddressView;
  arrowsKey: string;
  vertexRole: string;
}): Array<{ key: string; endKeys: Set<string> }> {
  const sets: Array<{ key: string; endKeys: Set<string> }> = [];
  for (const edgeKey of space.keys({ layer: edges.layer, path: edges.path })) {
    const edgeView = new AddressView({ layer: edges.layer, path: [...edges.path, asPathSegment(edgeKey)] });
    const ends = edgeEnds({ space, view: edgeView, arrows: arrowsKey, vertexRole });
    if (ends.empty) continue;
    sets.push({
      key: edgeKey,
      endKeys: new Set(ends.ends.map((address) => flatAddressKey({ layer: address[0], path: address[1] }))),
    });
  }
  return sets;
}

/** The containment errors of the sperner check: a strictly larger
 * end-set that includes a smaller one. */
function containmentErrorsOf(sets: Array<{ key: string; endKeys: Set<string> }>): string[] {
  const errors: string[] = [];
  for (const first of sets) {
    for (const second of sets) {
      if (first === second || first.endKeys.size <= second.endKeys.size) continue;
      const isSuperset = [...second.endKeys].every((endKey) => first.endKeys.has(endKey));
      if (isSuperset) errors.push("sperner: " + first.key + " contains " + second.key);
    }
  }
  return errors;
}

/** sperner: the antichain (clutter) - no edge contains another. */
function checkSperner({ space, view }: { space: Space; view: AddressView }): string[] {
  const edgesKey = boundKey({ space, view, slot: "edges" });
  if (edgesKey === null) {
    space.recordDiagnostic({
      kind: "check-vacant",
      address: [view.layer, view.path],
      fact: fact({ code: "slots-unbound", parameters: { slots: "edges" } }),
    });
    return [];
  }
  const edges = space.read({ layer: view.layer, path: view.path, key: edgesKey });
  if (!(edges instanceof AddressView)) return [];
  const arrowsKey = boundKey({ space, view, slot: "arrows" });
  const vertexRole = boundKey({ space, view, slot: "arrow-vertex" });
  if (arrowsKey === null || vertexRole === null) {
    space.recordDiagnostic({
      kind: "check-vacant",
      address: [view.layer, view.path],
      fact: fact({ code: "slots-unbound", parameters: { slots: "arrows / arrow-vertex" } }),
    });
    return [];
  }
  return containmentErrorsOf(edgeEndSetsOf({ space, edges, arrowsKey, vertexRole }));
}

/** k-partite: the vertices partition into named classes - the
 * concrete sources of the `vertices` alias - and every edge touches
 * at most one vertex per class. Without a declared partition the
 * check stays silent; a vertex outside the partition is the
 * containers' business. */
/** The partition classes of the k-partite check: the concrete
 * sources of the vertices alias - the members of the alias's
 * closure whose path leaves the alias's own root segment out. */
function partitionClassesOf({
  space,
  vertices,
}: {
  space: Space;
  vertices: AddressView;
}): Array<{ address: Address; key: string; name: string }> {
  const classes: Array<{ address: Address; key: string; name: string }> = [];
  for (const source of space.closure({ layer: vertices.layer, path: vertices.path })) {
    const [sourceLayer, sourcePath] = source;
    if (sourcePath.length === 0) continue; // abstract root
    if (sourceLayer === vertices.layer && pathsEqual({ first: sourcePath, second: vertices.path })) continue; // the collection itself, not a partition class
    const key = flatAddressKey({ layer: sourceLayer, path: sourcePath });
    if (!classes.some((candidate) => candidate.key === key)) {
      classes.push({
        address: source,
        key,
        name: sourcePath[sourcePath.length - 1] ?? sourceLayer,
      });
    }
  }
  return classes;
}

/** The classes one edge touches, with their arrow counts - the
 * vertices read through the arrows, matched against the classes by
 * path prefix. */
function touchedClassesOf({
  space,
  view,
  edgeView,
  arrowsKey,
  vertexRole,
  classes,
}: {
  space: Space;
  view: AddressView;
  edgeView: AddressView;
  arrowsKey: string;
  vertexRole: string;
  classes: Array<{ address: Address; key: string; name: string }>;
}): Map<string, { count: number; name: string }> {
  const arrowPath: LayerPath = [...edgeView.path, asPathSegment(arrowsKey)];
  const touched = new Map<string, { count: number; name: string }>();
  for (const arrowKey of space.keys({ layer: view.layer, path: arrowPath })) {
    const vertex = space.read({
      layer: view.layer,
      path: [...arrowPath, asPathSegment(arrowKey)],
      key: vertexRole,
    });
    if (!(vertex instanceof AddressView)) continue;
    const concrete = concreteNodeOf({ space, view: vertex });
    const matchingClass = classes.find(
      (candidate) =>
        concrete[0] === candidate.address[0] &&
        candidate.address[1].length <= concrete[1].length &&
        candidate.address[1].every((segment, index) => concrete[1][index] === segment),
    );
    if (matchingClass === undefined) continue; // outside the partition
    const previous = touched.get(matchingClass.key);
    touched.set(matchingClass.key, {
      count: (previous?.count ?? 0) + 1,
      name: matchingClass.name,
    });
  }
  return touched;
}

function checkKPartite({ space, view }: { space: Space; view: AddressView }): string[] {
  const verticesKey = boundKey({ space, view, slot: "vertices" });
  const edgesKey = boundKey({ space, view, slot: "edges" });
  const arrowsKey = boundKey({ space, view, slot: "arrows" });
  const vertexRole = boundKey({ space, view, slot: "arrow-vertex" });
  if (verticesKey === null || edgesKey === null || arrowsKey === null || vertexRole === null) {
    space.recordDiagnostic({
      kind: "check-vacant",
      address: [view.layer, view.path],
      fact: fact({ code: "slots-unbound", parameters: { slots: "vertices / edges / arrows / arrow-vertex" } }),
    });
    return [];
  }
  const vertices = space.read({ layer: view.layer, path: view.path, key: verticesKey });
  const edges = space.read({ layer: view.layer, path: view.path, key: edgesKey });
  if (!(vertices instanceof AddressView) || !(edges instanceof AddressView)) return [];
  const classes = partitionClassesOf({ space, vertices });
  if (classes.length === 0) return [];
  const errors: string[] = [];
  for (const edgeKey of space.keys({ layer: edges.layer, path: edges.path })) {
    const edgeView = new AddressView({ layer: edges.layer, path: [...edges.path, asPathSegment(edgeKey)] });
    const touched = touchedClassesOf({ space, view, edgeView, arrowsKey, vertexRole, classes });
    for (const { count, name } of touched.values()) {
      if (count > 1) {
        errors.push(
          "k-partite: edge '" + edgeKey + "' touches " + count + " vertices of the class '" + name + "'",
        );
      }
    }
  }
  return errors;
}

// ---- the arc checks -------------------------------------------------

/** oriented: no pair of opposite arcs - the strict sense of the
 * oriented graph (without 2-cycles), per arc address. */
function checkOriented({ space, view }: { space: Space; view: AddressView }): string[] {
  if (view.path.length < 2) return [];
  const pair = orderedEnds({ space, view });
  if (pair === null) return [];
  const [source, target] = pair;
  const container = new AddressView({ layer: view.layer, path: view.path.slice(0, -1) });
  for (const siblingKey of space.keys({ layer: container.layer, path: container.path })) {
    const sibling = orderedEnds({
      space,
      view: new AddressView({ layer: view.layer, path: [...container.path, asPathSegment(siblingKey)] }),
    });
    if (
      sibling !== null &&
      addressesEqual({ first: sibling[0], second: target }) &&
      addressesEqual({ first: sibling[1], second: source })
    ) {
      return [
        "oriented: 2-cycle (" + addressRepresentation(source) + " -> " + addressRepresentation(target) + " and back)",
      ];
    }
  }
  return [];
}

/** dag: acyclicity - a forward walk from the target; the source
 * reached is a cycle. Per arc address. */
function checkAcyclic({ space, view }: { space: Space; view: AddressView }): string[] {
  if (view.path.length < 2) return [];
  const pair = orderedEnds({ space, view });
  if (pair === null) return [];
  const [source, target] = pair;
  const container = new AddressView({ layer: view.layer, path: view.path.slice(0, -1) });
  const seen = new Set<string>();
  const stack: Address[] = [target];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    if (addressesEqual({ first: current, second: source })) {
      return ["dag: cycle (" + addressRepresentation(source) + " -> ... -> " + addressRepresentation(target) + ")"];
    }
    const currentKey = flatAddressKey({ layer: current[0], path: current[1] });
    if (seen.has(currentKey)) continue;
    seen.add(currentKey);
    for (const siblingKey of space.keys({ layer: container.layer, path: container.path })) {
      const siblingView = new AddressView({ layer: container.layer, path: [...container.path, asPathSegment(siblingKey)] });
      const siblingPair = orderedEnds({ space, view: siblingView });
      if (siblingPair !== null && addressesEqual({ first: siblingPair[0], second: current })) {
        stack.push(siblingPair[1]);
      }
    }
  }
  return [];
}

/** connected: connectivity over the composition - every vertex
 * reachable from the first, the ends walked through the ordered
 * pair when bound, the arrows otherwise. The corpus data poses
 * this check under its own label word; the binding below keeps
 * that label. */
/** The two ends of one edge: the ordered pair when bound, the
 * first and last of the arrow ends otherwise. */
function edgePairOf({
  space,
  view,
  edgeView,
}: {
  space: Space;
  view: AddressView;
  edgeView: AddressView;
}): [Address, Address] | null {
  const pair = orderedEnds({ space, view: edgeView });
  if (pair !== null) return pair;
  const arrowsKey = boundKey({ space, view, slot: "arrows" });
  const vertexRole = boundKey({ space, view, slot: "arrow-vertex" });
  if (arrowsKey === null || vertexRole === null) return null;
  const ends = edgeEnds({ space, view: edgeView, arrows: arrowsKey, vertexRole });
  const first = ends.ends[0];
  const last = ends.ends[ends.ends.length - 1];
  if (first === undefined || last === undefined) return null;
  return [first, last];
}

/** The vertex adjacency of the connected check: every vertex key
 * mapped to its concrete node's key, and the undirected adjacency
 * the edges induce. */
function vertexAdjacencyOf({
  space,
  view,
  vertices,
  edges,
  vertexKeys,
}: {
  space: Space;
  view: AddressView;
  vertices: AddressView;
  edges: AddressView;
  vertexKeys: string[];
}): Map<string, Set<string>> {
  const keyOfNode = new Map<string, string>();
  const adjacency = new Map<string, Set<string>>();
  for (const vertexKey of vertexKeys) {
    const concrete = concreteNodeOf({
      space,
      view: new AddressView({ layer: vertices.layer, path: [...vertices.path, asPathSegment(vertexKey)] }),
    });
    keyOfNode.set(flatAddressKey({ layer: concrete[0], path: concrete[1] }), vertexKey);
    adjacency.set(vertexKey, new Set());
  }
  for (const edgeKey of space.keys({ layer: edges.layer, path: edges.path })) {
    const pair = edgePairOf({
      space,
      view,
      edgeView: new AddressView({ layer: edges.layer, path: [...edges.path, asPathSegment(edgeKey)] }),
    });
    if (pair === null) continue;
    const firstKey = keyOfNode.get(flatAddressKey({ layer: pair[0][0], path: pair[0][1] }));
    const secondKey = keyOfNode.get(flatAddressKey({ layer: pair[1][0], path: pair[1][1] }));
    if (firstKey !== undefined && secondKey !== undefined && firstKey !== secondKey) {
      adjacency.get(firstKey)?.add(secondKey);
      adjacency.get(secondKey)?.add(firstKey);
    }
  }
  return adjacency;
}

/** The vertex keys unreachable from the first vertex, by a
 * depth-first walk of the adjacency. */
function unreachableKeysOf({
  vertexKeys,
  adjacency,
}: {
  vertexKeys: string[];
  adjacency: Map<string, Set<string>>;
}): string[] {
  const seen = new Set<string>();
  const firstVertex = vertexKeys[0];
  const stack: string[] = firstVertex === undefined ? [] : [firstVertex];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const neighbor of adjacency.get(current) ?? []) stack.push(neighbor);
  }
  return vertexKeys.filter((key) => !seen.has(key));
}

function checkConnected({ space, view }: { space: Space; view: AddressView }): string[] {
  const verticesKey = boundKey({ space, view, slot: "vertices" });
  const edgesKey = boundKey({ space, view, slot: "edges" });
  if (verticesKey === null || edgesKey === null) {
    space.recordDiagnostic({
      kind: "check-vacant",
      address: [view.layer, view.path],
      fact: fact({ code: "slots-unbound", parameters: { slots: "vertices / edges" } }),
    });
    return [];
  }
  const vertices = space.read({ layer: view.layer, path: view.path, key: verticesKey });
  const edges = space.read({ layer: view.layer, path: view.path, key: edgesKey });
  if (!(vertices instanceof AddressView) || !(edges instanceof AddressView)) return [];
  const vertexKeys = space.keys({ layer: vertices.layer, path: vertices.path });
  if (vertexKeys.length === 0) return [];
  const adjacency = vertexAdjacencyOf({ space, view, vertices, edges, vertexKeys });
  const unreachable = unreachableKeysOf({ vertexKeys, adjacency });
  const firstVertex = vertexKeys[0];
  if (unreachable.length > 0 && firstVertex !== undefined) {
    return [
      "tree: not connected - " +
        unreachable.join(", ") +
        " unreachable from " +
        firstVertex,
    ];
  }
  return [];
}

// ---- the registry as data -------------------------------------------

/** The contract of one check label: where it judges, the slots it
 * cannot judge without, those it reads when bound, and the
 * conditional group whose slots follow a binding. */
export interface CheckContract {
  /** where the check judges: a layer root (the layer checks read
   * their operands there), or an instance (the arc checks: the
   * type that poses them is in the instance's closure, the root
   * never) */
  level: "root" | "instance";
  /** the slots the check CANNOT judge without, and the level each
   * one is read at */
  required: Record<string, "root" | "instance">;
  /** the slots the check reads when present - never demanded */
  optional?: Record<string, "root" | "instance">;
  /** the conditional group: the slots the check needs DEPEND on the
   * value of a binding. The instance-level slots of the group are
   * read at the addresses of the operand view. */
  conditional?: {
    slot: string;
    operand?: string;
    "true": Record<string, "root" | "instance">;
    "false": Record<string, "root" | "instance">;
  };
}

/** The nominal anchor of the registry: the kernel layer that
 * carries the checks' contracts, written in the language itself
 * (`formalisms/kernel/check-registry.ld`). The name is kernel
 * behavior - like the special keys, like the label strings. */
export const REGISTRY_LAYER_NAME: LayerName = asLayerName("check-registry");

/** One slot-levels record of a contract - required, optional, or a
 * conditional branch. The note keys stay out (they are data too);
 * a level that reads as neither root nor instance stays out of the
 * contract - the meta-audit inventories it, the kernel stays
 * total, never an exception. */
function slotLevelsOf(node: unknown): Record<string, "root" | "instance"> {
  const levels: Record<string, "root" | "instance"> = {};
  if (!isDictionary(node)) return levels;
  for (const slot of Object.keys(node)) {
    if (slot.startsWith("__note:")) continue;
    const level = node[slot];
    if (level === "root" || level === "instance") levels[slot] = level;
  }
  return levels;
}

/** The conditional group of a contract, read from the data: the
 * condition's slot, the operand view its instance slots are read
 * at, and the two branches. A conditional without a readable
 * condition slot is not a group. */
function conditionalOf(node: unknown): NonNullable<CheckContract["conditional"]> | null {
  if (!isDictionary(node)) return null;
  const slot = node["slot"];
  if (typeof slot !== "string") return null;
  const conditional: NonNullable<CheckContract["conditional"]> = {
    slot,
    "true": slotLevelsOf(node["true"]),
    "false": slotLevelsOf(node["false"]),
  };
  const operand = node["operand"];
  if (typeof operand === "string") conditional.operand = operand;
  return conditional;
}

/** The contracts of every declared label, READ FROM THE DATA: the
 * single source is the `check-registry` layer of the space -
 * `check-registry/specification/<tag>` holds each label's level,
 * required, optional and conditional slots, declared in the
 * language. The reader trusts the kernel's own anchor (a raw
 * read: the registry is kernel-owned, a refinement extending it
 * stays below the anchor, out of the resolution). A space without
 * the registry layer reads an empty registry: every posed label is
 * unknown - existence comes from the data, nowhere else. */
export function registryContractsOf({ space }: { space: Space }): Record<string, CheckContract> {
  const contracts: Record<string, CheckContract> = {};
  const layerTree = space.raw({ layer: REGISTRY_LAYER_NAME, path: [] });
  if (!isDictionary(layerTree)) return contracts;
  const specification = layerTree["specification"];
  if (!isDictionary(specification)) return contracts;
  for (const tag of Object.keys(specification)) {
    if (tag.startsWith("__note:")) continue;
    const record = specification[tag];
    if (!isDictionary(record)) continue;
    const level = record["level"];
    if (level !== "root" && level !== "instance") continue;
    const contract: CheckContract = { level, required: slotLevelsOf(record["required"]) };
    const optional = slotLevelsOf(record["optional"]);
    if (Object.keys(optional).length > 0) contract.optional = optional;
    const conditional = conditionalOf(record["conditional"]);
    if (conditional !== null) contract.conditional = conditional;
    contracts[tag] = contract;
  }
  return contracts;
}

/** The reading level of every slot a check may read - required,
 * optional or conditional: one source for the registry's
 * semantics. The dead-binding rule reads this table: a
 * type-level binding posed at a root is a dead binding. */
export function slotReadingLevelsOf(contract: CheckContract): Record<string, "root" | "instance"> {
  return {
    ...contract.required,
    ...(contract.optional ?? {}),
    ...(contract.conditional
      ? { ...contract.conditional["false"], ...contract.conditional["true"] }
      : {}),
  };
}

// ---- the algorithm table --------------------------------------------

/** The signature of one check algorithm: the errors it finds at
 * one address, as data messages. */
export type CheckFunction = (parameters: { space: Space; view: AddressView }) => string[];

/** The connectivity check's label as the corpus data poses it: the
 * frozen registry layer and the carrying layers spell `arbre`, so
 * the kernel binds its algorithm under the same word - the label
 * is data, not prose. */
const TREE_CHECK_LABEL = "arbre";

/** The registry's ALGORITHMS: the labels the kernel resolves to
 * code - the contracts live in the data (read above); this table
 * binds each declared label to its execution. The data declares
 * what a check means, this table says how it runs - and the
 * meta-audit (`registryAuditOf`) holds the two answer for each
 * other. */
export const checkRegistry: Record<string, CheckFunction> = {
  containers: checkContainers,
  cardinality: checkCardinality,
  simple: checkSimple,
  nonempty: checkNonempty,
  sperner: checkSperner,
  "k-partite": checkKPartite,
  oriented: checkOriented,
  dag: checkAcyclic,
  [TREE_CHECK_LABEL]: checkConnected,
};

// ---- the vacancies --------------------------------------------------

/** A check that cannot judge: carried (posed, or inherited through
 * the closure) at an address its contract makes it judge, but a
 * required slot is unbound - the constraint withdraws and the
 * validity says nothing. `posed` tells the local act (the label
 * carried at the very address) from the inherited one. */
export interface VacantCheck {
  address: Address;
  tag: string;
  slot: string;
  /** the level the unbound slot is read at */
  level: "root" | "instance";
  posed: boolean;
}

function pathsEqual({ first, second }: { first: readonly string[]; second: readonly string[] }): boolean {
  return (
    first.length === second.length && first.every((segment, index) => segment === second[index])
  );
}

/** Inventory the vacant checks of a space, WITHOUT executing the
 * checks - the detector is the contract's reader, not the check's
 * runner. The walk mirrors runChecks': every address, the labels
 * of its closure. The judgment follows the contract's placement
 * rule: a local pose always judges; an inherited layer check
 * judges at the layer roots that carry it; an inherited instance
 * check judges at the addresses that inherit it from the posing
 * type. The conditional group resolves its condition (the
 * binding, unbound reading as false - the mirror of the check's
 * own code) and its instance slots are judged at the addresses of
 * the operand view; a missing operand leaves the group dormant. */
export function vacantChecksOf({
  space,
  layerNames,
  contracts,
  walkedOf,
}: {
  space: Space;
  layerNames: readonly LayerName[];
  /** the registry contracts, when the caller already read them */
  contracts?: Record<string, CheckContract>;
  /** the observed walks, shared with the validation's passes */
  walkedOf?: (layer: LayerName) => Address[];
}): VacantCheck[] {
  const vacancies: VacantCheck[] = [];
  const ownContracts = contracts ?? registryContractsOf({ space });
  for (const layerName of layerNames) {
    const walked = walkedOf !== undefined ? walkedOf(layerName) : walkFlattened({ space, layer: layerName });
    for (const address of walked) {
      const [layer, path] = address;
      const { posed, tags } = carriedTagsAt({ space, ownContracts, layer, path });
      for (const tag of tags) {
        const contract = ownContracts[tag];
        if (contract === undefined) continue;
        if (posed) {
          recordContractVacancies({ vacancies, space, address, tag, contract, posed: true });
        } else if (contract.level === "root" && path.length === 0) {
          recordContractVacancies({ vacancies, space, address, tag, contract, posed: false });
        } else if (contract.level === "instance" && path.length > 0) {
          recordSlotVacancies({ vacancies, space, address, tag, slots: contract.required, posed: false });
        }
      }
    }
  }
  return vacancies;
}

/** The labels an address carries through its closure, restricted to
 * the registry's contracts, with whether the address itself poses
 * the `checks` key. */
function carriedTagsAt({
  space,
  ownContracts,
  layer,
  path,
}: {
  space: Space;
  ownContracts: Record<string, CheckContract>;
  layer: LayerName;
  path: LayerPath;
}): { posed: boolean; tags: Set<string> } {
  let posed = false;
  const tags = new Set<string>();
  for (const [sourceLayer, sourcePath] of space.closure({ layer, path })) {
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (!isDictionary(node)) continue;
    if (
      sourceLayer === layer &&
      pathsEqual({ first: sourcePath, second: path }) &&
      Array.isArray(node["checks"])
    ) {
      posed = true;
    }
    const carried = node["checks"];
    if (Array.isArray(carried)) {
      for (const tag of carried) {
        if (typeof tag === "string" && ownContracts[tag] !== undefined) tags.add(tag);
      }
    }
  }
  return { posed, tags };
}

/** The unbound slots of a slot set at one address: each slot whose
 * binding is vacant is a vacancy. */
function recordSlotVacancies({
  vacancies,
  space,
  address,
  tag,
  slots,
  posed,
}: {
  vacancies: VacantCheck[];
  space: Space;
  address: Address;
  tag: string;
  slots: Record<string, "root" | "instance">;
  posed: boolean;
}): void {
  for (const [slot, level] of Object.entries(slots)) {
    const view = new AddressView({ layer: address[0], path: address[1] });
    if (boundSlotValue({ space, view, slot }) !== null) continue;
    vacancies.push({ address, tag, slot, level, posed });
  }
}

/** The vacancies of one contract at one address: the required
 * slots, then the conditional group split by level - the root-level
 * slots at the address, the instance-level slots at every member
 * of the conditional operand. */
function recordContractVacancies({
  vacancies,
  space,
  address,
  tag,
  contract,
  posed,
}: {
  vacancies: VacantCheck[];
  space: Space;
  address: Address;
  tag: string;
  contract: CheckContract;
  posed: boolean;
}): void {
  recordSlotVacancies({ vacancies, space, address, tag, slots: contract.required, posed });
  if (contract.conditional === undefined) return;
  const view = new AddressView({ layer: address[0], path: address[1] });
  const group =
    contract.conditional[
      boundSlotValue({ space, view, slot: contract.conditional.slot }) === true ? "true" : "false"
    ];
  const rootSlots: Record<string, "root" | "instance"> = {};
  const instanceSlots: Record<string, "root" | "instance"> = {};
  for (const [slot, level] of Object.entries(group)) {
    if (level === "instance") instanceSlots[slot] = level;
    else rootSlots[slot] = level;
  }
  recordSlotVacancies({ vacancies, space, address, tag, slots: rootSlots, posed });
  if (Object.keys(instanceSlots).length === 0 || contract.conditional.operand === undefined) {
    return;
  }
  const operandView = space.read({
    layer: address[0],
    path: address[1],
    key: contract.conditional.operand,
  });
  if (!(operandView instanceof AddressView)) return;
  for (const memberKey of space.keys({ layer: operandView.layer, path: operandView.path })) {
    recordSlotVacancies({
      vacancies,
      space,
      address: [operandView.layer, [...operandView.path, asPathSegment(memberKey)]],
      tag,
      slots: instanceSlots,
      posed,
    });
  }
}

// ---- the algorithmic strate: runChecks ------------------------------

/** The string labels an address carries through its closure - one
 * entry per carrying source, the deduplication is the walk's job. */
function carriedTagsOf({ space, address }: { space: Space; address: Address }): string[] {
  const tags: string[] = [];
  for (const [sourceLayer, sourcePath] of space.closure({ layer: address[0], path: address[1] })) {
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (!isDictionary(node)) continue;
    const carried = node["checks"];
    if (!Array.isArray(carried)) continue;
    for (const tag of carried) {
      if (typeof tag === "string") tags.push(tag);
    }
  }
  return tags;
}

/** One carried label at one address: the (address, label)
 * deduplication, the registry resolution, and the algorithm's run
 * with its errors prefixed by the address. */
function judgeTagAt({
  space,
  contracts,
  address,
  view,
  tag,
  seen,
  errors,
}: {
  space: Space;
  contracts: Record<string, CheckContract>;
  address: Address;
  view: AddressView;
  tag: string;
  seen: Set<string>;
  errors: string[];
}): void {
  const deduplicationKey = flatAddressKey({ layer: address[0], path: address[1] }) + DEDUPLICATION_SEPARATOR + encodeKeySegment(tag);
  if (seen.has(deduplicationKey)) return;
  seen.add(deduplicationKey);
  const contract = contracts[tag];
  if (contract === undefined) {
    space.recordDiagnostic({
      kind: "label-unknown",
      address: [address[0], [...address[1]]],
      fact: fact({ code: "label-unknown", parameters: { tag } }),
    });
    return;
  }
  const checkFunction = checkRegistry[tag];
  if (checkFunction === undefined) {
    space.recordDiagnostic({
      kind: "algorithm-missing",
      address: [address[0], [...address[1]]],
      fact: fact({ code: "algorithm-missing", parameters: { tag } }),
    });
    return;
  }
  for (const error of checkFunction({ space, view })) {
    errors.push(addressRepresentation(address) + " - " + error);
  }
}

/** The checks' walk at one layer: the flattened view, the labels
 * of every closure source, deduplicated by (address, label) - the
 * label string is the identity of the judgment. Each carried label
 * resolves through the registry: a contract without an algorithm
 * is refused (`algorithm-missing`), a label without a contract is
 * unknown (`label-unknown`, silently ignored - never an
 * exception, obligation O15). The errors are data messages, the
 * address prefixed: `layer::path - message`. */
export function runChecks({ space, layer }: { space: Space; layer: LayerName }): string[] {
  const errors: string[] = [];
  const contracts = registryContractsOf({ space });
  const seen = new Set<string>();
  for (const address of walkFlattened({ space, layer })) {
    const view = new AddressView({ layer: address[0], path: address[1] });
    for (const tag of carriedTagsOf({ space, address })) {
      judgeTagAt({ space, contracts, address, view, tag, seen, errors });
    }
  }
  return errors;
}

// ---- the declarative strate: the couples ----------------------------

/** One couple, READ from the data: a level (the reading judges at
 * layer roots), an optional condition slot (the ordered/unordered
 * branch of `simple`), and its judgments - closed sentences in
 * the reading language, each with its message template. */
export interface CheckCouple {
  level: "root" | "instance";
  condition: string | null;
  judgments: { when: string | null; formula: string; message: string }[];
}

/** The couple ONE record of the container reads: the level AS
 * WRITTEN (the validation judges it - the reading walk narrows
 * it), the optional condition, the well-formed judgments. A
 * record the compiler did not write - or wrote off-shape - reads
 * null; the shape is the compiler's own, the reading never
 * guesses. */
export interface CheckCoupleRead {
  level: string;
  condition: string | null;
  judgments: { when: string | null; formula: string; message: string }[];
}

/** Read one couple record off the `check-definitions` container. */
export function checkCoupleOfRecord(record: RawValue): CheckCoupleRead | null {
  if (!isDictionary(record)) return null;
  const judgments: CheckCoupleRead["judgments"] = [];
  const rawJudgments = record["judgments"];
  if (Array.isArray(rawJudgments)) {
    for (const entry of rawJudgments) {
      if (!isDictionary(entry)) continue;
      const when = entry["when"];
      const formula = entry["formula"];
      const message = entry["message"];
      if (typeof formula !== "string" || typeof message !== "string") continue;
      judgments.push({ when: typeof when === "string" ? when : null, formula, message });
    }
  }
  const level = record["level"];
  const condition = record["condition"];
  return {
    level: typeof level === "string" ? level : "",
    condition: typeof condition === "string" ? condition : null,
    judgments,
  };
}

/** The couples readable at an address - first-winner per name
 * across the closure. The duplicate rule is judged at validation:
 * an identical re-pose is tolerated, a divergent one is a
 * verdict, so the winner here is never ambiguous. */
export function checkDefinitionsOf({
  space,
  view,
}: {
  space: Space;
  view: AddressView;
}): Record<string, CheckCouple> {
  const definitions: Record<string, CheckCouple> = {};
  for (const [sourceLayer, sourcePath] of space.closure({ layer: view.layer, path: view.path })) {
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (!isDictionary(node) || !isDictionary(node["check-definitions"])) continue;
    for (const [name, rawCouple] of Object.entries(node["check-definitions"])) {
      if (name.startsWith("__note:") || definitions[name] !== undefined) continue;
      const read = checkCoupleOfRecord(rawCouple);
      if (read === null) continue;
      if (read.level !== "root" && read.level !== "instance") continue;
      definitions[name] = {
        level: read.level,
        condition: read.condition,
        judgments: read.judgments,
      };
    }
  }
  return definitions;
}

/** The canonical identity of a couple - syntactic, up to the
 * renaming of its quantified variables, over the ENTIRE couple
 * (level, condition, judgments in order). The duplicate rule reads,
 * it never searches for a proof. An ill-formed formula marks the
 * couple; the validation refuses it as its own verdict. */
export function canonicalCoupleOf(couple: CheckCouple): string {
  const judgments = couple.judgments
    .map((judgment) => {
      const parsed = tryParseFormula(judgment.formula);
      if (!("formula" in parsed)) {
        return (judgment.when ?? "-") + "|<unreadable>|" + judgment.message;
      }
      const canonical = canonicalFormula({ formula: parsed.formula });
      // The identity runs over the ENTIRE couple: the message's
      // templates rename with the formula's quantified variables, so
      // an alpha-renamed re-pose is the same couple - a template the
      // terms cannot read stays as written, its own verdict says it.
      const order = quantifiedVariablesOf({ formula: parsed.formula });
      const message = judgment.message.replace(/\{([^{}]*)\}/g, (whole: string): string => {
        const templates = templateTermsOf(whole);
        const template = templates?.[0];
        if (template === undefined) return whole;
        const index = order.indexOf(template.term.variable);
        const head = index < 0 ? template.term.variable : "v" + (index + 1);
        return "{" + [head, ...template.term.segments].join("/") + (template.address ? "*" : "") + "}";
      });
      return (judgment.when ?? "-") + "|" + canonical + "|" + message;
    })
    .join("||");
  return couple.level + "|" + (couple.condition ?? "-") + "|" + judgments;
}

/** One judgment of the declarative strate: the falsified
 * sentence, rendered on its free witness, with the measured
 * cost. The witness keys (in binding order) ride along - the
 * harness compares them with the algorithmic strate's findings. */
export interface FirstOrderJudgment {
  address: Address;
  tag: string;
  message: string;
  witnessKeys: string[];
  steps: number;
}

/** The labels posed at an address whose couple is readable at that
 * address - the closure walk of the declarative strate. A label
 * carried by several closure sources is listed once per source:
 * the (address, label) deduplication is the walk's `seen` set, not
 * this collection. */
function posedCoupleTags({
  space,
  definitions,
  address,
}: {
  space: Space;
  definitions: Record<string, CheckCouple>;
  address: Address;
}): string[] {
  const tags: string[] = [];
  for (const [sourceLayer, sourcePath] of space.closure({ layer: address[0], path: address[1] })) {
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (!isDictionary(node)) continue;
    const carried = node["checks"];
    if (!Array.isArray(carried)) continue;
    for (const tag of carried) {
      if (typeof tag !== "string") continue;
      if (definitions[tag] === undefined) continue;
      tags.push(tag);
    }
  }
  return tags;
}

/** The judgments of ONE sentence of a couple: the `when` gate
 * against the condition, the parse, the budgeted evaluation. A
 * falsified sentence ships ALL its witnesses - the template
 * renders each; an exhausted or ill-formed formula never judges
 * silently, it records its diagnostic. */
function judgmentsOfSentence({
  space,
  view,
  address,
  tag,
  judgment,
  conditionTrue,
}: {
  space: Space;
  view: AddressView;
  address: Address;
  tag: string;
  judgment: { when: string | null; formula: string; message: string };
  conditionTrue: boolean;
}): FirstOrderJudgment[] {
  if (judgment.when !== null && (judgment.when === "true") !== conditionTrue) return [];
  const parsed = tryParseFormula(judgment.formula);
  if (!("formula" in parsed)) {
    space.recordDiagnostic({
      kind: "unreadable-formula",
      address: [address[0], [...address[1]]],
      fact: fact({ code: "unreadable-formula", parameters: { tag, detail: parsed.error } }),
    });
    return [];
  }
  const evaluation = evaluateFormula({ space, view, formula: parsed.formula });
  if (evaluation.exhausted) {
    space.recordDiagnostic({
      kind: "exhausted-formula",
      address: [address[0], [...address[1]]],
      fact: fact({ code: "exhausted-formula", parameters: { tag, steps: evaluation.steps } }),
    });
    return [];
  }
  if (evaluation.ok) return [];
  return evaluation.failures.map((failure) => ({
    address: [address[0], [...address[1]]],
    tag,
    message: renderJudgmentMessage({
      space,
      view,
      message: judgment.message,
      assignment: failure,
    }),
    witnessKeys: Object.keys(failure).map((variable) => {
      const witness = failure[variable];
      if (witness === undefined) return "";
      return witness.path.length
        ? (witness.path[witness.path.length - 1] ?? witness.layer)
        : witness.layer;
    }),
    steps: evaluation.steps,
  }));
}

/** The declarative execution: the same walk as `runChecks`, the
 * same deduplication - wherever a posed label carries a readable
 * couple, the sentences judge instead of the algorithm table. The
 * algorithmic strate stays the base's execution; this walk
 * answers for it: the specification harness measures the two
 * strates against each other, address by address. */
export function runChecksFirstOrder({ space, layer }: { space: Space; layer: LayerName }): FirstOrderJudgment[] {
  const judgments: FirstOrderJudgment[] = [];
  const seen = new Set<string>();
  for (const address of walkFlattened({ space, layer })) {
    const view = new AddressView({ layer: address[0], path: address[1] });
    const definitions = checkDefinitionsOf({ space, view });
    if (Object.keys(definitions).length === 0) continue;
    for (const tag of posedCoupleTags({ space, definitions, address })) {
      const couple = definitions[tag];
      if (couple === undefined) continue;
      const deduplicationKey = flatAddressKey({ layer: address[0], path: address[1] }) + DEDUPLICATION_SEPARATOR + encodeKeySegment(tag);
      if (seen.has(deduplicationKey)) continue;
      seen.add(deduplicationKey);
      const conditionTrue =
        couple.condition !== null &&
        boundSlotValue({ space, view, slot: couple.condition }) === true;
      for (const judgment of couple.judgments) {
        judgments.push(...judgmentsOfSentence({ space, view, address, tag, judgment, conditionTrue }));
      }
    }
  }
  return judgments;
}

// ---- the meta-audit: the seam lint ----------------------------------

/** One divergence of the seam between the registry data and the
 * kernel's algorithm table. The three kinds, the lint's registry
 * pass:
 *
 *   - contract-without-algorithm: a label declared in the data but
 *     bound to no kernel algorithm - its contract judges (the
 *     vacancy verdicts work), but it never executes;
 *   - algorithm-without-contract: a kernel algorithm answering to
 *     no declared contract - it would execute with no one
 *     vouching for its slots;
 *   - contract-unreadable: a contract field the reader skips (a
 *     level that is neither root nor instance, an unrecorded
 *     label, a conditional without a readable condition slot, a
 *     slot level that is neither). */
export interface RegistryDivergence {
  kind: "contract-without-algorithm" | "algorithm-without-contract" | "contract-unreadable";
  tag: string;
  /** the unreadable field, when there is one */
  where?: string;
}

/** The divergences of the two inventories: a contract bound to no
 * algorithm, an algorithm answering to no contract. */
function inventoryDivergencesOf({
  contracts,
}: {
  contracts: Record<string, CheckContract>;
}): RegistryDivergence[] {
  const divergences: RegistryDivergence[] = [];
  for (const tag of Object.keys(contracts)) {
    if (checkRegistry[tag] === undefined) {
      divergences.push({ kind: "contract-without-algorithm", tag });
    }
  }
  for (const tag of Object.keys(checkRegistry)) {
    if (contracts[tag] === undefined) {
      divergences.push({ kind: "algorithm-without-contract", tag });
    }
  }
  return divergences;
}

/** The unreadable fields of ONE contract record: a level that is
 * neither root nor instance, a slot group that is not a dictionary,
 * a conditional without a readable slot. */
function contractRecordDivergencesOf({ tag, record }: { tag: string; record: Record<string, RawValue> }): RegistryDivergence[] {
  const divergences: RegistryDivergence[] = [];
  const level = record["level"];
  if (level !== "root" && level !== "instance") {
    divergences.push({ kind: "contract-unreadable", tag, where: "level" });
    return divergences;
  }
  for (const group of ["required", "optional"]) {
    const slots = record[group];
    if (slots !== undefined && !isDictionary(slots)) {
      divergences.push({ kind: "contract-unreadable", tag, where: group });
    }
  }
  const conditional = record["conditional"];
  if (conditional !== undefined) {
    if (!isDictionary(conditional) || typeof conditional["slot"] !== "string") {
      divergences.push({ kind: "contract-unreadable", tag, where: "conditional" });
    }
  }
  return divergences;
}

/** The meta-model's audit: the registry data and the kernel's
 * algorithm table answer for each other - and the fields the
 * reader cannot interpret are inventoried, never guessed. */
export function registryAuditOf({ space }: { space: Space }): RegistryDivergence[] {
  const divergences: RegistryDivergence[] = inventoryDivergencesOf({
    contracts: registryContractsOf({ space }),
  });
  const layerTree = space.raw({ layer: REGISTRY_LAYER_NAME, path: [] });
  if (!isDictionary(layerTree)) return divergences;
  const specification = layerTree["specification"];
  if (!isDictionary(specification)) return divergences;
  for (const tag of Object.keys(specification)) {
    if (tag.startsWith("__note:")) continue;
    const record = specification[tag];
    if (!isDictionary(record)) {
      divergences.push({ kind: "contract-unreadable", tag });
      continue;
    }
    divergences.push(...contractRecordDivergencesOf({ tag, record }));
  }
  return divergences;
}

/** The label inventory of one layer: the labels its root's closure
 * carries - the validation's (b) pass reads it. */
export function carriedLabelsOf({ space, layer }: { space: Space; layer: LayerName }): Set<string> {
  const labels = new Set<string>();
  for (const [sourceLayer, sourcePath] of space.closure({ layer, path: [] })) {
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (!isDictionary(node)) continue;
    const carried = node["checks"];
    if (Array.isArray(carried)) {
      for (const tag of carried) {
        if (typeof tag === "string") labels.add(tag);
      }
    }
  }
  return labels;
}
