import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asOwnerNamespace, policeAssembly, stageLayerAddition, stageLayerEdition } from "../../server/services/staging.ts";
import type { StagingLogger, StagingOutcome, StagingVerdict } from "../../server/services/staging.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import { asLayerName } from "../../src/domain/identifiers.ts";
import { isUserFormalismName } from "../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";
import { LayerReference } from "../../src/domain/addresses.ts";
import type { RawTree } from "../../src/domain/addresses.ts";
import { Space } from "../../src/domain/space.ts";
import { dumpFingerprintOf } from "../../src/domain/versioning.ts";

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
        frozenFormalismNames: [],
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
        frozenFormalismNames: [],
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
        frozenFormalismNames: [],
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
        frozenFormalismNames: [],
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
        frozenFormalismNames: [],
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
        frozenFormalismNames: [],
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["built-in-occupied", "built-in-occupied"]);
      const layers = verdicts.map((verdict) => (verdict.code === "built-in-occupied" ? verdict.layer : ""));
      assert.deepEqual(layers, ["@alice/alpha", "@alice/record"]);
    });

    void it("refuses a claim on a frozen formalism's name with the formalism-frozen verdict (issue 36)", () => {
      const staging = stageLayerAddition({
        source: FRESH_SOURCE,
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: [],
        frozenFormalismNames: [formalism("@alice/my-layer")],
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["formalism-frozen"]);
      const frozen = verdicts[0];
      assert.ok(frozen !== undefined && frozen.code === "formalism-frozen");
      assert.equal(frozen.layer, "@alice/my-layer");
    });

    void it("keeps the frozen verdict beside the built-in one, in the source's order", () => {
      // One source claiming a signature name then a frozen name: the
      // verdicts speak both refusals, the freeze made read-only is
      // the same vocabulary the built-in signature always spoke
      // (issue 36, original #156).
      const staging = stageLayerAddition({
        source: [
          "layer @alice/alpha",
          "  specification",
          "    alpha",
          "      abstract answer",
          "layer @alice/my-layer",
          "  specification",
          "    my-layer",
          "      abstract answer",
          "",
        ].join("\n"),
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: syntheticSignature(["@alice/alpha"]),
        frozenFormalismNames: [formalism("@alice/my-layer")],
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["built-in-occupied", "formalism-frozen"]);
    });

    void it("refuses a source the grammar cannot parse through source-diagnostic verdicts", () => {
      const staging = stageLayerAddition({ source: "layer\n", ownerNamespace: OWNER_NAMESPACE, readonlyLayerNames: [], frozenFormalismNames: [] });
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
        frozenFormalismNames: [],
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
        frozenFormalismNames: [],
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["built-in-edited"]);
      const edited = verdicts[0];
      assert.ok(edited !== undefined && edited.code === "built-in-edited");
      assert.equal(edited.layer, "@alice/record");
    });

    void it("refuses an edition aimed at a frozen formalism with the formalism-frozen verdict (issue 36)", () => {
      // The fork is the way out (original #157): the protocol's
      // refusal names the freeze, never a bare 403.
      const staging = stageLayerEdition({
        name: formalism("@alice/my-layer"),
        source: FRESH_SOURCE,
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: [],
        frozenFormalismNames: [formalism("@alice/my-layer")],
      });
      const verdicts = refusedVerdicts(staging);
      assert.deepEqual(verdicts.map(verdictCode), ["formalism-frozen"]);
      const frozen = verdicts[0];
      assert.ok(frozen !== undefined && frozen.code === "formalism-frozen");
      assert.equal(frozen.layer, "@alice/my-layer");
    });

    void it("judges the edited source like an addition for a living formalism", () => {
      const staging = stageLayerEdition({
        name: formalism("@alice/my-layer"),
        source: FRESH_SOURCE,
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: syntheticSignature(["@alice/alpha"]),
        frozenFormalismNames: [],
      });
      assert.equal(staging.ok, true);
      const bareClaim = stageLayerEdition({
        name: formalism("@alice/my-layer"),
        source: "layer my-layer\n  specification\n    my-layer\n      abstract answer\n",
        ownerNamespace: OWNER_NAMESPACE,
        readonlyLayerNames: syntheticSignature(["@alice/alpha"]),
        frozenFormalismNames: [],
      });
      const verdicts = refusedVerdicts(bareClaim);
      assert.deepEqual(verdicts.map(verdictCode), ["namespace-refused"]);
    });
  });
});

