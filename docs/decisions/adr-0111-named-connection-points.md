# ADR-0111: Named connection points - the study (no implementation)

- Status: draft study (date-opened: 2026-12-13; acceptance per
  ADR-0011; labeled `needs-human` - the study is item 50's
  deliverable, re-carried from the first attempt's draft and
  re-grounded in THIS repository's corpus)
- Date: 2026-12-13
- Reversal cost: none yet - this is a study. The cost it prevents:
  a trunk change to the incidence vocabulary would touch every
  formalism of the corpus (92 sources) and the checks that read the
  bindings, for a need the drawing chain has not yet measured.

## Context

Rebuild plan item 50 (milestone M8, original #286): a documented study
of named connection points, no implementation. A draft study exists
from the first attempt (plan section 8.4); the plan's instruction is
to re-carry it and re-ground its citations in this repository's
corpus and views code where they diverge from the v2.3 definitions.

The question: when an edge lands on a vertex, does the CONNECTION
carry a name - a port, a pin, an anchor - or is the landing a pure
geometric accident of the renderer? The corpus answers in its own
words, measured here rather than asserted.

## What this corpus measures (the re-grounding)

1. The ends are named on the EDGE side, never on the vertex side.
   The trunk's incidence is carried: each edge points its vertices
   through arrows of any number - `multihypergraph`'s own comment
   ("incidence is carried: each edge points its vertices through
   arrows (arrow_type), any number - free arity is the base's law"),
   with the data binding naming the slots (`bind arrows -> "arrows"`,
   `bind arrow-vertex -> "vertex"`). The named-ends idiom is stated
   by its own trunk layer: `named-ends-hypergraph` ("an edge's ends
   are named arrows, free cardinality, and an arrow may designate a
   field of the edge itself (self-designation)"). The pair is the
   bounded arity (`pair-graph`: exactly 2 arrows, without roles);
   orientation names the two roles (`multidigraph`'s `bind
   end-source` / `bind end-target`, the self-designating
   source/target fields).
2. Connection CLASSES are named by collection. Kahn's scheme poses
   `writes` and `reads` - two typed collections whose members share
   one edge geometry and differ in their ends' containers
   (`override container = @kahn-scheme/processes` on the write's
   source, `@kahn-scheme/channels` on its target, crossed on the
   read). A class of connection is a refinement of the edge type
   plus a container constraint - data, not a new mechanism.
3. The vertex side stays unnamed. No corpus layer names a point ON a
   vertex: an arrow designates the vertex itself
   (`arrow_type`'s `vertex` key, `container =
   @multihypergraph/vertices`), and nothing in the corpus poses a
   port list on a vertex type. The vertex is the landing's semantic
   address; the landing's geometry is nobody's business here.
4. The landing point is renderer geometry, and positions are
   decisions of the viewpoint. `positions-scheme`'s own words ("the
   datum stays raw: resolution lives in the reader (posOf)") place
   geometry in the reading layer: the drawing chain (items 48 and
   49) lands every edge at its end node's resolved center - a
   single point per vertex, measured, with no anchor names anywhere.
   The one number the lens declares - the petrinet arc's
   `ports = 2` - is a COUNT on the line glyph (the palette's own
   measurement of item 41), a declared cardinality, not a name and
   not a geometry.

Where the first attempt's draft cited the v2.3 definitions, this
re-grounding cites this repository's corpus files: the named-ends
idiom lives in `formalisms/kernel/named-ends-hypergraph.ld`, the
carried incidence in `multihypergraph.ld`, the orientation roles in
`multidigraph.ld`, the connection classes in `kahn-scheme.ld`, the
geometry-as-data rule in `positions-scheme.ld`, and the measured
single-point landing in `src/models/viewDrawing.ts`.

## Options considered

1. Trunk-level named ports: vertex types would pose a `ports`
   collection, arrows would designate a port instead of a vertex.
   Rejected: it moves semantics the corpus does not need - every
   formalism's vertices would carry a vocabulary only drawings read,
   the checks' container bindings would widen, and the free-arity
   law would grow a second axis nobody has measured a need for. The
   corpus's own design keeps the vertex the semantic address.
2. Edge-side naming only, status quo generalized: every connection
   refinement names its ends as it pleases (the named-ends idiom),
   the renderer lands every end at the vertex center. Chosen for
   the SEMANTIC layer - it is what the corpus already does, and it
   needs no change at all.
3. View-level geometric attachment: a viewpoint (or a lens, or a
   model) may pose landing data - per-vertex-type offsets or anchor
   names - read by the drawing chain exactly as positions and sizes
   are: raw data, resolved by the reader, cascading (the viewpoint
   decides, else the model carries, else the renderer's default:
   the center). Chosen for the GEOMETRIC layer, WHEN a need is
   measured. The recommendation of the first attempt stands after
   re-grounding: semantic connection semantics stay in typed end
   collections (per-formalism refinements admissible, no trunk
   change); geometric attachment is view-level data, resolved as
   ordinary addresses through the existing anchor machinery; no
   kernel change.

## Decision

This ADR decides the QUESTION, not an implementation: the study is
the deliverable of item 50. The record:

1. No kernel change. The incidence vocabulary - carried arrows,
   named ends, self-designation, container-constrained roles - is
   complete for every connection the corpus writes; named ports on
   vertices would be semantics without a measured need.
2. If a drawing ever needs per-end landing geometry (the IEEE
   gate pins are the likeliest candidate: a wire landing on an AND
   gate's left edge versus its output pin), it lands as VIEW-LEVEL
   data - a block posed by the viewpoint beside its positions and
   its sizes, resolved by the drawing reader through the ordinary
   address machinery, cascading to the renderer's center default.
   The proof corpus of item 53 would carry the first sample.
3. The semantic layer stays the named-ends idiom and the
   collection-named classes; a formalism wanting richer connection
   semantics refines its own end types, exactly as `kahn-scheme`
   does.

## Consequences

- The drawing chain keeps its measured law: one landing point per
  vertex, stated in the drawing's own data; nothing here changes it.
- A future implementation has its shape already written: view-level
  data, reader-resolved, center-defaulted - the same pattern as
  positions (item 49) and sizes (item 49), one more block in the
  viewpoint.
- The checks that read the incidence bindings stay total: no new
  slot, no new binding, no new ignored event.

## Code anchors (the study's grounding, not an implementation)

- `formalisms/kernel/named-ends-hypergraph.ld` - the named-ends idiom.
- `formalisms/kernel/multihypergraph.ld` - the carried incidence and its bindings.
- `formalisms/kernel/multidigraph.ld` - the orientation roles.
- `formalisms/kernel/kahn-scheme.ld` - the collection-named connection classes.
- `formalisms/kernel/positions-scheme.ld` - geometry as data, the reader resolves.
- `src/models/viewDrawing.ts` - the measured single-point landing.
