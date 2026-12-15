import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { corpusSpace } from "./corpusSpace.ts";
import { LayerReference } from "../../src/domain/addresses.ts";
import type { RawValue } from "../../src/domain/addresses.ts";
import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import {
  VIEW_SCHEME_NAME,
  isViewLayer,
  viewBindingOf,
  viewInventoryOf,
  viewOf,
} from "../../src/models/viewInventory.ts";

// Anchor tests of the view inventory (item 47, original #283): the
// inventory is DERIVED from the assembled corpus - every layer whose
// root closure carries view-scheme, with its bindings - and the
// harness pins it against the corpus's own declared tests: the views
// carry expect blocks that state their own bindings, so the derived
// inventory and the corpus's words must agree, measured, never
// hand-written.

void describe("the view inventory over the whole corpus (item 47)", () => {
  const space = corpusSpace();
  const inventory = viewInventoryOf({ space });

  void it("derives exactly the corpus's seven views, in the stable order", () => {
    assert.deepEqual(
      inventory.map((entry) => entry.name),
      ["half-adder-course", "kahn-course", "petrinet-view", "pn-philosophers-5-course", "proof-course", "proof-sins", "wb-course"],
    );
    // The total is measured, not declared: the scheme itself is not a
    // view - it poses the slots, it views nothing. The proof corpus of
    // item 53 adds the bound proof course and the deliberately faulty
    // proof-sins view (the committed witness of the verdict channel).
    assert.equal(inventory.length, 7);
    assert.ok(!inventory.some((entry) => entry.name === VIEW_SCHEME_NAME));
  });

  void it("binds each view as the corpus declares it", () => {
    const byName = new Map(inventory.map((entry) => [entry.name, entry]));
    // The full binding: the dinner through the Kahn lens.
    const kahn = byName.get(asLayerName("kahn-course"));
    assert.ok(kahn !== undefined);
    assert.equal(kahn.model, "pn-philosophers-5");
    assert.equal(kahn.display, "kahn-display");
    assert.equal(kahn.zoom, "aplati");
    // The circuit course: the half-adder through the logic lens, its
    // own positions - six placement decisions the viewpoint poses.
    const circuit = byName.get(asLayerName("half-adder-course"));
    assert.ok(circuit !== undefined);
    assert.equal(circuit.model, "half-adder");
    assert.equal(circuit.display, "logic-circuit-display");
    assert.equal(circuit.zoom, "mecanisme");
    assert.deepEqual(circuit.positions, ["a", "b", "xorg", "andg", "s", "c"]);
    // The diamond viewpoint: three positions, the generic lens.
    const diamond = byName.get(asLayerName("wb-course"));
    assert.ok(diamond !== undefined);
    assert.equal(diamond.model, "wb1");
    assert.equal(diamond.display, "graph-display");
    assert.deepEqual(diamond.positions, ["a1", "a2", "b1"]);
    // The family viewpoint: a bound lens over an UNBOUND model -
    // null, stated, never guessed.
    const family = byName.get(asLayerName("petrinet-view"));
    assert.ok(family !== undefined);
    assert.equal(family.model, null);
    assert.equal(family.display, "petrinet-display");
    // The dinner through the Petri lens: a view that refines the
    // family viewpoint - its display is INHERITED through the
    // closure, the derivation's own proof (the course declares no
    // display of its own).
    const dinner = byName.get(asLayerName("pn-philosophers-5-course"));
    assert.ok(dinner !== undefined);
    assert.equal(dinner.model, "pn-philosophers-5");
    assert.equal(dinner.display, "petrinet-display", "the display must resolve through the family viewpoint's closure");
    assert.equal(dinner.zoom, "mecanisme");
    assert.ok(dinner.positions.length >= 5, "the dinner's viewpoint poses its own columns");
    const rawCourse = space.raw({ layer: asLayerName("pn-philosophers-5-course"), path: [] });
    assert.ok(rawCourse !== null && typeof rawCourse === "object" && !("display" in rawCourse), "the course layer itself declares no display");
    // The proof corpus's bound view (item 53): the model, the lens,
    // the zoom, and the four placement decisions of its positions
    // block - one of them a polar datum hanging from a cited anchor.
    const proof = byName.get(asLayerName("proof-course"));
    assert.ok(proof !== undefined);
    assert.equal(proof.model, "proof-model");
    assert.equal(proof.display, "proof-lens");
    assert.equal(proof.zoom, "aplati");
    assert.deepEqual(proof.positions, ["alpha", "beta", "gamma", "sigma"]);
    // The faulty twin: same model, the sins lens, one position only -
    // the rest is stated by the drawing's verdicts, not the inventory.
    const sins = byName.get(asLayerName("proof-sins"));
    assert.ok(sins !== undefined);
    assert.equal(sins.model, "proof-model");
    assert.equal(sins.display, "proof-sins-lens");
    assert.deepEqual(sins.positions, ["alpha"]);
  });

  void it("agrees with the views' own declared tests - the corpus is its own witness", () => {
    // half-adder-course declares its binding in its tests block
    // (expect model, expect display, expect zoom): the DERIVED
    // inventory must match the corpus's own words, or one of the two
    // is wrong - and the harness says which.
    const tests = space.raw({ layer: asLayerName("half-adder-course"), path: asLayerPath(["tests"]) });
    assert.ok(tests !== null && typeof tests === "object");
    const declaredModel = tests["model"];
    const declaredDisplay = tests["display"];
    const declaredZoom = tests["zoom"];
    const entry = viewOf({ space, layer: asLayerName("half-adder-course") });
    assert.ok(entry !== null);
    assert.ok(declaredModel instanceof LayerReference, "the tests block must cite the model");
    assert.equal(declaredModel.layer, entry.model, "the derived model must be the tested model");
    assert.ok(declaredDisplay instanceof LayerReference, "the tests block must cite the display");
    assert.equal(declaredDisplay.layer, entry.display, "the derived display must be the tested display");
    assert.equal(declaredZoom, entry.zoom, "the derived zoom must be the tested zoom");
    // And the positions the tests declare are the derived ones.
    for (const key of ["a", "b", "xorg", "andg", "s", "c"]) {
      const declaredX: RawValue | undefined = tests[`positions/${key}/x`];
      const x = space.read({ layer: asLayerName("half-adder-course"), path: asLayerPath(["positions", key]), key: "x" });
      assert.equal(x, declaredX, `the derived position of ${key} must be the tested one`);
    }
  });

  void it("refuses the impostors: a non-view layer is not a view, whatever it cites", () => {
    // graph-with-positions composes graph and grid - it is not a view.
    assert.equal(isViewLayer({ space, layer: asLayerName("graph-with-positions") }), false);
    assert.equal(viewOf({ space, layer: asLayerName("graph-with-positions") }), null);
    // The scheme itself is a scheme, not a view of anything.
    assert.equal(isViewLayer({ space, layer: VIEW_SCHEME_NAME }), true);
    // Its binding is empty: it POSES the slots, it binds none.
    const scheme = viewBindingOf({ space, layer: VIEW_SCHEME_NAME });
    assert.deepEqual(scheme, { model: null, display: null, zoom: null });
    // The measured bounds: a model layer, a lens layer - not views.
    assert.equal(isViewLayer({ space, layer: asLayerName("pn-philosophers-5") }), false);
    assert.equal(isViewLayer({ space, layer: asLayerName("kahn-display") }), false);
  });
});
