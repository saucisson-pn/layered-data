import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asOwnerNamespace, stageLayerAddition, stageLayerEdition } from "../../server/services/staging.ts";
import type { StagingOutcome, StagingVerdict } from "../../server/services/staging.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import { asLayerName } from "../../src/domain/identifiers.ts";
import { isUserFormalismName } from "../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";

// Anchor tests of the staging and edition protocol (issues 29 and
// 30, rebuilt from the original ADR-0103 and ADR-0106): the built-in
// signature travels as an explicit required parameter, the addition
// refuses every claimed built-in name (built-in-occupied, one verdict
// per claim), the edition refuses a built-in target before anything
// is judged (built-in-edited), a source the grammar cannot parse is
// refused through source-diagnostic verdicts carrying the kernel
// facts - never an exception, never a silent pass - and, since
// ADR-0106, every claim must live inside the caller's namespace
// (`@owner/name`): a bare claim or a claim on another owner's
// namespace is a namespace-refused verdict, the guard that ends
// built-in shadowing structurally (original issue #144).

/** The owner namespace of the tests, branded at the staging boundary. */
const OWNER_NAMESPACE = asOwnerNamespace("alice");

/** Brands the synthetic built-in signature entries used below. */
function syntheticSignature(names: readonly string[]): readonly LayerName[] {
  return names.map(asLayerName);
}

/** Brands a @owner/name literal the way the door brands the wire value. */
function formalism(value: string): FormalismName {
  assert.ok(isUserFormalismName(value), value);
  return value;
}

/** A source block that writes exactly one well-formed namespaced layer. */
const FRESH_SOURCE = "layer @alice/my-layer\n  specification\n    my-layer\n      abstract answer\n";

/** The wire shape of one verdict, for the payload pins below. */
function verdictCode(verdict: StagingVerdict): string {
  return verdict.code;
}

/** Reads the verdicts out of a refused outcome. */
function refusedVerdicts(staging: StagingOutcome): readonly StagingVerdict[] {
  assert.equal(staging.ok, false);
  // Justification: the ok check above narrowed the outcome.
  return (staging as { verdicts: readonly StagingVerdict[] }).verdicts;
}

