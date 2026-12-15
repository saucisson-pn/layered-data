import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { asLayerName } from "../../src/domain/identifiers.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import { curveControlPoint, viewDrawingOf } from "../../src/models/viewDrawing.ts";
import { drawingEntriesOf } from "../../src/domain/display.ts";
import { viewInventoryOf } from "../../src/models/viewInventory.ts";
import { corpusSpace } from "./corpusSpace.ts";
import type { ViewVerdict } from "../../src/models/viewDrawing.ts";

// The proof corpus harness (item 53, original #289): the six
// committed .ld files of formalisms/proof exercise EVERY feature of
// the view chain through the real parser, the real compiler, the
// real space - nothing is mocked, nothing is synthetic:
//
//   - the display FUNCTION, for real: the bulb's radius computed
//     from its own brightness (the first function of the corpus, the
//     bug it caught - a compiler emitting a key the reader never
//     matched - is fixed and pinned here, end to end);
//   - the GUARDED entry: a bright bulb wears the ellipse, the
//     ordinary bulb keeps the circle - the fallback inherited
//     through the closure, measured both ways;
//   - the DECLARED LABELS: the wattage of the bulbs, the identifier
//     of the wires, read through the space;
//   - the PATH genre and the CURVE of the wires;
//   - the POSITION cascade: three grid absolutes and one polar datum
//     hanging from a cited anchor;
//   - the SIZE cascade: a node scaled and turned, a node turned
//     alone;
//   - the VERDICT channel: proof-sins commits every drawing sin on
//     purpose - the unknown shape, the missing positions, the
//     unresolvable label, the dangling edges - and the chain answers
//     with explicit verdicts, never a crash, never a silence.
//
// And the no-orphan law: every layer of the proof corpus is consumed
// by the measured chain - the files exist to be read, nothing is
// committed for decoration.

