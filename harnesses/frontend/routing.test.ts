import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchRoute, pathname } from "../../src/models/route.ts";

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

  void it("routes every other path to NotFound", () => {
    assert.deepEqual(matchRoute(pathname("/workshop")), { kind: "not-found" });
    assert.deepEqual(matchRoute(pathname("/empty-relative")), { kind: "not-found" });
    assert.deepEqual(matchRoute(pathname("//")), { kind: "not-found" });
  });

  void it("property: generated paths never crash and only / is landing", () => {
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