void describe("the staging and edition protocol (issues 29 and 30)", () => {
  void describe("stageLayerAddition", () => {
    void it("accepts a fresh namespaced source and returns its claimed names", () => {
      const staging = stageLayerAddition({
        source: FRESH_SOURCE,
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: [],
      });
      assert.equal(staging.ok, true);
      // Justification: the ok check above narrowed the outcome.
      assert.deepEqual((staging as { claimedNames: readonly string[] }).claimedNames, ["@alice/my-layer"]);
    });

    void it("accepts several claims of the same namespace in the source's order", () => {
      const staging = stageLayerAddition({
        source: [
          "layer @alice/first",
          "  specification",
          "    first",
          "      abstract answer",
          "layer @alice/second",
          "  specification",
          "    second",
          "      abstract answer",
          "",
        ].join("\n"),
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: [],
      });
      assert.equal(staging.ok, true);
      // Justification: the ok check above narrowed the outcome.
      assert.deepEqual((staging as { claimedNames: readonly string[] }).claimedNames, [
        "@alice/first",
        "@alice/second",
      ]);
    });

    void it("refuses a bare claim with a namespace-refused verdict", () => {
      const staging = stageLayerAddition({
        source: "layer my-layer\n  specification\n    my-layer\n      abstract answer\n",
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: [],
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["namespace-refused"]);
      const refused = verdicts[0];
      assert.ok(refused !== undefined && refused.code === "namespace-refused");
      assert.equal(refused.layer, "my-layer");
      assert.equal(refused.owner, "alice");
    });

    void it("refuses a claim on another owner's namespace the same way", () => {
      const staging = stageLayerAddition({
        source: "layer @bob/their-layer\n  specification\n    their-layer\n      abstract answer\n",
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: [],
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["namespace-refused"]);
      const refused = verdicts[0];
      assert.ok(refused !== undefined && refused.code === "namespace-refused");
      assert.equal(refused.layer, "@bob/their-layer");
      assert.equal(refused.owner, "alice");
    });

    void it("refuses a claimed signature name with one built-in-occupied verdict per claim", () => {
      // The signature is synthetic on purpose: after ADR-0106 a
      // built-in is bare and a claim is namespaced, so the two can
      // never be equal through the wired door. The protocol still
      // refuses the signature (defense in depth, original ADR-0103
      // decision 4) and this pin keeps that refusal honest.
      const staging = stageLayerAddition({
        source: "layer @alice/alpha\n  specification\n    alpha\n      abstract answer\n",
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: syntheticSignature(["@alice/alpha", "@alice/record"]),
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["built-in-occupied"]);
      const occupied = verdicts[0];
      assert.ok(occupied !== undefined && occupied.code === "built-in-occupied");
      assert.equal(occupied.layer, "@alice/alpha");
    });

    void it("refuses several claimed signature names in the source's order", () => {
      const staging = stageLayerAddition({
        source: [
          "layer @alice/alpha",
          "  specification",
          "    alpha",
          "      abstract answer",
          "layer @alice/record",
          "  specification",
          "    record",
          "      abstract answer",
          "",
        ].join("\n"),
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: syntheticSignature(["@alice/alpha", "@alice/record"]),
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["built-in-occupied", "built-in-occupied"]);
      const layers = verdicts.map((verdict) => (verdict.code === "built-in-occupied" ? verdict.layer : ""));
      assert.deepEqual(layers, ["@alice/alpha", "@alice/record"]);
    });

    void it("refuses a source the grammar cannot parse through source-diagnostic verdicts", () => {
      const staging = stageLayerAddition({ source: "layer\n", ownerNamespace: OWNER_NAMESPACE, readonlyLayerNames: [] });
      const verdicts = refusedVerdicts(staging);
      assert.ok(verdicts.length > 0);
      for (const verdict of verdicts) {
        assert.equal(verdict.code, "source-diagnostic");
      }
      const first = verdicts[0];
      assert.ok(first !== undefined && first.code === "source-diagnostic");
      assert.ok(first.diagnostic.code.length > 0);
    });

    void it("accepts a fresh claim even when the signature names other formalisms", () => {
      // The boundary stays honest (original ADR-0103 decision 5):
      // refining or merely coexisting with the protected names is
      // welcome; only claiming their names is refused.
      const staging = stageLayerAddition({
        source: FRESH_SOURCE,
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: syntheticSignature(["@alice/alpha"]),
      });
      assert.equal(staging.ok, true);
    });
  });

  void describe("stageLayerEdition", () => {
    void it("refuses an edition aimed at a signature name before anything else", () => {
      // Synthetic signature again: the verdict stays wired even
      // though the bare built-in space is no longer reachable from
      // the namespaced user space.
      const staging = stageLayerEdition({
        name: formalism("@alice/record"),
        source: FRESH_SOURCE,
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: syntheticSignature(["@alice/record"]),
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["built-in-edited"]);
      const edited = verdicts[0];
      assert.ok(edited !== undefined && edited.code === "built-in-edited");
      assert.equal(edited.layer, "@alice/record");
    });

    void it("judges the edited source like an addition for a living formalism", () => {
      const staging = stageLayerEdition({
        name: formalism("@alice/my-layer"),
        source: FRESH_SOURCE,
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: syntheticSignature(["@alice/alpha"]),
      });
      assert.equal(staging.ok, true);
      const bareClaim = stageLayerEdition({
        name: formalism("@alice/my-layer"),
        source: "layer my-layer\n  specification\n    my-layer\n      abstract answer\n",
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: syntheticSignature(["@alice/alpha"]),
      });
      const verdicts = refusedVerdicts(bareClaim);
      assert.deepEqual(verdicts.map(verdictCode), ["namespace-refused"]);
    });
  });
});
