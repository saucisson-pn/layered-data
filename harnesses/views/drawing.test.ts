import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LayerReference, PathReference } from "../../src/domain/addresses.ts";
import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import { makeSpace } from "../../src/domain/space.ts";
import type { Space } from "../../src/domain/space.ts";
import { curveControlPoint, viewDrawingOf } from "../../src/models/viewDrawing.ts";
import { corpusSpace } from "./corpusSpace.ts";

// Anchor tests of the view drawing (item 48, original #284): the
// corpus's own courses drawn through the real space and the real
// display kernel - the nodes with their dressed glyphs and their
// DECLARED LABELS (the lens names a field, the renderer reads it
// through the space), the edges resolved to their ends with their
// CURVES - and the parametric vocabulary pinned on a synthetic lens
// the same kernel dresses: the `path` genre's own data, the curve
// geometry, the label of a curved edge. Everything measured, nothing
// hand-waved: the half-adder's xor gate wears the generic circle -
// the corpus's own "legal degradation", stated by the drawing as the
// measured shape it is.

void describe("the view drawing over the corpus courses (item 48)", () => {
  const space = corpusSpace();

  void it("draws the half-adder through the circuit lens: six nodes, six wires, the labels declared", () => {
    const drawing = viewDrawingOf({ space, view: asLayerName("half-adder-course") });
    assert.ok(drawing !== null);
    assert.equal(drawing.model, "half-adder");
    assert.equal(drawing.lens, "logic-circuit-display");
    assert.equal(drawing.nodes.length, 6);
    assert.equal(drawing.edges.length, 6);
    const byKey = new Map(drawing.nodes.map((node) => [`${node.container}/${node.key}`, node]));
    // The ports: rectangles labeled by their direction - the lens
    // declares `label = "direction"`, the renderer reads the field.
    assert.equal(byKey.get("ports/a")?.glyphs[0]?.shape, "rectangle");
    assert.equal(byKey.get("ports/a")?.label, "in");
    assert.equal(byKey.get("ports/s")?.label, "out");
    assert.equal(byKey.get("ports/c")?.label, "out");
    // The and gate: its own box. The xor gate: the GENERIC CIRCLE -
    // the corpus's own "legal degradation to the generic circle",
    // measured here as the shape the dressing law chooses (no
    // xor-specific entry exists; the lens child's shape never was).
    assert.equal(byKey.get("gates/andg")?.glyphs[0]?.shape, "box");
    assert.equal(byKey.get("gates/xorg")?.glyphs[0]?.shape, "circle");
    // The positions are the viewpoint's own decisions, as posed.
    assert.deepEqual(byKey.get("gates/xorg")?.position, { x: 210, y: 60 });
    assert.deepEqual(byKey.get("ports/c")?.position, { x: 360, y: 160 });
    // The wires resolve to their ends' positions - the union
    // containers re-list nothing here: each member drawn once.
    const w1 = drawing.edges.find((edge) => edge.key === "w1");
    assert.ok(w1 !== undefined);
    assert.deepEqual(w1.from, { x: 60, y: 60 });
    assert.deepEqual(w1.to, { x: 210, y: 60 });
    assert.equal(w1.arrow, "plain");
    assert.equal(w1.curve, 0);
  });

  void it("draws the diamond through the generic lens: three circles, two arcs, the union containers skipped", () => {
    const drawing = viewDrawingOf({ space, view: asLayerName("wb-course") });
    assert.ok(drawing !== null);
    assert.equal(drawing.model, "wb1");
    assert.equal(drawing.lens, "graph-display");
    // Three nodes - the union container (vertices) re-lists left and
    // right; the drawing walks the primary containers only.
    assert.equal(drawing.nodes.length, 3);
    assert.deepEqual(drawing.nodes.map((node) => node.key), ["a1", "a2", "b1"]);
    for (const node of drawing.nodes) {
      assert.equal(node.glyphs[0]?.shape, "circle");
    }
    // The generic lens declares no label: null, stated.
    assert.equal(drawing.nodes[0]?.label, null);
    assert.equal(drawing.edges.length, 2);
    const e1 = drawing.edges.find((edge) => edge.key === "e1");
    assert.ok(e1 !== undefined);
    assert.deepEqual(e1.from, { x: 60, y: 55 });
    assert.deepEqual(e1.to, { x: 210, y: 110 });
  });

  void it("states the unbound view: the family viewpoint draws nothing and says why", () => {
    // The unbound view's whole answer is the verdict (item 51): a
    // bound lens, no model - the family viewpoint's own state,
    // explicit, never a silence.
    const drawing = viewDrawingOf({ space, view: asLayerName("petrinet-view") });
    assert.ok(drawing !== null);
    assert.equal(drawing.nodes.length, 0);
    assert.equal(drawing.edges.length, 0);
    assert.deepEqual(drawing.verdicts, [{ kind: "unbound-view", view: "petrinet-view", model: null, lens: "petrinet-display" }]);
    // A layer that is not a view at all draws nothing - null stated.
    assert.equal(viewDrawingOf({ space, view: asLayerName("wb1") }), null);
  });
});

