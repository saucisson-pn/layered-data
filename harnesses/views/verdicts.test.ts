import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LayerReference, PathReference } from "../../src/domain/addresses.ts";
import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import { makeSpace } from "../../src/domain/space.ts";
import type { Space } from "../../src/domain/space.ts";
import { viewDrawingOf } from "../../src/models/viewDrawing.ts";
import type { ViewVerdict } from "../../src/models/viewDrawing.ts";
import { viewInventoryOf } from "../../src/models/viewInventory.ts";
import { corpusSpace } from "./corpusSpace.ts";

// Anchor tests of the explicit verdicts (item 51, original #287,
// finding #335): the chain is TOTAL - it never throws, and what the
// kernel drops or the drawing cannot resolve is STATED as data. The
// corpus's own views are measured first (the healthy bound ones draw
// verdict-free, the family viewpoint says its unbound state, and
// proof-sins - the proof corpus's committed sinner of item 53 - is
// the living witness whose verdicts the proof harness pins), then a
// synthetic view deliberately commits every drawing sin - an unknown
// shape, a missing position, a dangling edge, an unresolved label -
// and every one of them comes back as its own verdict, never as a
// silence and never as a raw domain error. The one NON-verdict is
// pinned too: a member no entry dresses is the corpus's legal
// degradation, not a sin.

void describe("the corpus's own verdicts (item 51)", () => {
  const space = corpusSpace();

  void it("the five healthy bound views draw verdict-free - the measured health of the corpus", () => {
    for (const entry of viewInventoryOf({ space })) {
      const drawing = viewDrawingOf({ space, view: entry.name });
      assert.ok(drawing !== null, `the view ${entry.name} must draw`);
      if (entry.name === "petrinet-view") {
        continue;
      }
      // proof-sins is the corpus's committed WITNESS of the verdict
      // channel (item 53): a view that sins on purpose, its verdicts
      // pinned by the proof harness. Every OTHER bound view draws
      // verdict-free - that is the corpus's health, measured.
      if (entry.name === "proof-sins") {
        continue;
      }
      assert.deepEqual(drawing.verdicts, [], `the view ${entry.name} is expected to draw verdict-free, got ${JSON.stringify(drawing.verdicts)}`);
    }
  });

  void it("the family viewpoint says its unbound state - explicit, never a silence", () => {
    const drawing = viewDrawingOf({ space, view: asLayerName("petrinet-view") });
    assert.ok(drawing !== null);
    const kinds = drawing.verdicts.map((verdict) => verdict.kind);
    assert.deepEqual(kinds, ["unbound-view"]);
  });
});

/** Builds the deliberately sinful view: every verdict kind committed at once. */
function sinfulSpace(): Space {
  return makeSpace({ trees: {
    "view-scheme": { refines: [new LayerReference({ layer: asLayerName("record") })] },
    record: {},
    scheme: {
      specification: {
        node_type: {},
        flow_type: {},
        broken_type: {},
      },
    },
    lens: {
      refines: [new LayerReference({ layer: asLayerName("scheme") })],
      specification: {
        node_type: {
          refines: [new PathReference({ anchor: asLayerName("scheme"), path: asLayerPath(["specification", "node_type"]) })],
          display: { shape: "circle", r: 10, label: "nickname" },
        },
        flow_type: {
          refines: [new PathReference({ anchor: asLayerName("scheme"), path: asLayerPath(["specification", "flow_type"]) })],
          display: { shape: "line", arrow: "plain", label: "nickname" },
        },
        broken_type: {
          refines: [new PathReference({ anchor: asLayerName("scheme"), path: asLayerPath(["specification", "broken_type"]) })],
          // The sin of vocabulary: a shape the kernel drops.
          display: { shape: "hexagon", fill: "#ffffff" },
        },
      },
    },
    model: {
      refines: [new LayerReference({ layer: asLayerName("scheme") })],
      nodes: {
        // The clean node: dressed, positioned, labeled.
        uno: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "node_type"]) })],
          nickname: "the-one",
        },
        // The sin of labels: the lens declares "nickname", the node
        // carries none - and no position either, two sins at once.
        adrift: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "node_type"]) })],
        },
        // The legal degradation: broken_type's display is the dropped
        // hexagon, so NOTHING dresses this member - not drawn, and
        // that is NOT a verdict (the corpus's own law).
        lone: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "broken_type"]) })],
        },
      },
      flows: {
        // The sin of ends: the source is no address at all - the
        // edge dangles from its own source.
        lost: {
          refines: [new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["specification", "flow_type"]) })],
          source: "nowhere",
          target: new PathReference({ anchor: asLayerName("model"), path: asLayerPath(["nodes", "uno"]) }),
        },
      },
    },
    "sinful-course": {
      refines: [new LayerReference({ layer: asLayerName("view-scheme") })],
      model: new LayerReference({ layer: asLayerName("model") }),
      display: new LayerReference({ layer: asLayerName("lens") }),
      zoom: "aplati",
      positions: {
        uno: { x: 0, y: 0 },
      },
    },
  } });
}

