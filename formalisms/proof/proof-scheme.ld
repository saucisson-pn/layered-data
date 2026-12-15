// ---- proof scheme (item 53, original #289): the small family the
//      view proof corpus dresses - bulbs wired to bulbs, one plate.
//      The scheme follows the corpus's own idioms: typed collections,
//      the ends' containers posed on the edge type, the abstract
//      record slots. It exists to be READ by the proof lens and the
//      proof courses - no orphan artifact: every layer of this proof
//      corpus is consumed by the proof harness.
layer proof-scheme refines @record
  extend specification
    bulb_type refines @multihypergraph/specification/vertex_type
      extend specification
        extend record
          abstract wattage
          abstract brightness
    bright_type refines @proof-scheme/specification/bulb_type
    plate_type refines @multihypergraph/specification/vertex_type
      extend specification
        extend record
          abstract etch
    wire_type refines @multihypergraph/specification/edge_type
      extend specification
        extend record
          extend arrows
            extend source
              vertex = @proof-scheme/bulbs
            extend target
              vertex = @proof-scheme/bulbs
  bulbs refines @collection
    extend specification
      extend collection
        override type = @proof-scheme/specification/bulb_type
  plates refines @collection
    extend specification
      extend collection
        override type = @proof-scheme/specification/plate_type
  wires refines @collection
    extend specification
      extend collection
        override type = @proof-scheme/specification/wire_type
