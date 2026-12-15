import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LayerReference, PathReference } from "../../src/domain/addresses.ts";
import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import { makeSpace } from "../../src/domain/space.ts";
import type { Space } from "../../src/domain/space.ts";
import { positionAt, positionOf, sizeOf } from "../../src/models/viewGeometry.ts";
import { DEFAULT_NODE_SIZE } from "../../src/models/viewGeometry.ts";
import { viewDrawingOf } from "../../src/models/viewDrawing.ts";
import { corpusSpace } from "./corpusSpace.ts";

// Anchor tests of the view geometry (item 49, original #285): the
// reader the positions scheme itself names ("the datum stays raw:
// resolution lives in the reader"), measured over the corpus's own
// dinner - the five seats posed in polaire around the table, the
// template's local frames hanging from each seat, the whole chain
// resolving at the table. And the per-node sizes: the cascade the
// node-sizes scheme names (the viewpoint decides, else the model
// carries, else the defaults), a partial datum honest on its own.

/** Asserts two points are equal within a small epsilon (the trigonometry of the pole). */
function assertPoint(actual: { x: number; y: number } | null, expected: { x: number; y: number }, what: string): void {
  assert.ok(actual !== null, `expected a resolved point for ${what}, got null`);
  assert.ok(Math.abs(actual.x - expected.x) < 1e-6 && Math.abs(actual.y - expected.y) < 1e-6, `${what}: expected (${expected.x}, ${expected.y}), got (${actual.x}, ${actual.y})`);
}

void describe("the dinner's polar chain over the corpus (item 49)", () => {
  const space = corpusSpace();

  void it("resolves the five seats: r 190, theta k·72°, zero east, clockwise on screen", () => {
    // The table is the origin; each seat hangs from it in polaire -
    // the chain resolves at the first absolute point, the frame does
    // not rotate.
    assertPoint(positionAt({ space, layer: asLayerName("pn-philosophers-5"), path: asLayerPath(["positions", "table"]) }), { x: 0, y: 0 }, "the table");
    assertPoint(positionAt({ space, layer: asLayerName("pn-philosophers-5"), path: asLayerPath(["positions", "philo1.seat"]) }), { x: 190, y: 0 }, "seat 1 (theta 0)");
    // theta 72°: 190·cos(72°) east, 190·sin(72°) SOUTH on screen (y
    // grows down, the positive angle turns the way the eye expects).
    assertPoint(positionAt({ space, layer: asLayerName("pn-philosophers-5"), path: asLayerPath(["positions", "philo2.seat"]) }), { x: 190 * Math.cos((72 * Math.PI) / 180), y: 190 * Math.sin((72 * Math.PI) / 180) }, "seat 2 (theta 72)");
    assertPoint(positionAt({ space, layer: asLayerName("pn-philosophers-5"), path: asLayerPath(["positions", "philo5.seat"]) }), { x: 190 * Math.cos((288 * Math.PI) / 180), y: 190 * Math.sin((288 * Math.PI) / 180) }, "seat 5 (theta 288)");
  });

  void it("draws the whole dinner through the Kahn lens: every member positioned, the legal degradation measured", () => {
    const drawing = viewDrawingOf({ space, view: asLayerName("kahn-course") });
    assert.ok(drawing !== null);
    // 15 places, 10 transitions - every member of the dinner, each
    // positioned through its seat's chain, each wearing the GENERIC
    // CIRCLE (the corpus's own words: "legal degradation to the
    // generic circle" - the Kahn lens knows the processes and the
    // channels, not the places and the transitions).
    assert.equal(drawing.nodes.length, 25);
    for (const node of drawing.nodes) {
      assert.ok(node.position !== null, `the node ${node.key} must be positioned`);
      assert.equal(node.glyphs[0]?.shape, "circle");
      assert.deepEqual(node.size, DEFAULT_NODE_SIZE, "no sizes are posed in the corpus today - the defaults, stated");
    }
    // The template's local frame hangs from the seat: philo1's think
    // at the seat (190, 0) plus the template's own relative offsets.
    const think = drawing.nodes.find((node) => node.key === "philo1.think1");
    assert.ok(think !== undefined);
    assertPoint(think.position, { x: 120, y: -60 }, "philo1.think1 (the seat plus the local frame)");
    // The ring's forks are wired: an edge resolves both ends through
    // the chains - fk1 takes fork1 of philosopher 1 into take1 of
    // philosopher 2.
    assert.equal(drawing.edges.length, 25);
    const fk1 = drawing.edges.find((edge) => edge.key === "fk1");
    assert.ok(fk1 !== undefined);
    assert.ok(fk1.from !== null && fk1.to !== null, "the ring's edge must resolve both ends");
  });

  void it("cascades: the viewpoint's absolute columns win over the model's polar seats", () => {
    // pn-philosophers-5-course poses its own absolute grid columns -
    // the viewpoint's decisions, read first; the dinner's polar data
    // stays for the Kahn view.
    const drawing = viewDrawingOf({ space, view: asLayerName("pn-philosophers-5-course") });
    assert.ok(drawing !== null);
    assert.equal(drawing.nodes.length, 25);
    for (const node of drawing.nodes) {
      assert.ok(node.position !== null);
    }
    const think = drawing.nodes.find((node) => node.key === "philo1.think1");
    assert.ok(think !== undefined);
    assertPoint(think.position, { x: 60, y: 50 }, "the viewpoint's own column for philo1.think1");
  });
});

