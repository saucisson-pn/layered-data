// ---- the check registry — the meta-model home (rebuild item 15;
//      original ADR-0102). The language POSES its constraints
//      (`check simple`); their contracts lived in TypeScript,
//      displaced outside the data they describe. Here every tag
//      declares its CONTRACT: where it judges (`level`: the root of
//      a layer, or the instance — the type that poses it is in the
//      instance's closure, never in the root's); the slots without
//      which it cannot judge (`required`, with the level each one
//      is read at); those it reads when bound (`optional`, never
//      demanded); the conditional group whose slots follow a
//      binding (`conditional`: the condition `slot`, the operand
//      view `operand`, and the two branches `true` / `false`). The
//      kernel reads these very addresses —
//      @check-registry/specification/<tag>: the data is the only
//      source, the kernel binds the algorithms and answers for the
//      seam in the meta-audit.
//
//      The layer STANDS ALONE: no refinement. The meta-model does
//      not descend from the model it describes — and refining
//      @record would put record's own `record` key in the
//      registry's closure: the reader would see a phantom tag. The
//      keys are declared in the new mode, exactly like record's
//      own: the extend act demands an upstream provider, and the
//      registry has none.
layer check-registry
  specification
    // the two generic checks of the original kernel: no slot —
    // they read the specification views as they stand. Carried by
    // nothing in the corpus (measured), they stay in the registry:
    // the registry documents the kernel, not its usage.
    containers
      level = "root"
    cardinality
      level = "root"
    // the pure hypergraph checks: the conditional group follows the
    // `ordered` binding — true demands the ordered pair (read at
    // the instance, at the addresses of the operand view); false or
    // unbound demands the arrows (read at the root).
    simple
      level = "root"
      required
        edges = "root"
      optional
        ordered = "root"
      conditional
        slot = "ordered"
        operand = "edges"
        true
          end-source = "instance"
          end-target = "instance"
        false
          arrows = "root"
          arrow-vertex = "root"
    nonempty
      level = "root"
      required
        edges = "root"
        arrows = "root"
        arrow-vertex = "root"
    // the antichain: no edge contains another. The check of the
    // clutter, generalized from the set of ends.
    sperner
      level = "root"
      required
        edges = "root"
        arrows = "root"
        arrow-vertex = "root"
    // the partition axis: the vertices partition into named
    // classes — the concrete sources of the `vertices` alias — and
    // every edge touches at most one vertex per class.
    k-partite
      level = "root"
      required
        vertices = "root"
        edges = "root"
        arrows = "root"
        arrow-vertex = "root"
    // the arc checks: no pair of opposite arcs, and acyclicity.
    // The bindings live on the TYPE, not at the root: the type is
    // in the arc's closure, the root never is.
    oriented
      level = "instance"
      required
        end-source = "instance"
        end-target = "instance"
    dag
      level = "instance"
      required
        end-source = "instance"
        end-target = "instance"
    // connectivity over the composition: every vertex reachable.
    // The ordered pair is optional — the tree walks the ends
    // through the arrows when the pair is unbound.
    arbre
      level = "root"
      required
        vertices = "root"
        edges = "root"
      optional
        end-source = "instance"
        end-target = "instance"
