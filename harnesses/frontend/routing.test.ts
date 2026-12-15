import { asLayerName } from "../../src/domain/identifiers.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchRoute, menuEntryOf, pathname } from "../../src/models/route.ts";

// Anchor tests of the shell routing (issue 09): each assertion fails if
// the guarded behavior regresses.

// Deterministic pseudo-random generator (LCG), so the property is reproducible.
const LCG_MULTIPLIER = 1103515245;
const LCG_INCREMENT = 12345;
const LCG_MODULUS = 2147483648;

/** Deterministic pseudo-random generator (LCG) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS;
    return state / LCG_MODULUS;
  };
}

void describe("matchRoute", () => {
  void it("routes the root to the landing page", () => {
    assert.deepEqual(matchRoute(pathname("/")), { kind: "landing" });
    assert.deepEqual(matchRoute(pathname("/review")), { kind: "review" });
  });

  void it("routes the six public pages of the Discover set (item 38)", () => {
    assert.deepEqual(matchRoute(pathname("/hierarchy")), { kind: "hierarchy" });
    assert.deepEqual(matchRoute(pathname("/formalisms")), { kind: "formalisms" });
    assert.deepEqual(matchRoute(pathname("/filiation")), { kind: "filiation" });
    assert.deepEqual(matchRoute(pathname("/tutorial")), { kind: "tutorial" });
    assert.deepEqual(matchRoute(pathname("/views")), { kind: "views" });
    assert.deepEqual(matchRoute(pathname("/install")), { kind: "install" });
  });

  void it("routes /formalism/<name> to one formalism - the address is the artifact", () => {
    assert.deepEqual(matchRoute(pathname("/formalism/wb1")), { kind: "formalism", layer: asLayerName("wb1") });
    assert.deepEqual(matchRoute(pathname("/formalism/pt-petrinet")), { kind: "formalism", layer: asLayerName("pt-petrinet") });
  });

  void it("refuses a bare /formalism and a parameter carrying a slash", () => {
    assert.deepEqual(matchRoute(pathname("/formalism")), { kind: "not-found" });
    assert.deepEqual(matchRoute(pathname("/formalism/")), { kind: "not-found" });
    assert.deepEqual(matchRoute(pathname("/formalism/a/b")), { kind: "not-found" });
  });

  void it("derives one active menu entry per route, the formalism page included", () => {
    assert.equal(menuEntryOf({ kind: "landing" }), null);
    assert.equal(menuEntryOf({ kind: "review" }), null);
    assert.equal(menuEntryOf({ kind: "not-found" }), null);
    assert.equal(menuEntryOf({ kind: "hierarchy" }), "hierarchy");
    assert.equal(menuEntryOf({ kind: "formalisms" }), "formalisms");
    assert.equal(menuEntryOf({ kind: "formalism", layer: asLayerName("wb1") }), "formalisms");
    assert.equal(menuEntryOf({ kind: "filiation" }), "filiation");
    assert.equal(menuEntryOf({ kind: "tutorial" }), "tutorial");
    assert.equal(menuEntryOf({ kind: "views" }), "views");
    assert.equal(menuEntryOf({ kind: "install" }), "install");
    assert.equal(menuEntryOf({ kind: "workshop" }), "workshop");
    assert.equal(menuEntryOf({ kind: "editor" }), "editor");
  });

  void it("routes the two main work tabs (item 39, original #216)", () => {
    assert.deepEqual(matchRoute(pathname("/workshop")), { kind: "workshop" });
    assert.deepEqual(matchRoute(pathname("/editor")), { kind: "editor" });
  });

  void it("routes every other path to NotFound", () => {
    assert.deepEqual(matchRoute(pathname("/workshops")), { kind: "not-found" });
    assert.deepEqual(matchRoute(pathname("/editor/extra")), { kind: "not-found" });
    assert.deepEqual(matchRoute(pathname("/empty-relative")), { kind: "not-found" });
    assert.deepEqual(matchRoute(pathname("//")), { kind: "not-found" });
  });

  void it("property: generated paths never crash; only / and /review keep their kinds", () => {
    // The alphabet cannot write any of the closed set's other paths,
    // so every generated path outside / and /review is NotFound.
    const random = makeRandom(11);
    const alphabet = "abc-/0123";
    for (let index = 0; index < 200; index += 1) {
      let path = "/";
      const length = 1 + Math.floor(random() * 12);
      for (let position = 0; position < length; position += 1) {
        path += alphabet[Math.floor(random() * alphabet.length)] ?? "a";
      }
      const route = matchRoute(pathname(path));
      assert.equal(route.kind, path === "/" ? "landing" : path === "/review" ? "review" : "not-found");
    }
  });
});