void describe("the geometry reader on synthetic data (item 49)", () => {
  /** A minimal space over the positions and sizes schemes' own shapes. */
  function geometrySpace(): Space {
    return makeSpace({ trees: {
      scheme: {
        specification: {
          position_type: {},
          size_type: {},
        },
      },
      model: {
        refines: [new LayerReference({ layer: asLayerName("scheme") })],
        positions: {
          origin: { refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "position_type"]) })], x: 100, y: 100 },
          polarAbsolute: { refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "position_type"]) })], system: "polar", r: 10, theta: 90 },
          relativeGrid: { refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "position_type"]) })], relative_to: new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["positions", "origin"]) }), x: 5, y: -5 },
          aroundPole: { refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "position_type"]) })], system: "polar", relative_to: new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["positions", "origin"]) }), r: 20, theta: 180 },
          a: { refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "position_type"]) })], relative_to: new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["positions", "b"]) }), x: 1, y: 1 },
          b: { refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "position_type"]) })], relative_to: new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["positions", "a"]) }), x: 1, y: 1 },
          incomplete: { refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "position_type"]) })], x: 7 },
        },
        sizes: {
          origin: { refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "size_type"]) })], scale: 2 },
          relativeGrid: { refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "size_type"]) })], angle: 90 },
        },
      },
    } });
  }

  void it("reads the grid, the pole and the relative chains as the schemes pose them", () => {
    const space = geometrySpace();
    // The grid's absolute datum.
    assertPoint(positionAt({ space, layer: asLayerName("model"), path: asLayerPath(["positions", "origin"]) }), { x: 100, y: 100 }, "the absolute grid");
    // The pole's absolute datum: r 10, theta 90 - zero east, the
    // positive angle turning clockwise ON SCREEN (y down): due south.
    assertPoint(positionAt({ space, layer: asLayerName("model"), path: asLayerPath(["positions", "polarAbsolute"]) }), { x: 0, y: 10 }, "the absolute pole");
    // The grid's relative datum: the offsets add component by
    // component to the cited anchor - the frame does not rotate.
    assertPoint(positionAt({ space, layer: asLayerName("model"), path: asLayerPath(["positions", "relativeGrid"]) }), { x: 105, y: 95 }, "the relative grid");
    // The pole around an anchor: r 20, theta 180 west of the origin.
    assertPoint(positionAt({ space, layer: asLayerName("model"), path: asLayerPath(["positions", "aroundPole"]) }), { x: 80, y: 100 }, "the pole around its anchor");
    // An incomplete datum is null, stated - and the cascade says the
    // next source; here there is none.
    assert.equal(positionAt({ space, layer: asLayerName("model"), path: asLayerPath(["positions", "incomplete"]) }), null);
    assert.equal(positionOf({ space, sources: [asLayerName("model")], key: "incomplete" }), null);
    // A cycle is a stated null, never a loop.
    assert.equal(positionAt({ space, layer: asLayerName("model"), path: asLayerPath(["positions", "a"]) }), null);
  });

  void it("reads the sizes with the cascade's honesty: partial data, defaults", () => {
    const space = geometrySpace();
    // A scale alone keeps the angle at rest.
    assert.deepEqual(sizeOf({ space, sources: [asLayerName("model")], key: "origin" }), { scale: 2, angle: 0 });
    // An angle alone keeps the scale at one.
    assert.deepEqual(sizeOf({ space, sources: [asLayerName("model")], key: "relativeGrid" }), { scale: 1, angle: 90 });
    // A member without a datum keeps the template's sizes.
    assert.deepEqual(sizeOf({ space, sources: [asLayerName("model")], key: "polarAbsolute" }), DEFAULT_NODE_SIZE);
    // A source without the block at all: the same defaults.
    assert.deepEqual(sizeOf({ space, sources: [asLayerName("scheme")], key: "origin" }), DEFAULT_NODE_SIZE);
  });
});
