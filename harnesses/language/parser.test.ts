import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLanguage } from "../../src/domain/language/parser.ts";

// Anchor tests of the parser: the written acts read as written, and
// malformed sources come back as typed diagnostics, never exceptions.


// Property tier: the parser is total - arbitrary and malformed sources
// come back as verdicts, never as exceptions. Deterministic
// pseudo-random generator (linear congruential), so the property is
// reproducible.
const RANDOM_MULTIPLIER = 1103515245;
const RANDOM_INCREMENT = 12345;
const RANDOM_MODULUS = 2147483648;
const PROPERTY_ITERATIONS = 200;
const PROPERTY_SEED = 41;
const MAX_SOURCE_LENGTH = 500;
const DEEP_LIST_PROBE_DEPTH = 5000;
const DEEP_BLOCK_PROBE_DEPTH = 300;
const PROBE_INDENT_STEP = 2;

/** Deterministic pseudo-random generator (linear congruential) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * RANDOM_MULTIPLIER + RANDOM_INCREMENT) % RANDOM_MODULUS;
    return state / RANDOM_MODULUS;
  };
}

// The alphabet mixes structural characters, separators and quotes so
// the generated sources are malformed as often as well-formed.
const SOURCE_ALPHABET = "ab@/[]=,.\"fn(){}!?\t\n 0123456789-<>!";

void describe("parser", () => {
  void it("parses a layer with its refines, notes and member values", () => {
    const source = [
      "// the note of the layer",
      "layer full refines @base",
      "  override scalar = 3",
      '  text = "quoted"',
      "  list = [1, 2]",
    ].join("\n");
    const { layers, diagnostics } = parseLanguage({ source });
    assert.deepEqual(diagnostics, []);
    const layer = layers[0];
    assert.equal(layer?.name, "full");
    assert.equal(layer?.line, 2);
    assert.deepEqual(layer?.notes, ["// the note of the layer"]);
    assert.deepEqual(layer?.refines, [
      { kind: "reference", referenceClass: "LR", segments: ["base"], major: null },
    ]);
    const acts = layer?.acts.map((act) => act.kind);
    assert.deepEqual(acts, ["member", "member", "member"]);
  });
  void it("parses the declaration modes and the bind act", () => {
    const source = ["layer a", "  extend member", "  bind slot -> @base/target"].join("\n");
    const { layers, diagnostics } = parseLanguage({ source });
    assert.deepEqual(diagnostics, []);
    const [extendAct, bindAct] = layers[0]?.acts ?? [];
    assert.equal(extendAct?.kind, "member");
    assert.equal(extendAct?.mode, "extend");
    assert.equal(bindAct?.kind, "bind");
  });
  void it("returns the tokenizer diagnostic untouched", () => {
    const { layers, diagnostics } = parseLanguage({ source: "layer a\n\tkey = 1\n" });
    assert.equal(layers.length, 0);
    assert.deepEqual(diagnostics.map((diagnostic) => diagnostic.code), ["tab-in-indentation"]);
  });
  void it("reports a missing value as a diagnostic", () => {
    const { diagnostics } = parseLanguage({ source: "layer a\n  key =\n" });
    assert.deepEqual(diagnostics.map((diagnostic) => diagnostic.code), ["value-expected"]);
  });
  void it("reports a missing layer name as a diagnostic", () => {
    const { diagnostics } = parseLanguage({ source: "layer\n" });
    assert.deepEqual(diagnostics.map((diagnostic) => diagnostic.code), ["token-expected"]);
  });
  void it("refuses a display function outside a display block", () => {
    const { diagnostics } = parseLanguage({ source: "layer a\n  body = fn (node) [[ node.size ]]\n" });
    assert.deepEqual(diagnostics.map((diagnostic) => diagnostic.code), ["function-outside-display"]);
  });
  void it("parses the check pose and the check definition with its judgments", () => {
    const source = [
      "layer a",
      "  check simple, bound",
      "  check declarative",
      "    level = \"instance\"",
      "    judgment",
      "      when = \"mark > 0\"",
      "      formula = \"mark > 0\"",
      "      message = \"mark is positive\"",
    ].join("\n");
    const { layers, diagnostics } = parseLanguage({ source });
    assert.deepEqual(diagnostics, []);
    const [pose, definition] = layers[0]?.acts ?? [];
    assert.deepEqual(pose, { kind: "check", labels: ["simple", "bound"], line: 2 });
    assert.deepEqual(definition, {
      kind: "check-definition",
      name: "declarative",
      level: "instance",
      condition: null,
      judgments: [{ when: "mark > 0", formula: "mark > 0", message: "mark is positive" }],
      line: 3,
    });
  });
  void it("parses the expectations, the guards and the pinned then-chain", () => {
    const source = [
      "layer a refines @base then @other@2",
      "  expect places/count = 3",
      "  expect places/empty absent",
      "  guarded when mark",
      "  member when mark in [1, 2]",
      "  compared when (mark > 0)",
    ].join("\n");
    const { layers, diagnostics } = parseLanguage({ source });
    assert.deepEqual(diagnostics, []);
    const layer = layers[0];
    assert.deepEqual(layer?.refines, [
      { kind: "reference", referenceClass: "LR", segments: ["base"], major: null },
      { kind: "reference", referenceClass: "LR", segments: ["other"], major: 2 },
    ]);
    const [expectCount, expectAbsent, guarded, member, compared] = layer?.acts ?? [];
    assert.deepEqual(expectCount, { kind: "expect", path: ["places"], key: "count", value: { kind: "literal", value: 3 }, line: 2 });
    assert.deepEqual(expectAbsent, { kind: "expect", path: ["places"], key: "empty", value: null, line: 3 });
    const guardOf = ({ act }: { act: (typeof layer.acts)[number] | undefined }) => (act?.kind === "member" ? act.guard : null);
    assert.deepEqual(guardOf({ act: guarded }), { kind: "presence", path: ["mark"] });
    assert.deepEqual(guardOf({ act: member }), { kind: "member", path: ["mark"], values: [{ kind: "literal", value: 1 }, { kind: "literal", value: 2 }] });
    assert.deepEqual(guardOf({ act: compared }), {
      kind: "compare",
      path: ["mark"],
      operator: ">",
      value: { kind: "literal", value: 0 },
    });
  });
  void it("parses a display function inside a display block and a list value", () => {
    const source = ["layer a", "  display", "    glyph = fn (node) [[ node.size ]]", "  list = [1, \"two\"]"].join("\n");
    const { layers, diagnostics } = parseLanguage({ source });
    assert.deepEqual(diagnostics, []);
    const [display, list] = layers[0]?.acts ?? [];
    const block = display?.kind === "member" ? display.block : null;
    const glyph = block?.[0];
    assert.deepEqual(glyph?.kind === "member" ? glyph.value : null, { kind: "fn", parameters: ["node"], code: " node.size " });
    assert.deepEqual(list?.kind === "member" ? list.value : null, {
      kind: "list",
      items: [{ kind: "literal", value: 1 }, { kind: "literal", value: "two" }],
    });
  });
  void it("refuses a list nested past the depth limit instead of overflowing the stack", () => {
    const source = "layer a\n  x = " + "[ ".repeat(DEEP_LIST_PROBE_DEPTH);
    const { diagnostics } = parseLanguage({ source });
    assert.deepEqual(diagnostics.map((diagnostic) => diagnostic.code), ["nesting-too-deep"]);
  });
  void it("parses the abstract act, a member-level refines, the condition field and act notes", () => {
    const source = [
      "layer a",
      "  // documents the slot",
      "  abstract slot",
      "  pinned refines @base/thing",
      "  check declarative",
      "    condition = \"mark\"",
    ].join("\n");
    const { layers, diagnostics } = parseLanguage({ source });
    assert.deepEqual(diagnostics, []);
    const [abstractAct, pinned, definition] = layers[0]?.acts ?? [];
    assert.deepEqual(abstractAct, { kind: "member", key: "slot", mode: "new", refines: null, value: null, block: null, guard: null, line: 3, notes: ["  // documents the slot"] });
    const pinnedRefines = pinned?.kind === "member" ? pinned.refines : null;
    assert.deepEqual(pinnedRefines, [{ kind: "reference", referenceClass: "R", segments: ["base", "thing"], major: null }]);
    assert.deepEqual(definition, {
      kind: "check-definition",
      name: "declarative",
      level: "root",
      condition: "mark",
      judgments: [],
      line: 5,
    });
  });
  void it("refuses blocks nested past the depth limit instead of overflowing the stack", () => {
    const source = "layer a\n" + Array.from({ length: DEEP_BLOCK_PROBE_DEPTH }, (_, index) => " ".repeat(PROBE_INDENT_STEP * (index + 1)) + "x").join("\n");
    const { diagnostics } = parseLanguage({ source });
    assert.deepEqual(diagnostics.map((diagnostic) => diagnostic.code), ["nesting-too-deep"]);
  });
  void it("accepts a namespaced declaration and refuses a malformed one (issue 30, ADR-0106)", () => {
    const namespaced = parseLanguage({
      source: "layer @owner/my-layer\n  specification\n    my-layer\n      abstract answer\n",
    });
    assert.deepEqual(namespaced.diagnostics, []);
    assert.deepEqual(namespaced.layers.map((layer) => layer.name), ["@owner/my-layer"]);
    const bare = parseLanguage({ source: "layer a\n" });
    assert.deepEqual(bare.layers.map((layer) => layer.name), ["a"]);
    const malformed = parseLanguage({ source: "layer @owner/\n" });
    assert.deepEqual(malformed.diagnostics.map((diagnostic) => diagnostic.code), ["layer-name-expected"]);
  });
  void it("pins the remaining diagnostic codes", () => {
    const cases: [string, string[]][] = [
      ["x a\n", ["layer-expected"]],
      ["layer a\n  check\n", ["name-expected"]],
      ["layer a\n  1\n", ["act-expected"]],
      ["layer a\n  m when (mark)\n", ["comparison-operator-expected"]],
      ["layer a\n  check c\n    bogus = 1\n", ["definition-field-unknown"]],
      ["layer a\n  check c\n    judgment\n      bogus = 1\n", ["judgment-field-unknown"]],
      ["layer a\n  check c, d\n    level = \"instance\"\n", ["check-definition-single-name"]],
      ["layer a\n  check c\n    level = 3\n", ["definition-string-expected"]],
      ["layer a refines @base@2.5\n", ["major-pin-integer-expected"]],
      ["layer a\n  bad = 1.2.3\n", ["malformed-number"]],
    ];
    for (const [source, expected] of cases) {
      const { diagnostics } = parseLanguage({ source });
      assert.deepEqual(diagnostics.map((diagnostic) => diagnostic.code), expected, source);
    }
  });
  void it("property: arbitrary sources come back as verdicts, never as exceptions", () => {
    const random = makeRandom(PROPERTY_SEED);
    for (let index = 0; index < PROPERTY_ITERATIONS; index += 1) {
      const length = Math.floor(random() * MAX_SOURCE_LENGTH);
      let source = "";
      for (let position = 0; position < length; position += 1) {
        source += SOURCE_ALPHABET.charAt(Math.floor(random() * SOURCE_ALPHABET.length));
      }
      const verdict = parseLanguage({ source });
      assert.ok(Array.isArray(verdict.layers), "the parse did not return layers");
      assert.ok(Array.isArray(verdict.diagnostics), "the parse did not return diagnostics");
    }
  });
});
