import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LayerReference, PathReference } from "../../src/domain/addresses.ts";
import { resolveDisplayFunction } from "../../src/domain/displayFunctions.ts";
import type { DisplayFunctionResolution } from "../../src/domain/displayFunctions.ts";
import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import { makeSpace } from "../../src/domain/space.ts";
import type { Space } from "../../src/domain/space.ts";
import { viewDrawingOf } from "../../src/models/viewDrawing.ts";
import type { ViewVerdict } from "../../src/models/viewDrawing.ts";

// Anchor tests of the display functions (item 52, original #288,
// ADR-0112): the grammar is closed and small - numeric literals, the
// declared parameters, the four operators, parentheses, unary minus -
// and the evaluation is TOTAL: every failure is a typed refusal,
// data, never a throw. The wiring resolves each glyph field per
// drawn node, the label stringifies, the textual fields refuse, and
// every refusal is stated on the drawing's verdict channel.

void describe("the display-function grammar (item 52, ADR-0112)", () => {
  void it("evaluates the closed arithmetic: precedence, parentheses, unary minus", () => {
    assert.deepEqual(resolveDisplayFunction({ params: [], code: "1 + 2 * 3", bindings: {} }), { value: 7 });
    assert.deepEqual(resolveDisplayFunction({ params: [], code: "(1 + 2) * 3", bindings: {} }), { value: 9 });
    assert.deepEqual(resolveDisplayFunction({ params: ["x"], code: "-x + 1", bindings: { x: 4 } }), { value: -3 });
    assert.deepEqual(resolveDisplayFunction({ params: ["a", "b"], code: "a * b + a - b", bindings: { a: 3, b: 2 } }), { value: 7 });
    // The declared parameters bind to the caller's values.
    assert.deepEqual(resolveDisplayFunction({ params: ["demand"], code: "demand * 4 + 10", bindings: { demand: 5 } }), { value: 30 });
    // A nesting within the parse bound still evaluates.
    assert.deepEqual(resolveDisplayFunction({ params: [], code: "(".repeat(50) + "1" + ")".repeat(50), bindings: {} }), { value: 1 });
  });

  void it("refuses totally, each failure typed as data", () => {
    // An unbound declared parameter: its name says which.
    const unresolved: DisplayFunctionResolution = resolveDisplayFunction({ params: ["demand"], code: "demand * 4", bindings: {} });
    assert.deepEqual(unresolved, { refused: { kind: "unresolved-param", param: "demand" } });
    // A syntax error: the offset says where.
    assert.deepEqual(resolveDisplayFunction({ params: [], code: "1 +", bindings: {} }), { refused: { kind: "syntax", at: 3 } });
    // An unknown character: refused, never a throw.
    assert.deepEqual(resolveDisplayFunction({ params: [], code: "1 & 2", bindings: {} }), { refused: { kind: "syntax", at: 2 } });
    // A citation outside the declaration: the declaration is the contract.
    assert.deepEqual(resolveDisplayFunction({ params: [], code: "y + 1", bindings: {} }), { refused: { kind: "syntax", at: 0 } });
    // A division by zero.
    assert.deepEqual(resolveDisplayFunction({ params: ["x"], code: "x / (x - x)", bindings: { x: 3 } }), { refused: { kind: "division" } });
    // An overflow past the finite numbers: refused, never an Infinity.
    const huge = "1" + "0".repeat(308);
    assert.deepEqual(resolveDisplayFunction({ params: [], code: `${huge} * 10`, bindings: {} }), { refused: { kind: "overflow" } });
    assert.deepEqual(resolveDisplayFunction({ params: [], code: `${huge} + ${huge}`, bindings: {} }), { refused: { kind: "overflow" } });
    // A grammar-valid literal past the finite numbers: an overflow,
    // not a syntax error (ADR-0112 decision 3).
    assert.deepEqual(resolveDisplayFunction({ params: [], code: "1" + "0".repeat(400), bindings: {} }), { refused: { kind: "overflow" } });
    // A code line past the parse bound: a syntax refusal at the
    // offending token - the chain is total, never a stack overflow.
    assert.deepEqual(resolveDisplayFunction({ params: [], code: "-".repeat(10000) + "1", bindings: {} }), { refused: { kind: "syntax", at: 100 } });
    assert.deepEqual(resolveDisplayFunction({ params: [], code: "(".repeat(10000) + "1" + ")".repeat(10000), bindings: {} }), { refused: { kind: "syntax", at: 100 } });
  });
});