// ---- the assembly verdicts (issue 34, ADR-0108 draft rules 3 to 5) --

/** The assembled spaces of the assembly tests, built the one legal way. */
function assemblySpace(trees: Record<string, RawTree>): Space {
  return new Space(trees);
}

/** A layer reference, pinned or bare, at the assembly boundary. */
function assemblyRef(layer: string, major: number | null = null): LayerReference {
  return new LayerReference({ layer: asLayerName(layer), major });
}

/** A collected logger, the DEBUG narration pinned below. */
function collectedLogger(events: Array<{ event: string; fields: Record<string, unknown> }>): StagingLogger {
  return (_level, event, fields) => { events.push({ event, fields }); };
}

void describe("policeAssembly (issue 34)", () => {
  void it("refuses the divergent-major diamond with a version-conflict verdict carrying both diamond paths", () => {
    const space = assemblySpace({
      c: { refines: [assemblyRef("a"), assemblyRef("b")] },
      a: { refines: [assemblyRef("f", 1)] },
      b: { refines: [assemblyRef("f", 2)] },
      f: {},
    });
    const verdicts = policeAssembly({ space, hostLayer: asLayerName("c"), certifiedFingerprints: {} });
    assert.deepEqual(verdicts, [
      {
        code: "version-conflict",
        formalism: "f",
        majors: [1, 2],
        paths: [
          ["c", "a", "f@1"],
          ["c", "b", "f@2"],
        ],
      },
    ]);
  });

  void it("refuses the major cycle with a major-cycle verdict carrying the label chain", () => {
    const space = assemblySpace({
      a: { refines: [assemblyRef("b", 2)] },
      b: { refines: [assemblyRef("a", 1)] },
    });
    const verdicts = policeAssembly({ space, hostLayer: asLayerName("a"), certifiedFingerprints: {} });
    assert.deepEqual(verdicts, [{ code: "major-cycle", path: ["b@2", "a@1", "b@2"] }]);
  });

  void it("drifts the dependency whose measured dump moved - the re-certification required, never silent", () => {
    const space = assemblySpace({
      host: { refines: [assemblyRef("dep")] },
      dep: { places: 2 },
    });
    const drifted = policeAssembly({
      space,
      hostLayer: asLayerName("host"),
      certifiedFingerprints: { dep: dumpFingerprintOf({ tree: { places: 1 } }) },
    });
    assert.equal(drifted.length, 1);
    // Justification: the length check above narrowed the list to its one verdict.
    const verdict = drifted[0] as { code: string; assembly: string; dependency: string; previousFingerprint: string; currentFingerprint: string };
    assert.equal(verdict.code, "drift");
    assert.equal(verdict.assembly, "host");
    assert.equal(verdict.dependency, "dep");
    assert.equal(verdict.previousFingerprint, dumpFingerprintOf({ tree: { places: 1 } }));
    assert.equal(verdict.currentFingerprint, dumpFingerprintOf({ tree: { places: 2 } }));
  });

  void it("answers no verdicts for a clean assembly - the empty list is the accept", () => {
    const space = assemblySpace({
      host: { refines: [assemblyRef("dep", 1)] },
      dep: { places: 1 },
    });
    const verdicts = policeAssembly({
      space,
      hostLayer: asLayerName("host"),
      certifiedFingerprints: { dep: dumpFingerprintOf({ tree: { places: 1 } }) },
    });
    assert.deepEqual(verdicts, []);
  });

  void it("narrates its sections through the DEBUG sink, enter and exit", () => {
    const space = assemblySpace({ host: {}, dep: {} });
    const events: Array<{ event: string; fields: Record<string, unknown> }> = [];
    policeAssembly({
      space,
      hostLayer: asLayerName("host"),
      certifiedFingerprints: { dep: "fp-a" },
      logger: collectedLogger(events),
    });
    assert.deepEqual(events.map((entry) => entry.event), ["staging.assembly.enter", "staging.assembly.exit"]);
    assert.deepEqual(events[0]?.fields, { host: "host", layerCount: 2, certifiedCount: 1 });
    assert.deepEqual(events[1]?.fields, { host: "host", verdictCount: 0 });
  });
});
