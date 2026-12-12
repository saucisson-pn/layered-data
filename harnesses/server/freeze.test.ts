import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { asLayerName } from "../../src/domain/identifiers.ts";
import { asFormalismName } from "../../src/domain/formalismNames.ts";
import { publishLayer, setLayerVisibility } from "../../server/services/writes.ts";
import {
  assembleFormalismSpace,
  forkFormalism,
  freezeFormalism,
  frozenFormalismNamesOf,
  stampBuiltinCorpus,
} from "../../server/services/freeze.ts";
import { certifiedFingerprintsOf, resolveBareName } from "../../server/services/versioning.ts";
import { FORMALISM_VERSIONS_NAMESPACE } from "../../server/models/formalismVersions.ts";
import { parseSharedLayerRecord, sharedLayerStoreKey } from "../../server/models/sharedLayers.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import { splitUserFormalismName, userFormalismName } from "../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";

// Anchor tests of the freeze and the fork (issue 36, original #155
// to #157): the freeze is the only writer of the formalism-version
// records - it polices the assembly first (a verdict never becomes a
// stamp), classifies the diff through the real classifier (the level
// is computed, never declared), stamps the next semver (1.0.0 for a
// first freeze), measures the certified dump's fingerprint and moves
// the live record to the read-only frozen status. The fork is the way
// out: it reopens the frozen record as the draft of its next version
// carrying source and visibility forward, while the frozen version
// stays immutable forever. All over a real in-memory StateStore, the
// same contract the durable store implements.

/** The fixed instants of the store writes, so records are comparable. */
const NOW = "2026-12-12T15:00:00.000Z";
const LATER = "2026-12-12T16:00:00.000Z";

/** The built-in signature of the tests, synthetic where namespaced. */
const READONLY_LAYER_NAMES: readonly LayerName[] = [asLayerName("alpha"), asLayerName("record")];

const NOOP_LOGGER: (level: "DEBUG", event: string, fields: Record<string, unknown>) => void = () => {};

/** The formalism names of the tests, composed the one legal way. */
const ALICE_LAYER = userFormalismName({ owner: "alice", layer: "my-layer" });
const ALICE_HOST = userFormalismName({ owner: "alice", layer: "host-formalism" });

/**
 * A source block that writes exactly one well-formed layer, the same
 * shape the write acts' tests write.
 */
function layerSource(formalismName: string): string {
  const segments = splitUserFormalismName(formalismName);
  const member = segments === null ? formalismName : segments.layer;
  return `layer ${formalismName}\n  specification\n    ${member}\n      abstract answer\n`;
}

/** Publishes one of alice's formalisms, the claim the freeze builds on. */
async function publishAliceFormalism(options: {
  readonly store: ReturnType<typeof createMemoryStore>;
  readonly name: FormalismName;
  readonly source: string;
}): Promise<void> {
  const outcome = await publishLayer({
    store: options.store,
    name: options.name,
    source: options.source,
    ownerSubject: "alice",
    now: NOW,
    readonlyLayerNames: READONLY_LAYER_NAMES,
    logger: NOOP_LOGGER,
  });
  assert.equal(outcome.outcome, "written");
}

/** Freezes one of alice's formalisms over the empty corpus of these tests. */
async function freezeAliceFormalism(options: {
  readonly store: ReturnType<typeof createMemoryStore>;
  readonly name: FormalismName;
  readonly now?: string;
  readonly ownerSubject?: string;
}) {
  return freezeFormalism({
    store: options.store,
    name: options.name,
    ownerSubject: options.ownerSubject ?? "alice",
    now: options.now ?? LATER,
    readonlyLayerNames: READONLY_LAYER_NAMES,
    builtinLayerSources: [],
    logger: NOOP_LOGGER,
  });
}

/** Forks one of alice's formalisms, the freeze's way out. */
async function forkAliceFormalism(options: {
  readonly store: ReturnType<typeof createMemoryStore>;
  readonly name: FormalismName;
  readonly now?: string;
  readonly ownerSubject?: string;
}) {
  return forkFormalism({
    store: options.store,
    name: options.name,
    ownerSubject: options.ownerSubject ?? "alice",
    now: options.now ?? LATER,
    readonlyLayerNames: READONLY_LAYER_NAMES,
    logger: NOOP_LOGGER,
  });
}