/** Builds the synthetic lens whose glyph fields are display functions. */
function functionSpace(): Space {
  const fn = (params: string[], code: string) => ({ __fn: { params, code } });
  return makeSpace({ trees: {
    "view-scheme": { refines: [new LayerReference({ layer: asLayerName("record") })] },
    record: {},
    scheme: {
      specification: {
        node_type: {},
        text_type: {},
      },
    },
    lens: {
      refines: [new LayerReference({ layer: asLayerName("scheme") })],
      specification: {
        node_type: {
          refines: [new PathReference({ anchor: asLayerName("scheme"), path: asLayerPath(["specification", "node_type"]) })],
          display: {
            shape: "circle",
            // The radius is computed from the node's own demand.
            r: fn(["demand"], "demand * 4 + 10"),
            // The label is the node's count, stringified.
            label: fn(["count"], "count * 2"),
          },
        },
        text_type: {
          refines: [new PathReference({ anchor: asLayerName("scheme"), path: asLayerPath(["specification", "text_type"]) })],
          display: {
            shape: "ellipse",
            // The sin of the textual: fill is not arithmetic.
            fill: fn(["demand"], "demand"),
          },
        },
      },
    },
    model: {
      refines: [new LayerReference({ layer: asLayerName("scheme") })],
      nodes: {
        // The clean node: its radius is measured, its label stringified.
        uno: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "node_type"]) })],
          demand: 5,
          count: 6,
        },
        // No demand: the radius's function is refused, its parameter named.
        bare: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "node_type"]) })],
          count: 1,
        },
        // A textual field computed by arithmetic: refused, not-textual.
        tinted: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "text_type"]) })],
          demand: 2,
        },
      },
    },
    "function-course": {
      refines: [new LayerReference({ layer: asLayerName("view-scheme") })],
      model: new LayerReference({ layer: asLayerName("model") }),
      display: new LayerReference({ layer: asLayerName("lens") }),
      zoom: "aplati",
      positions: {
        uno: { x: 0, y: 0 },
        bare: { x: 100, y: 0 },
        tinted: { x: 200, y: 0 },
      },
    },
  } });
}

void describe("the per-node resolution in the drawing (item 52)", () => {
  void it("resolves the numeric fields and stringifies the labels, measured", () => {
    const drawing = viewDrawingOf({ space: functionSpace(), view: asLayerName("function-course") });
    assert.ok(drawing !== null);
    const uno = drawing.nodes.find((node) => node.key === "uno");
    assert.ok(uno !== undefined);
    // The canvas sees PLAIN values: r measured as demand * 4 + 10 = 30.
    assert.equal(uno.glyphs[0]?.shape, "circle");
    assert.equal((uno.glyphs[0] as { r?: number }).r, 30);
    // The label is the stringified count * 2 = 12.
    assert.equal(uno.label, "12");
    // The corpus of refusals stays empty for the clean node.
    assert.ok(!drawing.verdicts.some((verdict) => JSON.stringify(verdict).includes("uno")), `the clean node refuses nothing: ${JSON.stringify(drawing.verdicts)}`);
  });

  void it("states every refusal on the verdict channel, member by member", () => {
    const drawing = viewDrawingOf({ space: functionSpace(), view: asLayerName("function-course") });
    assert.ok(drawing !== null);
    const refused = drawing.verdicts.filter((verdict): verdict is Extract<ViewVerdict, { kind: "function-refused" }> => verdict.kind === "function-refused");
    // bare: the radius's demand is unresolved.
    const bare = refused.filter((verdict) => verdict.member === "bare");
    assert.deepEqual(
      bare.map((verdict) => [verdict.field, verdict.reason]),
      [["r", "unresolved-param"]],
    );
    // bare's label resolves (count is carried) - only the radius refuses.
    const bareNode = drawing.nodes.find((node) => node.key === "bare");
    assert.ok(bareNode !== undefined);
    assert.equal(bareNode.label, "2");
    // tinted: the fill is textual, the grammar numeric.
    const tinted = refused.filter((verdict) => verdict.member === "tinted");
    assert.deepEqual(
      tinted.map((verdict) => [verdict.field, verdict.reason]),
      [["fill", "not-textual"]],
    );
  });
});