void describe("the verdict kinds on a deliberately sinful view (item 51)", () => {
  void it("states every sin as its own verdict, never a silence, never a throw", () => {
    const drawing = viewDrawingOf({ space: sinfulSpace(), view: asLayerName("sinful-course") });
    assert.ok(drawing !== null);
    // The chain never threw: the drawing came back, with its sins
    // stated as data.
    const kinds = drawing.verdicts.map((verdict) => verdict.kind).sort();
    // Five sins measured: the lens's hexagon, the adrift node's
    // missing position, the adrift node's unresolved nickname - and
    // the EDGE's too (its flow type declares the same label), and
    // the lost flow's dangling source.
    assert.deepEqual(kinds, ["dangling-edge", "label-unresolved", "label-unresolved", "missing-position", "unknown-shape"], `the measured sins: ${JSON.stringify(drawing.verdicts)}`);
    // Each verdict says its subject.
    const dangling = drawing.verdicts.find((verdict): verdict is Extract<ViewVerdict, { kind: "dangling-edge" }> => verdict.kind === "dangling-edge");
    assert.ok(dangling !== undefined);
    assert.equal(dangling.member, "lost");
    assert.equal(dangling.end, "source");
    const missing = drawing.verdicts.find((verdict): verdict is Extract<ViewVerdict, { kind: "missing-position" }> => verdict.kind === "missing-position");
    assert.ok(missing !== undefined);
    assert.equal(missing.member, "adrift");
    // The declared label names BOTH the node and the edge - each
    // unresolved field is stated, member by member.
    const unresolvedMembers = drawing.verdicts.filter((verdict): verdict is Extract<ViewVerdict, { kind: "label-unresolved" }> => verdict.kind === "label-unresolved").map((verdict) => verdict.member).sort();
    assert.deepEqual(unresolvedMembers, ["adrift", "lost"]);
    for (const verdict of drawing.verdicts) {
      if (verdict.kind === "label-unresolved") {
        assert.equal(verdict.field, "nickname");
      }
    }
    const unknown = drawing.verdicts.find((verdict): verdict is Extract<ViewVerdict, { kind: "unknown-shape" }> => verdict.kind === "unknown-shape");
    assert.ok(unknown !== undefined);
    assert.equal(unknown.shape, "hexagon");
    assert.equal(unknown.lens, "lens");
  });

  void it("pins the one NON-verdict: the legal degradation is not a sin", () => {
    const drawing = viewDrawingOf({ space: sinfulSpace(), view: asLayerName("sinful-course") });
    assert.ok(drawing !== null);
    // "lone" is dressed by no entry (its type's display was the
    // dropped hexagon): not drawn, and NO verdict names it - the
    // corpus's own law, measured as what it is.
    assert.ok(!drawing.nodes.some((node) => node.key === "lone"));
    assert.ok(!drawing.verdicts.some((verdict) => JSON.stringify(verdict).includes("lone")), `the degradation is legal, never a verdict: ${JSON.stringify(drawing.verdicts)}`);
    // The unknown-shape verdict names the LENS's template, not the
    // degraded member.
    for (const verdict of drawing.verdicts) {
      if (verdict.kind === "unknown-shape") {
        assert.deepEqual(verdict.path, ["specification", "broken_type"]);
      }
    }
  });
});