void describe("the proof corpus through the whole chain (item 53)", () => {
  const space = corpusSpace();

  void it("draws the proof course: the function, the guard, the labels, the cascade", () => {
    const drawing = viewDrawingOf({ space, view: asLayerName("proof-course") });
    assert.ok(drawing !== null, "the proof course is a bound view - it must draw");
    assert.equal(drawing.model, "proof-model");
    assert.equal(drawing.lens, "proof-lens");
    assert.equal(drawing.nodes.length, 4);
    assert.equal(drawing.edges.length, 2);
    assert.deepEqual(drawing.verdicts, [], "the bound, complete proof course states no verdict");
    const byKey = new Map(drawing.nodes.map((node) => [`${node.container}/${node.key}`, node]));
    // alpha: brightness 3 - the FIRST REAL display function of the
    // corpus, resolved end to end: r = brightness * 2 + 6 = 12, and
    // the declared label names the wattage field, read as "40".
    const alpha = byKey.get("bulbs/alpha");
    assert.ok(alpha !== undefined);
    assert.deepEqual(alpha.position, { x: 60, y: 70 });
    assert.equal(alpha.label, "40");
    assert.deepEqual(alpha.glyphs, [
      { fill: "#ffffff", stroke: "#455555", label: "wattage", shape: "circle", r: 12 },
    ]);
    // beta: brightness 10 - the GUARD holds, the ellipse entry wins;
    // the guarded entry declares no label and no radius, and the
    // size datum the viewpoint poses scales and turns it.
    const beta = byKey.get("bulbs/beta");
    assert.ok(beta !== undefined);
    assert.deepEqual(beta.position, { x: 240, y: 70 });
    assert.equal(beta.label, null);
    assert.equal(beta.glyphs[0]?.shape, "ellipse");
    assert.ok(!("r" in (beta.glyphs[0] ?? {})), "the guarded ellipse entry poses no radius");
    assert.deepEqual(beta.size, { scale: 1.5, angle: 30 });
    // gamma: brightness 2 - the guard FAILS, the fallback entry of
    // the closure dresses it (the circle with the wattage label),
    // and the function still resolves on the fallback: r = 2*2+6.
    const gamma = byKey.get("bulbs/gamma");
    assert.ok(gamma !== undefined);
    assert.deepEqual(gamma.position, { x: 240, y: 190 });
    assert.equal(gamma.label, "25");
    assert.equal(gamma.glyphs[0]?.shape, "circle");
    assert.equal(gamma.glyphs[0]?.r, 10);
    assert.deepEqual(gamma.size, { scale: 1, angle: 0 });
    // sigma: the plate wears the path genre, positioned by the polar
    // datum hanging from beta's cited anchor (r 110, theta 180:
    // straight left of beta), turned 90 degrees.
    const sigma = byKey.get("plates/sigma");
    assert.ok(sigma !== undefined);
    assert.ok(sigma.position !== null);
    assert.equal(sigma.position.x, 130);
    // theta 180 is the exact left: the y survives the cosine law's
    // own floating dust, never a hand-written 70.
    assert.ok(Math.abs(sigma.position.y - 70) < 1e-9);
    assert.equal(sigma.glyphs[0]?.shape, "path");
    assert.equal(sigma.glyphs[0]?.d, "M -18,-12 L 18,12 M 18,-12 L -18,12");
    assert.deepEqual(sigma.size, { scale: 1, angle: 90 });
    // The wires: curved, arrowed, labeled by their declared field.
    const w1 = drawing.edges.find((edge) => edge.key === "w1");
    const w2 = drawing.edges.find((edge) => edge.key === "w2");
    assert.ok(w1 !== undefined && w2 !== undefined);
    assert.deepEqual(w1.from, { x: 60, y: 70 });
    assert.deepEqual(w1.to, { x: 240, y: 70 });
    assert.equal(w1.curve, 12);
    assert.equal(w1.arrow, "plain");
    assert.equal(w1.label, "1");
    assert.deepEqual(w2.from, { x: 240, y: 70 });
    assert.deepEqual(w2.to, { x: 240, y: 190 });
    assert.equal(w2.label, "2");
    // The curve geometry itself: the quadratic control points sit on
    // the perpendicular of each wire, displaced by the curve.
    assert.deepEqual(curveControlPoint({ from: w1.from, to: w1.to, curve: w1.curve }), { x: 150, y: 82 });
    assert.deepEqual(curveControlPoint({ from: w2.from, to: w2.to, curve: w2.curve }), { x: 228, y: 130 });
  });

  void it("states the proof sins as explicit verdicts - never a crash, never a silence", () => {
    const drawing = viewDrawingOf({ space, view: asLayerName("proof-sins") });
    assert.ok(drawing !== null, "the faulty view still draws - the chain is total");
    assert.equal(drawing.lens, "proof-sins-lens");
    // Only alpha is positioned; the plate's blob is not a glyph (the
    // member stays undressed, never rendered), the wires dangle.
    assert.equal(drawing.nodes.length, 3, "the blob-dressed plate is not drawn - an unknown shape is not a glyph");
    assert.ok(!drawing.nodes.some((node) => node.container === "plates"), "the plate never reaches the canvas");
    const alpha = drawing.nodes.find((node) => node.key === "alpha");
    assert.ok(alpha !== undefined);
    assert.deepEqual(alpha.position, { x: 60, y: 70 });
    // The verdict set, measured - sorted so the pin is the SET, not
    // the walk order the drawing happens to visit.
    const normalize = (verdicts: readonly ViewVerdict[]): string[] =>
      verdicts.map((verdict) => JSON.stringify(verdict)).sort();
    assert.deepEqual(normalize(drawing.verdicts), normalize([
      { kind: "unknown-shape", lens: "proof-sins-lens", path: ["specification", "plate_type"], shape: "blob" },
      { kind: "label-unresolved", member: "alpha", field: "nickname" },
      { kind: "missing-position", member: "beta" },
      { kind: "label-unresolved", member: "beta", field: "nickname" },
      { kind: "missing-position", member: "gamma" },
      { kind: "label-unresolved", member: "gamma", field: "nickname" },
      { kind: "dangling-edge", member: "w1", end: "target" },
      { kind: "dangling-edge", member: "w2", end: "source" },
      { kind: "dangling-edge", member: "w2", end: "target" },
    ] satisfies ViewVerdict[]));
  });

  void it("carries no orphan artifact: every proof layer is consumed by the chain", () => {
    // The committed set: exactly six files, every one of them read.
    const files = readdirSync("formalisms/proof").filter((name) => name.endsWith(".ld")).sort();
    assert.deepEqual(files, [
      "proof-course.ld",
      "proof-lens.ld",
      "proof-model.ld",
      "proof-scheme.ld",
      "proof-sins-lens.ld",
      "proof-sins.ld",
    ]);
    // The two views are inventory entries - consumed.
    const inventory = viewInventoryOf({ space });
    const byName = new Map(inventory.map((entry) => [entry.name, entry]));
    const course = byName.get(asLayerName("proof-course"));
    const sins = byName.get(asLayerName("proof-sins"));
    assert.ok(course !== undefined && sins !== undefined, "the two proof views are derived, not declared");
    // The model is bound by both views - consumed.
    assert.equal(course.model, "proof-model");
    assert.equal(sins.model, "proof-model");
    // The two lenses are the bound displays - consumed.
    assert.equal(course.display, "proof-lens");
    assert.equal(sins.display, "proof-sins-lens");
    // And the scheme is consumed where the dressing reads it: every
    // drawing entry of the lenses carries a type anchored at the
    // proof scheme - the bulbs, the bright bulbs, the plates, the
    // wires would dress nothing without it.
    const anchorsOf = (lens: LayerName): ReadonlySet<string> => {
      const anchors = new Set<string>();
      for (const entry of drawingEntriesOf({ space, lens })) {
        for (const [anchor] of entry.types) {
          anchors.add(anchor);
        }
      }
      return anchors;
    };
    assert.ok(anchorsOf(asLayerName("proof-lens")).has("proof-scheme"), "the lens's entries dress through the scheme's types");
    assert.ok(anchorsOf(asLayerName("proof-sins-lens")).has("proof-scheme"), "the sins lens's entries dress through the scheme's types");
    // And the drawings prove the consumption the honest way: the
    // members dressed through those types are ON the canvas.
    assert.equal(viewDrawingOf({ space, view: asLayerName("proof-course") })?.nodes.length, 4);
    assert.equal(viewDrawingOf({ space, view: asLayerName("proof-sins") })?.nodes.length, 3);
  });
});
