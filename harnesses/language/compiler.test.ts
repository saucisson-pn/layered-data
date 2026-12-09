import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { expandCitations } from "../../src/domain/language/citations.ts";
import { isDictionary } from "../../src/domain/addresses.ts";

// Anchor tests of the compiler and the citations: the written acts
// compile to the exact kernel dictionaries, and a citation equation
// lands its members qualified and consumed.

const fullSource = [
  "// the note of the layer",
  "layer full refines @base",
  "  abstract slot",
  "  bind slot -> @base/target",
  "  check simple",
  "  check declarative",
  "    level = \"instance\"",
  "    judgment",
  "      formula = \"mark > 0\"",
  "      message = \"mark is positive\"",
  "  expect places/count = 3",
].join("\n");

void describe("compiler", () => {
  void it("compiles the acts to the kernel dictionaries", () => {
    const { layers } = parseLanguage({ source: fullSource });
    const { layers: trees, declarations } = compileLanguage({ layers });
    const tree = trees.full;
    assert.ok(tree !== undefined);
    assert.deepEqual(tree.note, ["", "  // the note of the layer\n"]);
    assert.equal(tree.slot, null);
    assert.deepEqual(JSON.parse(JSON.stringify(tree.bindings)), { slot: { anchor: "base", path: ["target"], major: null } });
    assert.deepEqual(tree.checks, ["simple", "declarative"]);
    assert.deepEqual(tree["check-definitions"], {
      declarative: {
        level: "instance",
        judgments: [{ formula: "mark > 0", message: "mark is positive" }],
      },
    });
    assert.deepEqual(tree.tests, { "places/count": 3 });
    assert.deepEqual(
      declarations.filter((declaration) => declaration.layer === "full").map((declaration) => declaration.key),
      ["slot"],
    );
  });
});

const citationSource = [
  "layer template",
  "  window",
  "    left",
  "      size = 1",
  "    right",
  "      size = 2",
  "",
  "layer citing",
  "  instance refines @template",
  "    identifier = 1",
  "  containers refines @citing/instance/window",
].join("\n");

void describe("citations", () => {
  void it("lands the cited members qualified and consumes the equation", () => {
    const { layers } = parseLanguage({ source: citationSource });
    const { layers: trees, declarations } = compileLanguage({ layers });
    const containersValue = trees.citing?.containers;
    assert.ok(isDictionary(containersValue));
    assert.deepEqual(Object.keys(containersValue), ["refines", "instance.left", "instance.right"]);
    assert.deepEqual(containersValue.refines, []);
    const left = containersValue["instance.left"];
    assert.ok(isDictionary(left));
    assert.deepEqual(JSON.parse(JSON.stringify(left.refines)), [
      { anchor: "citing", path: ["instance", "window", "left"], major: null },
    ]);
    assert.deepEqual(
      declarations
        .filter((declaration) => declaration.layer === "citing")
        .map((declaration) => declaration.key),
      ["instance", "identifier", "containers", "instance.left", "instance.right"],
    );
  });
  void it("is idempotent, including on nested windows", () => {
    const nestedSource = [
      "layer template",
      "  window",
      "    left",
      "      size = 1",
      "      sub",
      "        deep = true",
      "",
      "layer citing",
      "  instance refines @template",
      "    identifier = 1",
      "  containers refines @citing/instance/window",
    ].join("\n");
    const { layers } = parseLanguage({ source: nestedSource });
    const { layers: trees, declarations } = compileLanguage({ layers });
    const before = JSON.stringify(trees);
    const declarationsBefore = declarations.length;
    expandCitations({ layerTrees: trees, declarations });
    expandCitations({ layerTrees: trees, declarations });
    assert.equal(JSON.stringify(trees), before);
    assert.equal(declarations.length, declarationsBefore);
  });
});
