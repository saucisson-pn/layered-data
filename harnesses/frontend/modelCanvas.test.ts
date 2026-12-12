import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import type { RawTree } from "../../src/domain/addresses.ts";
import {
  addArc,
  addElement,
  addWaypoint,
  arcMidpointOf,
  canvasVerdictsOf,
  displayCandidatesOf,
  moveElement,
  paletteOf,
} from "../../src/models/modelCanvas.ts";
import type { CanvasState } from "../../src/models/modelCanvas.ts";
import { buildWorkshopInventory } from "../../src/models/workshopInventory.ts";

// Anchor tests of the model canvas (item 41, original #218 to #221):
// the palette is DERIVED off the real display formalism through the
// real parser and compiler (shapes and colors, not names), the
// display candidates are the corpus's own declared refinements, the
// canvas operations compose, and the verdicts are measured.

/** The compiled trees of the real display fixture and its formalism. */
function realDisplayTrees(): Readonly<Record<string, RawTree>> {
  const trees: Record<string, RawTree> = {};
  for (const file of ["petrinet-display.ld", "petrinet-scheme.ld"]) {
    const source = readFileSync("formalisms/kernel/" + file, "utf8");
    const parsed = parseLanguage({ source });
    assert.deepEqual(parsed.diagnostics, []);
    Object.assign(trees, compileLanguage({ layers: parsed.layers }).layers);
  }
  return trees;
}

/** An empty canvas over the real display. */
function emptyCanvas(display: string): CanvasState {
  return { model: { name: "my-model", formalism: "petrinet-scheme", display }, elements: [], arcs: [] };
}

void describe("the model canvas (item 41)", () => {
  void it("derives the palette off the display's declared glyphs - shapes, not names (original #218)", () => {
    const trees = realDisplayTrees();
    const palette = paletteOf({ trees, display: "petrinet-display" });
    const byType = new Map(palette.map((entry) => [entry.type, entry]));
    // The three declared glyphs of the real display: the place, the transition, the arc.
    assert.equal(byType.get("place_type")?.shape, "ellipse");
    assert.equal(byType.get("place_type")?.label, "identifier");
    assert.equal(byType.get("transition_type")?.shape, "rectangle");
    assert.equal(byType.get("arc_type")?.shape, "line");
    assert.equal(byType.get("arc_type")?.ports, 2);
    // Only the declared types: no foreign element ever joins the palette.
    assert.equal(palette.length, 3);
    // An unknown display answers an empty palette, stated as what it is.
    assert.deepEqual(paletteOf({ trees, display: "elsewhere" }), []);
  });

  void it("derives the display candidates off the declared refinements - the generic mechanism", () => {
    const trees = realDisplayTrees();
    const inventory = buildWorkshopInventory({ trees });
    const refines: Record<string, readonly string[]> = {};
    for (const layer of inventory.layers) {
      refines[layer.name] = layer.refines;
    }
    // petrinet-display declares that it refines petrinet-scheme: the display pair is data.
    assert.deepEqual(displayCandidatesOf({ trees, inventoryRefines: refines, formalism: "petrinet-scheme" }), ["petrinet-display"]);
    assert.deepEqual(displayCandidatesOf({ trees, inventoryRefines: refines, formalism: "elsewhere" }), []);
  });

  void it("composes the canvas operations: place, drag, wire, inflect", () => {
    let canvas: CanvasState = emptyCanvas("petrinet-display");
    canvas = addElement({ state: canvas, type: "place_type", x: 100, y: 120 });
    canvas = addElement({ state: canvas, type: "transition_type", x: 300, y: 120 });
    assert.equal(canvas.elements.length, 2);
    assert.deepEqual(
      canvas.elements.map((element) => element.id),
      ["e1", "e2"],
    );
    // The drag's committed end moves one element (original #219).
    canvas = moveElement({ state: canvas, id: "e2", x: 340, y: 200 });
    assert.equal(canvas.elements[1]?.x, 340);
    // The arc wires two placed ends (two clicks, one arc).
    canvas = addArc({ state: canvas, type: "arc_type", source: "e1", target: "e2" });
    assert.equal(canvas.arcs.length, 1);
    assert.deepEqual(canvas.arcs[0]?.waypoints, []);
    // An arc without two placed ends is refused - never a dangling arc.
    assert.equal(addArc({ state: canvas, type: "arc_type", source: "e1", target: "e9" }).arcs.length, 1);
    // The inflection points land in click order (original #220).
    canvas = addWaypoint({ state: canvas, arcId: "a1", x: 220, y: 160 });
    canvas = addWaypoint({ state: canvas, arcId: "a1", x: 260, y: 180 });
    assert.deepEqual(canvas.arcs[0]?.waypoints, [{ x: 220, y: 160 }, { x: 260, y: 180 }]);
  });

  void it("measures the arc's midpoint for the keyboard path (item 42)", () => {
    let canvas = emptyCanvas("petrinet-display");
    canvas = addElement({ state: canvas, type: "place_type", x: 100, y: 120 });
    canvas = addElement({ state: canvas, type: "transition_type", x: 300, y: 200 });
    canvas = addArc({ state: canvas, type: "arc_type", source: "e1", target: "e2" });
    // Without an inflection point the midpoint sits between the two ends.
    assert.deepEqual(arcMidpointOf({ state: canvas, arcId: "a1" }), { x: 200, y: 160 });
    // With one, the midpoint is that of the FIRST segment (source to first waypoint).
    canvas = addWaypoint({ state: canvas, arcId: "a1", x: 140, y: 100 });
    assert.deepEqual(arcMidpointOf({ state: canvas, arcId: "a1" }), { x: 120, y: 110 });
    // An unknown arc answers null - the honest refusal, never an invented point.
    assert.equal(arcMidpointOf({ state: canvas, arcId: "a9" }), null);
  });

  void it("measures the verdicts the live region announces", () => {
    const declared = ["place_type", "transition_type", "arc_type"];
    // An empty canvas.
    const empty = canvasVerdictsOf({ state: emptyCanvas("petrinet-display"), declaredTypes: declared });
    assert.deepEqual(empty.map((verdict) => verdict.kind), ["empty"]);
    // A valid canvas: two elements and one arc.
    let canvas = emptyCanvas("petrinet-display");
    canvas = addElement({ state: canvas, type: "place_type", x: 0, y: 0 });
    canvas = addElement({ state: canvas, type: "transition_type", x: 1, y: 1 });
    canvas = addArc({ state: canvas, type: "arc_type", source: "e1", target: "e2" });
    assert.deepEqual(canvasVerdictsOf({ state: canvas, declaredTypes: declared }).map((verdict) => verdict.kind), ["valid"]);
    // An element of a type the display does not declare.
    const foreign = addElement({ state: emptyCanvas("petrinet-display"), type: "foreign_type", x: 0, y: 0 });
    assert.deepEqual(canvasVerdictsOf({ state: foreign, declaredTypes: declared }).map((verdict) => verdict.kind), ["unknown-type"]);
    // An arc missing a placed end (built by hand, not by the op).
    const dangling: CanvasState = {
      model: emptyCanvas("petrinet-display").model,
      elements: [{ id: "e1", type: "place_type", x: 0, y: 0 }],
      arcs: [{ id: "a1", type: "arc_type", source: "e1", target: "e9", waypoints: [] }],
    };
    assert.deepEqual(canvasVerdictsOf({ state: dangling, declaredTypes: declared }).map((verdict) => verdict.kind), ["arc-missing-ends"]);
  });
});