/** Reads the live shared-layer record straight from the store. */
async function liveRecord(options: {
  readonly store: ReturnType<typeof createMemoryStore>;
  readonly name: FormalismName;
}) {
  const raw = await options.store.get(sharedLayerStoreKey(options.name));
  assert.ok(raw !== undefined);
  return parseSharedLayerRecord(raw);
}

void describe("the freeze and the fork (issue 36)", () => {
  void describe("freezeFormalism", () => {
    void it("stamps 1.0.0 on the first freeze - the level is null, the fingerprint measured, the record frozen", async () => {
      const store = createMemoryStore();
      const source = layerSource("@alice/my-layer");
      await publishAliceFormalism({ store, name: ALICE_LAYER, source });
      const outcome = await freezeAliceFormalism({ store, name: ALICE_LAYER });
      assert.equal(outcome.outcome, "frozen");
      // Justification: the outcome check above narrowed the union.
      const frozen = outcome as { level: unknown; version: { semver: string; status: string; source: string; dumpFingerprint: string }; record: { status: string; visibility: string } };
      // The first freeze has no previous version to classify against.
      assert.equal(frozen.level, null);
      assert.equal(frozen.version.semver, "1.0.0");
      assert.equal(frozen.version.status, "frozen");
      assert.equal(frozen.version.source, source);
      assert.ok(typeof frozen.version.dumpFingerprint === "string" && frozen.version.dumpFingerprint.length > 0);
      assert.equal(frozen.record.status, "frozen");
      // A fresh claim is born private and the freeze never moves visibility.
      assert.equal(frozen.record.visibility, "private");
      const resolved = await resolveBareName({ store, name: ALICE_LAYER });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "1.0.0");
      assert.deepEqual(await frozenFormalismNamesOf({ store }), [ALICE_LAYER]);
    });

    void it("refuses an unclaimed formalism and stamps nothing", async () => {
      const store = createMemoryStore();
      const outcome = await freezeAliceFormalism({ store, name: ALICE_LAYER });
      assert.equal(outcome.outcome, "unclaimed");
      assert.deepEqual(await store.keys(FORMALISM_VERSIONS_NAMESPACE), []);
    });

    void it("refuses another account's formalism, naming the owner", async () => {
      const store = createMemoryStore();
      await publishAliceFormalism({ store, name: ALICE_LAYER, source: layerSource("@alice/my-layer") });
      const outcome = await freezeAliceFormalism({ store, name: ALICE_LAYER, ownerSubject: "bob" });
      assert.equal(outcome.outcome, "owned-by-another");
      // Justification: the outcome check above narrowed the union.
      assert.equal((outcome as { ownerSubject: string }).ownerSubject, "alice");
      assert.deepEqual(await store.keys(FORMALISM_VERSIONS_NAMESPACE), []);
    });

    void it("refuses a formalism already frozen with the protocol's own verdict - the fork is the way out", async () => {
      const store = createMemoryStore();
      await publishAliceFormalism({ store, name: ALICE_LAYER, source: layerSource("@alice/my-layer") });
      assert.equal((await freezeAliceFormalism({ store, name: ALICE_LAYER })).outcome, "frozen");
      const outcome = await freezeAliceFormalism({ store, name: ALICE_LAYER, now: "2026-12-12T17:00:00.000Z" });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string; layer?: string }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["formalism-frozen"]);
      assert.equal(verdicts[0]?.layer, ALICE_LAYER);
      // The double freeze stamped nothing: one version record, not two.
      assert.equal((await store.keys(FORMALISM_VERSIONS_NAMESPACE)).length, 1);
    });

    void it("refuses a draft whose assembly carries a divergent pin - the verdicts travel, nothing is stamped", async () => {
      const store = createMemoryStore();
      const source =
        "layer @alice/host-formalism refines @shared@1 then @shared@2\n  specification\n    host-formalism\n      abstract answer\n";
      await publishAliceFormalism({ store, name: ALICE_HOST, source });
      const outcome = await freezeAliceFormalism({ store, name: ALICE_HOST });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string; formalism?: string; majors?: readonly number[] }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["version-conflict"]);
      assert.equal(verdicts[0]?.formalism, "shared");
      assert.deepEqual(verdicts[0]?.majors, [1, 2]);
      assert.deepEqual(await store.keys(FORMALISM_VERSIONS_NAMESPACE), []);
      // The refused freeze left the live record a draft.
      assert.equal((await liveRecord({ store, name: ALICE_HOST })).status, "draft");
    });

    void it("classifies the edited draft against the last frozen version - a pure addition is MINOR, stamped 1.1.0", async () => {
      const store = createMemoryStore();
      const firstSource = layerSource("@alice/my-layer");
      await publishAliceFormalism({ store, name: ALICE_LAYER, source: firstSource });
      assert.equal((await freezeAliceFormalism({ store, name: ALICE_LAYER })).outcome, "frozen");
      // The fork reopens the record, the owner edits the draft.
      assert.equal((await forkAliceFormalism({ store, name: ALICE_LAYER, now: "2026-12-12T16:30:00.000Z" })).outcome, "forked");
      const editedSource = layerSource("@alice/my-layer") + "      abstract bonus\n";
      await publishAliceFormalism({ store, name: ALICE_LAYER, source: editedSource });
      const outcome = await freezeAliceFormalism({ store, name: ALICE_LAYER, now: "2026-12-12T17:00:00.000Z" });
      assert.equal(outcome.outcome, "frozen");
      // Justification: the outcome check above narrowed the union.
      const frozen = outcome as { level: unknown; version: { semver: string; source: string } };
      // The classifier judged the pure addition, not the author.
      assert.equal(frozen.level, "MINOR");
      assert.equal(frozen.version.semver, "1.1.0");
      assert.equal(frozen.version.source, editedSource);
      // Both versions are stamped; the append-only history is the oracle.
      assert.equal((await store.keys(FORMALISM_VERSIONS_NAMESPACE)).length, 2);
    });
  });

  void describe("forkFormalism", () => {
    void it("reopens a frozen formalism as the draft of its next version, carrying source and visibility forward", async () => {
      const store = createMemoryStore();
      const source = layerSource("@alice/my-layer");
      await publishAliceFormalism({ store, name: ALICE_LAYER, source });
      await freezeAliceFormalism({ store, name: ALICE_LAYER });
      const shared = await setLayerVisibility({
        store,
        name: ALICE_LAYER,
        ownerSubject: "alice",
        visibility: "public",
        now: LATER,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(shared.outcome, "updated");
      const outcome = await forkAliceFormalism({ store, name: ALICE_LAYER, now: "2026-12-12T18:00:00.000Z" });
      assert.equal(outcome.outcome, "forked");
      // Justification: the outcome check above narrowed the union.
      const forked = (outcome as { record: { status: string; visibility: string; source: string; updatedAt: string } }).record;
      assert.equal(forked.status, "draft");
      // The fork never rewrites and never un-shares.
      assert.equal(forked.visibility, "public");
      assert.equal(forked.source, source);
      assert.equal(forked.updatedAt, "2026-12-12T18:00:00.000Z");
      // The frozen version stays immutable and refinable forever.
      const resolved = await resolveBareName({ store, name: ALICE_LAYER });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "1.0.0");
      assert.deepEqual(await frozenFormalismNamesOf({ store }), []);
    });

    void it("refuses a fork aimed at a draft - a draft is already the working copy", async () => {
      const store = createMemoryStore();
      await publishAliceFormalism({ store, name: ALICE_LAYER, source: layerSource("@alice/my-layer") });
      const outcome = await forkAliceFormalism({ store, name: ALICE_LAYER });
      assert.equal(outcome.outcome, "not-frozen");
    });

    void it("refuses an unclaimed formalism and refuses another account's formalism", async () => {
      const store = createMemoryStore();
      assert.equal((await forkAliceFormalism({ store, name: ALICE_LAYER })).outcome, "unclaimed");
      await publishAliceFormalism({ store, name: ALICE_LAYER, source: layerSource("@alice/my-layer") });
      await freezeAliceFormalism({ store, name: ALICE_LAYER });
      const foreign = await forkAliceFormalism({ store, name: ALICE_LAYER, ownerSubject: "bob" });
      assert.equal(foreign.outcome, "owned-by-another");
      assert.equal((foreign as { ownerSubject: string }).ownerSubject, "alice");
    });
  });

  void describe("frozenFormalismNamesOf", () => {
    void it("answers nothing on an empty store - the signature is empty until a freeze speaks", async () => {
      const store = createMemoryStore();
      assert.deepEqual(await frozenFormalismNamesOf({ store }), []);
    });
  });

  void describe("stampBuiltinCorpus (issue 37)", () => {
    /** Two built-in sources of the tests, the catalog's shape. */
    const ALPHA_SOURCE = "layer alpha\n  specification\n    alpha\n      abstract answer\n";
    const BETA_SOURCE = "layer beta\n  specification\n    beta\n      abstract answer\n";

    void it("stamps 1.0.0 per built-in with measured fingerprints - the kernel becomes frozen formalisms", async () => {
      const store = createMemoryStore();
      const stamped = await stampBuiltinCorpus({
        store,
        builtinLayerSources: [
          { name: asLayerName("alpha"), source: ALPHA_SOURCE },
          { name: asLayerName("beta"), source: BETA_SOURCE },
        ],
        now: LATER,
        logger: NOOP_LOGGER,
      });
      assert.equal(stamped.length, 2);
      assert.deepEqual(stamped.map((record) => record.name), ["alpha", "beta"]);
      for (const record of stamped) {
        assert.equal(record.semver, "1.0.0");
        assert.equal(record.status, "frozen");
        assert.ok(record.dumpFingerprint !== null && record.dumpFingerprint.length > 0);
      }
      // One resolution, one version store: the bare name resolves.
      const resolved = await resolveBareName({ store, name: asLayerName("alpha") });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "1.0.0");
      // The certified fingerprint the drift verdicts compare against.
      const certified = await certifiedFingerprintsOf({ store, names: [asFormalismName("alpha"), asFormalismName("beta")] });
      assert.ok(certified[asFormalismName("alpha")] !== undefined);
      assert.ok(certified[asFormalismName("beta")] !== undefined);
    });

    void it("writes nothing on an unchanged corpus - the boot stamp is idempotent", async () => {
      const store = createMemoryStore();
      const sources = [
        { name: asLayerName("alpha"), source: ALPHA_SOURCE },
        { name: asLayerName("beta"), source: BETA_SOURCE },
      ];
      const first = await stampBuiltinCorpus({ store, builtinLayerSources: sources, now: LATER, logger: NOOP_LOGGER });
      assert.equal(first.length, 2);
      assert.equal((await store.keys(FORMALISM_VERSIONS_NAMESPACE)).length, 2);
      const second = await stampBuiltinCorpus({ store, builtinLayerSources: sources, now: "2026-12-12T19:00:00.000Z", logger: NOOP_LOGGER });
      assert.deepEqual(second, []);
      assert.equal((await store.keys(FORMALISM_VERSIONS_NAMESPACE)).length, 2);
    });

    void it("stamps the classifier's level on a changed corpus - a pure addition is MINOR, 1.1.0", async () => {
      const store = createMemoryStore();
      const before = [{ name: asLayerName("alpha"), source: ALPHA_SOURCE }];
      await stampBuiltinCorpus({ store, builtinLayerSources: before, now: LATER, logger: NOOP_LOGGER });
      const after = [{ name: asLayerName("alpha"), source: ALPHA_SOURCE + "      abstract bonus\n" }];
      const stamped = await stampBuiltinCorpus({ store, builtinLayerSources: after, now: "2026-12-12T19:00:00.000Z", logger: NOOP_LOGGER });
      assert.equal(stamped.length, 1);
      assert.equal(stamped[0]?.semver, "1.1.0");
      // The append-only history keeps the first stamp.
      assert.equal((await store.keys(FORMALISM_VERSIONS_NAMESPACE)).length, 2);
      const resolved = await resolveBareName({ store, name: asLayerName("alpha") });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "1.1.0");
    });

    void it("fails loudly on a corpus the protocol refuses, never stamps a thinner kernel", async () => {
      const store = createMemoryStore();
      const conflicted = [
        "layer host refines @shared@1 then @shared@2",
        "  specification",
        "    host",
        "      abstract answer",
        "",
      ].join("\n");
      await assert.rejects(() =>
        stampBuiltinCorpus({ store, builtinLayerSources: [{ name: asLayerName("host"), source: conflicted }], now: LATER, logger: NOOP_LOGGER }),
      );
      assert.deepEqual(await store.keys(FORMALISM_VERSIONS_NAMESPACE), []);
    });
  });

  void describe("the publication flow (issue 37, original #159)", () => {
    void it("carries a formalism from a private draft to a public frozen 1.0.0 and its superior version", async () => {
      const store = createMemoryStore();
      const firstSource = layerSource("@alice/my-layer");
      // The draft is born private (ADR-0107 draft): publication is the
      // freeze's word, visibility is the owner's alone.
      await publishAliceFormalism({ store, name: ALICE_LAYER, source: firstSource });
      const liveAfterPublish = await liveRecord({ store, name: ALICE_LAYER });
      assert.equal(liveAfterPublish.status, "draft");
      assert.equal(liveAfterPublish.visibility, "private");
      const firstFreeze = await freezeAliceFormalism({ store, name: ALICE_LAYER });
      assert.equal(firstFreeze.outcome, "frozen");
      // Justification: the outcome check above narrowed the union.
      const first = firstFreeze as { version: { semver: string }; record: { status: string; visibility: string } };
      // The first freeze is the publication: 1.0.0, never a 0.x.y.
      assert.equal(first.version.semver, "1.0.0");
      assert.equal(first.record.status, "frozen");
      // The freeze moves no visibility: the frozen record stays private.
      assert.equal(first.record.visibility, "private");
      // The visibility rules alone decide who reads the frozen record.
      const shared = await setLayerVisibility({
        store,
        name: ALICE_LAYER,
        ownerSubject: "alice",
        visibility: "public",
        now: LATER,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(shared.outcome, "updated");
      const liveAfterShare = await liveRecord({ store, name: ALICE_LAYER });
      assert.equal(liveAfterShare.status, "frozen");
      assert.equal(liveAfterShare.visibility, "public");
      // The superior version through the fork: the frozen record
      // stays refinable forever, the next freeze classifies.
      assert.equal((await forkAliceFormalism({ store, name: ALICE_LAYER, now: "2026-12-12T18:30:00.000Z" })).outcome, "forked");
      await publishAliceFormalism({ store, name: ALICE_LAYER, source: layerSource("@alice/my-layer") + "      abstract bonus\n" });
      const secondFreeze = await freezeAliceFormalism({ store, name: ALICE_LAYER, now: "2026-12-12T19:00:00.000Z" });
      assert.equal(secondFreeze.outcome, "frozen");
      // Justification: the outcome check above narrowed the union.
      const second = secondFreeze as { version: { semver: string } };
      assert.equal(second.version.semver, "1.1.0");
      // The publication's history is append-only: both records stay.
      assert.equal((await store.keys(FORMALISM_VERSIONS_NAMESPACE)).length, 2);
      const resolved = await resolveBareName({ store, name: ALICE_LAYER });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "1.1.0");
    });
  });

  void describe("assembleFormalismSpace", () => {
    void it("assembles the draft over the built-in corpus, one space", () => {
      const space = assembleFormalismSpace({
        source: layerSource("@alice/my-layer"),
        builtinLayerSources: [
          { name: asLayerName("alpha"), source: layerSource("alpha") },
          { name: asLayerName("record"), source: layerSource("record") },
        ],
      });
      assert.deepEqual(Object.keys(space.layers).sort(), ["@alice/my-layer", "alpha", "record"]);
    });

    void it("lets the draft's claims win on their own names over the corpus", () => {
      const space = assembleFormalismSpace({
        source: "layer alpha\n  specification\n    alpha\n      abstract draft\n",
        builtinLayerSources: [{ name: asLayerName("alpha"), source: layerSource("alpha") }],
      });
      const draft = space.layers["alpha"];
      assert.ok(draft !== undefined);
      const corpus = assembleFormalismSpace({
        source: "layer beta\n  specification\n    beta\n      abstract answer\n",
        builtinLayerSources: [{ name: asLayerName("alpha"), source: layerSource("alpha") }],
      }).layers["alpha"];
      assert.ok(corpus !== undefined);
      assert.notDeepEqual(draft, corpus);
    });

    void it("fails loudly on a corpus source that does not parse, never assembles a thinner space", () => {
      assert.throws(() =>
        assembleFormalismSpace({ source: layerSource("@alice/my-layer"), builtinLayerSources: [{ name: asLayerName("alpha"), source: "layer\n" }] })
      );
    });

    void it("fails loudly on a draft that does not parse, never assembles a partial one", () => {
      assert.throws(() =>
        assembleFormalismSpace({ source: "layer\n", builtinLayerSources: [] })
      );
    });
  });
});
