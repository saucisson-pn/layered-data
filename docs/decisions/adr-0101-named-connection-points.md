# ADR-0101: Named connection points - study, typed end collections, view-level geometry

- Status: draft (date-opened: 2026-12-04; acceptance per ADR-0011)
- Date: 2026-12-04

## Context

Rebuild plan item 50 (milestone M8): a documented study of named
connection points, no implementation. The question: when a
formalism's edges attach to vertices, does the workshop need named,
vertex-side connection points (ports) as a kernel mechanism, or do
the corpus idioms already carry connection semantics? The study
grounds itself in the v2.3 corpus definitions of the project library
(the reference corpus this rebuild measures against until item 10
ports the corpus) and in the normative specification
(`docs/specification.md`, plan item 11). It re-carries the first
attempt's recovered study in substance (plan section 8.4); when the
views chain (items 47 to 53) lands, its citations are re-grounded in
this repository's corpus and views code where they diverge from the
v2.3 definitions.

What the v2.3 corpus measures - three idioms and one absence:

1. An edge names its ends on the edge side. The record type of an
   edge declares one field per end, each bound to a collection by a
   container reference. `bipartite-digraph` declares `arcAB_type`
   refining `edge_type`, a record whose `source` field is bound to
   the `left` collection and whose `target` field to `right`;
   `arcBA_type` is the same record with the bindings reversed. A
   hyperedge arrow does the same: `multihypergraph`'s `edge_type`
   declares an `arrows` collection of `arrow_type` records, each
   with a single `vertex` field bound to the `vertices` collection.
2. Connection classes are named by collection. `kahn-scheme` (Kahn
   process networks) declares four collections - `processes`,
   `channels`, `writes`, `reads` - with `write_type` and `read_type`
   records refining the digraph edge; a derived process network
   refines `vertices` from the union of `processes` and `channels`,
   and `edges` from the union of `writes` and `reads`. The role of a
   connection (a write or a read) is the collection it belongs to,
   typed by its record; nothing on the vertex distinguishes them.
3. Vertex-side points are unnamed. `vertex_type` refines `record`
   with a single `identifier` slot; no layer of the corpus declares
   a port, a pin or a named attachment point on a vertex.
4. Landing points are renderer geometry. The v2.3 display layers
   (the `ldv2-vues` run) draw a generic circle-and-line for any
   descendant of the digraph, the line living at the root as the
   edge does; where a stroke meets a shape is a decision of the
   viewpoint, not of the formalism.

## Options considered

1. A kernel-level port mechanism: typed port declarations on
   vertices, edges binding to ports, kernel resolution of port to
   vertex. Rejected: no corpus layer ever names a vertex-side point;
   every measured idiom binds ends by container reference on the
   edge side; the two-regime theorems of the specification (T1 to
   T3) hold precisely because layers only point into their own
   posterity and no act subtracts - a port indirection would add a
   resolution step the algebra never measured, and the rebuild's
   audit rule forbids mechanisms without a measured need.
2. Semantic connection classes in typed end collections: the corpus
   pattern, kept. A formalism that needs port-like semantics
   declares typed collections and edge record fields bound to them,
   as `kahn-scheme` does; per-formalism refinements specialize the
   records. Chosen for semantics.
3. Geometric attachment as view-level data: where a line lands on a
   shape (side, position, anchor) is data of the view layer,
   resolved as ordinary addresses through the existing anchor
   machinery (specification section 5): a view layer refines the
   formalism and carries its own attachment entries. Chosen for
   geometry.

## Decision

Two planes, one answer each, and no kernel change:

- Semantic connection semantics stay in typed end collections:
  per-formalism refinements are admissible (the Kahn idiom), the
  trunk is not touched, and no port mechanism enters the space
  kernel.
- Geometric attachment is view-level data: a view resolves its
  landing points as ordinary addresses through the existing anchor
  machinery; positions are decisions of the viewpoint, never of the
  formalism.

## Consequences

- The views chain (items 47 to 53) implements rendering against the
  current kernel: no item of M8 needs a kernel change for
  connection points, and none should ask for one.
- A formalism needing port-like semantics declares typed collections
  and refined edge records; the cost is one indirection (the edge
  binds to a collection, not to a vertex directly). Accepted: it is
  the measured idiom of the corpus.
- The negatives: this study measures the v2.3 definitions of the
  project library, not yet this repository's ported corpus (item
  10) or views code (M8); its citations must be re-grounded where
  they diverge (plan section 8.4). The study is an M8 input, not an
  implementation contract.
