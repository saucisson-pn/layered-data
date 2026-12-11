import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stageLayerAddition, stageLayerEdition } from "../../server/services/staging.ts";
import type { StagingVerdict } from "../../server/services/staging.ts";
import { layerName } from "../../server/models/layers.ts";
import type { LayerName } from "../../server/models/layers.ts";

// Anchor tests of the staging and edition protocol (issue 29, rebuilt
// from the original ADR-0103): the built-in signature travels as an
// explicit required parameter, the addition refuses every claimed
// built-in name (built-in-occupied, one verdict per claim), the
// edition refuses a built-in target before anything is judged
// (built-in-edited), and a source the grammar cannot parse is refused
// through source-diagnostic verdicts carrying the kernel facts -
// never an exception, never a silent pass.

/** The built-in signature of the tests: two names the protocol refuses to touch. */
const READONLY_LAYER_NAMES: readonly LayerName[] = ["alpha", "record"].map(layerName);

/** A source block that writes exactly one well-formed layer. */
const FRESH_SOURCE = "layer my-layer\n  specification\n    my-layer\n      abstract answer\n";

/** The wire shape of one verdict, for the payload pins below. */
function verdictCode(verdict: StagingVerdict): string {
  return verdict.code;
}

void describe("the staging and edition protocol (issue 29)", () => {
  void describe("stageLayerAddition", () => {
    void it("accepts a fresh source and returns its claimed names", () => {
      const staging = stageLayerAddition({ source: FRESH_SOURCE, readonlyLayerNames: READONLY_LAYER_NAMES });
      assert.equal(staging.ok, true);
      // Justification: the ok check above narrowed the outcome.
      assert.deepEqual((staging as { claimedNames: readonly string[] }).claimedNames, ["my-layer"]);
    });

    void it("refuses a claimed built-in name with one built-in-occupied verdict per claim", () => {
      const staging = stageLayerAddition({
        source: "layer alpha\n  specification\n    alpha\n      abstract answer\n",
        readonlyLayerNames: READONLY_LAYER_NAMES,
      });
      assert.equal(staging.ok, false);
      // Justification: the ok check above narrowed the outcome.
      const verdicts = (staging as { verdicts: readonly StagingVerdict[] }).verdicts;
      assert.deepEqual(verdicts.map(verdictCode), ["built-in-occupied"]);
      const occupied = verdicts[0];
      assert.ok(occupied !== undefined && occupied.code === "built-in-occupied");
      assert.equal(occupied.layer, "alpha");
    });

    void it("refuses several claimed built-in names in the source's order", () => {
      const staging = stageLayerAddition({
        source: [
          "layer alpha",
          "  specification",
          "    alpha",
          "      abstract answer",
          "layer record",
          "  specification",
          "    record",
          "      abstract answer",
          "",
        ].join("\n"),
        readonlyLayerNames: READONLY_LAYER_NAMES,
      });
      assert.equal(staging.ok, false);
      // Justification: the ok check above narrowed the outcome.
      const verdicts = (staging as { verdicts: readonly StagingVerdict[] }).verdicts;
      assert.deepEqual(verdicts.map(verdictCode), ["built-in-occupied", "built-in-occupied"]);
      const layers = verdicts.map((verdict) => (verdict.code === "built-in-occupied" ? verdict.layer : ""));
      assert.deepEqual(layers, ["alpha", "record"]);
    });

    void it("refuses a source the grammar cannot parse through source-diagnostic verdicts", () => {
      const staging = stageLayerAddition({ source: "layer\n", readonlyLayerNames: READONLY_LAYER_NAMES });
      assert.equal(staging.ok, false);
      // Justification: the ok check above narrowed the outcome.
      const verdicts = (staging as { verdicts: readonly StagingVerdict[] }).verdicts;
      assert.ok(verdicts.length > 0);
      for (const verdict of verdicts) {
        assert.equal(verdict.code, "source-diagnostic");
      }
      const first = verdicts[0];
      assert.ok(first !== undefined && first.code === "source-diagnostic");
      assert.ok(first.diagnostic.code.length > 0);
    });

    void it("accepts a fresh claim even when the signature names other layers", () => {
      // The boundary stays honest (original ADR-0103 decision 5):
      // refining or merely coexisting with the built-ins is welcome;
      // only claiming their names is refused.
      const staging = stageLayerAddition({ source: FRESH_SOURCE, readonlyLayerNames: [] });
      assert.equal(staging.ok, true);
    });
  });

  void describe("stageLayerEdition", () => {
    void it("refuses an edition aimed at a built-in layer before anything else", () => {
      const staging = stageLayerEdition({
        name: layerName("record"),
        source: FRESH_SOURCE,
        readonlyLayerNames: READONLY_LAYER_NAMES,
      });
      assert.equal(staging.ok, false);
      // Justification: the ok check above narrowed the outcome.
      const verdicts = (staging as { verdicts: readonly StagingVerdict[] }).verdicts;
      assert.deepEqual(verdicts.map(verdictCode), ["built-in-edited"]);
      const edited = verdicts[0];
      assert.ok(edited !== undefined && edited.code === "built-in-edited");
      assert.equal(edited.layer, "record");
    });

    void it("judges the edited source like an addition for a living layer", () => {
      const staging = stageLayerEdition({
        name: layerName("my-layer"),
        source: FRESH_SOURCE,
        readonlyLayerNames: READONLY_LAYER_NAMES,
      });
      assert.equal(staging.ok, true);
      const refused = stageLayerEdition({
        name: layerName("my-layer"),
        source: "layer alpha\n  specification\n    alpha\n      abstract answer\n",
        readonlyLayerNames: READONLY_LAYER_NAMES,
      });
      assert.equal(refused.ok, false);
    });
  });
});
