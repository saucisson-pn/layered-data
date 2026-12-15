# Layered Data in ten minutes

Layered Data is a web workshop where definitions are data: a formalism
is a ⟪layer⟫, a model is a ⟪layer⟫, and layers stack by
⟪refinement⟫. One rule reads the whole stack: ⟪first-wins⟫ - a layer
sees its parents, and the first value found on the walk is the value.

## A layer is a named block of definitions

The language writes one ⟪layer⟫ per block. This is the whole `graph`
formalism of the corpus - nodes, arcs, and nothing else:

```
layer graph
  specification
    graph
      abstract node
      abstract arc
```

- `layer graph` names the ⟪layer⟫.
- `specification` declares what a graph provides: here two
  ⟪abstract⟫ members, `node` and `arc`.
- ⟪abstract⟫ means: no value yet - a child ⟪layer⟫ will provide it.

## Refinement: a child layer completes its parents

A ⟪layer⟫ refines another with `refines` - and the child sees
everything its parents see, the ⟪reference⟫ `@graph` keeping its
target open until the read (⟪late-binding⟫). The corpus's `dag` layer
is a `graph` whose arcs have a direction:

```
layer dag refines @graph
  specification
    dag
      extend arc
        override direction = "forward"
```

- `extend arc` continues the parent's member.
- `override direction` gives the ⟪abstract⟫ arc its value.

Stack ten refinements and every ⟪layer⟫ stays small: `dag` says one
thing, its parents say the rest.

## The first definition wins

When two parents define the same ⟪address⟫, the read walks the
⟪refinement⟫ order and the FIRST value found wins - deterministically,
by data, never by an engine's heuristic. The order is the layer's own
`refines` list: the author writes the order, the workshop obeys it.

## The corpus is the proof

Every formalism of the workshop - Petri nets, automata, hypergraphs,
logic circuits - is written in this one language, stacked by
⟪refinement⟫. The hierarchy page draws the whole graph; the formalism
page reads any layer's source. Nothing is hardcoded: what the pages
count is what the corpus contains.

## Where to go next

- The hierarchy: the complete refinement graph of the corpus.
- A formalism: `graph`, `dag`, or any ⟪layer⟫ of the listing.
- The install page: run the workshop locally.