void describe("the curve geometry (item 48)", () => {
  void it("bends at the perpendicular of the ends, drawing sense, the sign the side", () => {
    // East to west, curve 5: the perpendicular displaces along +y (the
    // drawing sense: y grows down) - the edge bows below.
    assert.deepEqual(curveControlPoint({ from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, curve: 5 }), { x: 5, y: 5 });
    // The sign flips the side; zero straightens.
    assert.deepEqual(curveControlPoint({ from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, curve: -5 }), { x: 5, y: -5 });
    assert.deepEqual(curveControlPoint({ from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, curve: 0 }), { x: 5, y: 0 });
    // North to south: the perpendicular displaces along -x.
    assert.deepEqual(curveControlPoint({ from: { x: 0, y: 0 }, to: { x: 0, y: 10 }, curve: 4 }), { x: -4, y: 5 });
    // A degenerate end (zero length) answers the midpoint, never a NaN.
    assert.deepEqual(curveControlPoint({ from: { x: 3, y: 3 }, to: { x: 3, y: 3 }, curve: 5 }), { x: 3, y: 3 });
  });
});

/** Builds the synthetic parametric lens space of the vocabulary pins.
 * The shape mirrors the corpus's own law: the model and the lens
 * both refine the SCHEME layer (a whole-layer refinement - the
 * scheme's types read through each layer's namespace), the members
 * wear the types by self-anchored typed refinement (the corpus's
 * `a1 refines @wb1/specification/left_type` idiom), and the lens's
 * display nodes pose the templates over the same scheme's types. */
function parametricSpace(): Space {
  return makeSpace({ trees: {
    "view-scheme": { refines: [new LayerReference({ layer: asLayerName("record") })] },
    record: {},
    scheme: {
      specification: {
        node_type: {},
        flow_type: {},
        path_type: {},
      },
    },
    lens: {
      refines: [new LayerReference({ layer: asLayerName("scheme") })],
      specification: {
        node_type: {
          refines: [new PathReference({ anchor: asLayerName("scheme"), path: asLayerPath(["specification", "node_type"]) })],
          display: { shape: "circle", r: 10, label: "identifier" },
        },
        flow_type: {
          refines: [new PathReference({ anchor: asLayerName("scheme"), path: asLayerPath(["specification", "flow_type"]) })],
          display: { shape: "line", arrow: "plain", curve: 8, label: "identifier" },
        },
        path_type: {
          refines: [new PathReference({ anchor: asLayerName("scheme"), path: asLayerPath(["specification", "path_type"]) })],
          display: { shape: "path", d: "M -12,-9 L 12,9 M 12,-9 L -12,9", stroke: "#455555" },
        },
      },
    },
    model: {
      refines: [new LayerReference({ layer: asLayerName("scheme") })],
      nodes: {
        uno: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "node_type"]) })],
          identifier: "the-source",
        },
        mark: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "path_type"]) })],
        },
        dos: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "node_type"]) })],
          identifier: "the-target",
        },
      },
      flows: {
        f1: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "flow_type"]) })],
          identifier: "the-flow",
          source: new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["nodes", "uno"]) }),
          target: new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["nodes", "dos"]) }),
        },
      },
    },
    "parametric-course": {
      refines: [new LayerReference({ layer: asLayerName("view-scheme") })],
      model: new LayerReference({ layer: asLayerName("model") }),
      display: new LayerReference({ layer: asLayerName("lens") }),
      zoom: "aplati",
      positions: {
        uno: { x: 0, y: 0 },
        dos: { x: 40, y: 0 },
        mark: { x: 20, y: 30 },
      },
    },
  } });
}

void describe("the parametric vocabulary (item 48)", () => {
  void it("dresses the path genre, the declared labels and the curve through the same kernel", () => {
    const space = parametricSpace();
    const drawing = viewDrawingOf({ space, view: asLayerName("parametric-course") });
    assert.ok(drawing !== null);
    assert.equal(drawing.lens, "lens");
    assert.equal(drawing.nodes.length, 3);
    // The path genre: a node whose glyph IS path data - the
    // conventional-shapes genre of the original issue.
    const mark = drawing.nodes.find((node) => node.key === "mark");
    assert.ok(mark !== undefined);
    assert.equal(mark.glyphs[0]?.shape, "path");
    assert.equal(mark.glyphs[0]?.d, "M -12,-9 L 12,9 M 12,-9 L -12,9");
    assert.equal(mark.glyphs[0]?.stroke, "#455555");
    // The declared labels resolve through the space: the lens names
    // the field, the renderer reads it per node - the same
    // declaration labels nodes AND edges.
    const uno = drawing.nodes.find((node) => node.key === "uno");
    assert.ok(uno !== undefined);
    assert.equal(uno.label, "the-source");
    assert.equal(drawing.edges.length, 1);
    const flow = drawing.edges[0];
    assert.ok(flow !== undefined);
    assert.equal(flow.label, "the-flow");
    assert.equal(flow.curve, 8);
    assert.deepEqual(flow.from, { x: 0, y: 0 });
    assert.deepEqual(flow.to, { x: 40, y: 0 });
    // The measured bend of the curved edge: the control point sits on
    // the perpendicular, drawing sense.
    assert.deepEqual(curveControlPoint({ from: flow.from ?? { x: 0, y: 0 }, to: flow.to ?? { x: 0, y: 0 }, curve: flow.curve }), { x: 20, y: 8 });
  });

  void it("states the absent label as null - a missing field is never a guess", () => {
    const space = parametricSpace();
    const drawing = viewDrawingOf({ space, view: asLayerName("parametric-course") });
    assert.ok(drawing !== null);
    // The path node's glyph declares no label, and its member carries
    // no identifier either way - null, stated.
    const mark = drawing.nodes.find((node) => node.key === "mark");
    assert.ok(mark !== undefined);
    assert.equal(mark.label, null);
  });
});
