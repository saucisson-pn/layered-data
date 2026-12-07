import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ALPHA_SOURCE } from "./corpusStubs.ts";
import { createCorpusCatalog } from "../../server/infrastructure/corpus.ts";
import { isLayerNameText } from "../../server/models/layers.ts";
import { matchRoute } from "../../server/infrastructure/router.ts";
import type { RouteHandler, RouteKey } from "../../server/infrastructure/router.ts";

// Anchor tests of the read-only layer API's foundations (issue 23):
// the wire name rule (one identifier token, as the tokenizer writes),
// the boot-time corpus catalog (recursive walk, last-wins on a
// duplicated name, loud failure on diagnostics) and the parametric
// extension of the pure router (exact first, then :param segments in
// registration order, pattern-aware 405).

/** Writes a throwaway corpus directory from file basenames to contents. */
function writeCorpus(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "layers-corpus-"));
  for (const [name, source] of Object.entries(files)) {
    const file = join(root, name);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, source);
  }
  return root;
}

void describe("layer name rule", () => {
  void it("accepts the identifier shape the .ld grammar can write", () => {
    for (const name of ["alpha", "petrinet", "wb1", "unit-weighted-hypergraph", "A_layer.name"]) {
      assert.equal(isLayerNameText(name), true, name);
    }
  });

  void it("rejects everything the tokenizer would not write as one identifier", () => {
    for (const name of ["", "1abc", "not a name", "a/b", "%", "a;b", "café"]) {
      assert.equal(isLayerNameText(name), false, name);
    }
  });
});

void describe("corpus catalog", () => {
  void it("walks the corpus recursively and lists the layers sorted by name", () => {
    const root = writeCorpus({
      "kernel/alpha.ld": ALPHA_SOURCE,
      "beta.ld": "layer beta\n",
      "notes.txt": "not a layer file",
    });
    try {
      const catalog = createCorpusCatalog({ corpusRoot: root });
      assert.deepEqual(catalog.listLayers().map((layer) => layer.name), ["alpha", "beta"]);
      assert.ok(catalog.listLayers().every((layer) => layer.builtIn === true));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  void it("serves the whole containing file as the source of a layer", () => {
    const root = writeCorpus({ "kernel/alpha.ld": ALPHA_SOURCE });
    try {
      const layer = createCorpusCatalog({ corpusRoot: root }).layerByName("alpha");
      assert.notEqual(layer, undefined);
      assert.equal(layer?.source, ALPHA_SOURCE);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  void it("serves a name written by several files from the later file (last wins, as in assembly)", () => {
    const root = writeCorpus({
      "a-first/dup.ld": "layer dup\n  specification\n    dup\n      abstract first\n",
      "b-second/dup.ld": "layer dup\n  specification\n    dup\n      abstract second\n",
    });
    try {
      const layer = createCorpusCatalog({ corpusRoot: root }).layerByName("dup");
      assert.ok(layer?.source.includes("second"));
      assert.equal(createCorpusCatalog({ corpusRoot: root }).listLayers().length, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  void it("fails the boot loudly on a corpus file with parse diagnostics", () => {
    const root = writeCorpus({ "broken.ld": "layer broken\n{\n" });
    try {
      assert.throws(() => createCorpusCatalog({ corpusRoot: root }), /corpus diagnostics in .+broken\.ld/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

void describe("parametric routing", () => {
  const listLayers: RouteHandler = () => {};
  const special: RouteHandler = () => {};
  const byName: RouteHandler = () => {};
  const deleteLayer: RouteHandler = () => {};
  const firstPattern: RouteHandler = () => {};
  const secondPattern: RouteHandler = () => {};
  const routes = new Map<RouteKey, RouteHandler>([
    ["GET /api/layers" as RouteKey, listLayers],
    ["GET /api/layers/special" as RouteKey, special],
    ["GET /api/layers/:name" as RouteKey, byName],
    ["DELETE /api/layers/:name" as RouteKey, deleteLayer],
    ["GET /a/:x" as RouteKey, firstPattern],
    ["GET /:y/b" as RouteKey, secondPattern],
  ]);

  void it("answers an exact key before a parametric one", () => {
    const match = matchRoute({ routes, method: "GET", pathname: "/api/layers" });
    assert.ok(match.kind === "handler" && match.handler === listLayers);
    const shadowed = matchRoute({ routes, method: "GET", pathname: "/api/layers/special" });
    assert.ok(shadowed.kind === "handler" && shadowed.handler === special);
  });

  void it("matches a :param segment and keeps registration order on overlaps", () => {
    const match = matchRoute({ routes, method: "GET", pathname: "/api/layers/alpha" });
    assert.ok(match.kind === "handler" && match.handler === byName);
    const overlap = matchRoute({ routes, method: "GET", pathname: "/a/b" });
    assert.ok(overlap.kind === "handler" && overlap.handler === firstPattern);
  });

  void it("refuses an empty parameter value, a deeper path and an unknown one", () => {
    assert.equal(matchRoute({ routes, method: "GET", pathname: "/api/layers/" }).kind, "not-found");
    assert.equal(matchRoute({ routes, method: "GET", pathname: "/api/layers/alpha/extra" }).kind, "not-found");
    assert.equal(matchRoute({ routes, method: "GET", pathname: "/api/unknown" }).kind, "not-found");
  });

  void it("answers 405 with the allowed methods of the matched pattern", () => {
    const match = matchRoute({ routes, method: "POST", pathname: "/api/layers/alpha" });
    assert.ok(match.kind === "method-not-allowed");
    assert.deepEqual(match.kind === "method-not-allowed" ? match.allowedMethods : [], ["DELETE", "GET"]);
    const exactMiss = matchRoute({ routes, method: "POST", pathname: "/api/layers" });
    assert.ok(exactMiss.kind === "method-not-allowed");
    assert.deepEqual(exactMiss.kind === "method-not-allowed" ? exactMiss.allowedMethods : [], ["GET"]);
  });
});
