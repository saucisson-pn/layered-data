import { test } from "node:test";
import assert from "node:assert/strict";

import { PathReference, LayerReference, isDictionary } from "../../src/domain/addresses.ts";
import { asLayerName, asLayerPath, asPathSegment } from "../../src/domain/identifiers.ts";
import { fact, renderMessage } from "../../src/domain/messages.ts";
import { SPECIAL_KEYS, isSpecialKey } from "../../src/domain/specialKeys.ts";

// The anchor tests of the domain substrate (rebuild plan item 14): the
// render fallback, the unknown code, the special-key guard, the
// raw-tree guard and the keyword-only reference constructors. They
// fail if any of these behaviors regresses; the harness replays the
// same contracts over the whole language.

void test("the message registry renders through templates, never an exception", () => {
  assert.equal(
    renderMessage({ message: fact({ code: "tab-in-indentation", params: { line: 3 } }) }),
    "l.3: tab refused - indentation counts in spaces",
  );
  assert.equal(
    renderMessage({ message: fact({ code: "tab-in-indentation", params: { line: 3 } }), language: "fr" }),
    "l.3: tab refused - indentation counts in spaces",
  );
  assert.equal(
    renderMessage({ message: fact({ code: "code-not-in-registry", params: { line: 7 } }) }),
    'code-not-in-registry {"line":7}',
  );
  assert.deepEqual(fact({ code: "tab-in-indentation" }), { code: "tab-in-indentation" });
});

void test("the special-key guard recognizes exactly the closed set", () => {
  for (const key of SPECIAL_KEYS) {
    assert.equal(isSpecialKey(key), true, "the closed set member was refused: " + key);
  }
  assert.equal(isSpecialKey("member"), false);
  assert.equal(isSpecialKey("__when:item"), false);
});

void test("the raw-tree guard narrows plain dictionaries only", () => {
  assert.equal(isDictionary({}), true);
  assert.equal(isDictionary({ member: "value" }), true);
  assert.equal(isDictionary(null), false);
  assert.equal(isDictionary([]), false);
  assert.equal(isDictionary("text"), false);
  assert.equal(
    isDictionary(new PathReference({ anchor: asLayerName("anchor"), path: asLayerPath(["first"]) })),
    false,
  );
  assert.equal(isDictionary(new LayerReference({ layer: asLayerName("layer") })), false);
});

void test("the references construct through named parameters", () => {
  const reference = new PathReference({
    anchor: asLayerName("anchor"),
    path: asLayerPath(["first", "second"]),
    major: 2,
  });
  assert.equal(reference.anchor, "anchor");
  assert.deepEqual(reference.path, ["first", "second"]);
  assert.equal(reference.major, 2);
  const unpinned = new PathReference({ anchor: asLayerName("anchor"), path: asLayerPath([]) });
  assert.equal(unpinned.major, null);
  const layer = new LayerReference({ layer: asLayerName("layer"), major: 1 });
  assert.equal(layer.layer, "layer");
  assert.equal(layer.major, 1);
  const unpinnedLayer = new LayerReference({ layer: asLayerName("layer") });
  assert.equal(unpinnedLayer.major, null);
  assert.equal(asPathSegment("segment"), "segment");
});
