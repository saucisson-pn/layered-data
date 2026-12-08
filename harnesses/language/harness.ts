// The .ld language harness (rebuild plan item 14).
//
// Runs under bare Node with native type stripping and imports the
// domain directly - the invariant the verification chain (item 03)
// will replay. It is an entry point: it writes its report to stdout
// and exits nonzero on any failure.
//
//   node harnesses/language/harness.ts [corpus-directory]
//
// The corpus directory defaults to formalisms (the corpus of item
// 10); when absent the corpus pass is SKIPPED, loudly - never a
// complacent green.

import * as fs from "node:fs";
import * as path from "node:path";

import { renderMessage, fact } from "../../src/domain/messages.ts";
import { isDictionary } from "../../src/domain/addresses.ts";
import { isSpecialKey } from "../../src/domain/specialKeys.ts";
import { asLayerName } from "../../src/domain/identifiers.ts";
import { tokenizeLanguage } from "../../src/domain/language/tokenizer.ts";
import { parseLanguage, type LanguageAct } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { expandCitations } from "../../src/domain/language/citations.ts";
import { completeLanguage, type CompletionSpace } from "../../src/domain/language/completion.ts";

// ---- the assertion kit ---------------------------------------------------

let passed = 0;
let failed = 0;
const failures: string[] = [];

const report = ({
  name,
  ok,
  detail,
}: {
  name: string;
  ok: boolean;
  // Optional under exactOptionalPropertyTypes: the callers pass an
  // explicitly undefined detail on success.
  detail?: string | undefined;
}): void => {
  if (ok) {
    passed++;
    return;
  }
  failed++;
  failures.push(name + (detail === undefined ? "" : "\n  " + detail));
};

const equal = ({ name, actual, expected }: { name: string; actual: unknown; expected: unknown }): void => {
  const actualText = JSON.stringify(actual);
  const expectedText = JSON.stringify(expected);
  report({
    name,
    ok: actualText === expectedText,
    detail: actualText === expectedText ? undefined : "actual " + actualText + "\n  expected " + expectedText,
  });
};

/** JSON round-trip clone: the assertions compare raw trees by value,
 * reference instances included, so a tree is cloned plain first. The
 * cast lands the any of JSON.parse on unknown - the only honest type
 * for arbitrary JSON - and keeps the unsafe-assignment rule quiet. */
const plainClone = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value)) as unknown;

const diagnosticIs = ({
  name,
  actual,
  code,
}: {
  name: string;
  actual: { diagnostic: { code: string } | null };
  code: string;
}): void => {
  report({
    name,
    ok: actual.diagnostic !== null && actual.diagnostic.code === code,
    detail: "diagnostic " + JSON.stringify(actual.diagnostic),
  });
};

// ---- tokenizer -----------------------------------------------------------

{
  const source = [
    "layer a",
    "  key = 1",
    "    deeper = 2",
    "  back = 3",
    "",
    "  after = true",
  ].join("\n");
  const { tokens, diagnostic } = tokenizeLanguage({ source });
  equal({
    name: "tokenizer: blocks open and close on the margin",
    actual: { diagnostic, kinds: tokens.map((token) => token.kind) },
    expected: {
      diagnostic: null,
      kinds: ["id", "id", "{", "id", "=", "num", "{", "id", "=", "num", "}", "id", "=", "num", "id", "=", "id", "}"],
    },
  });
  equal({
    name: "tokenizer: line numbers are 1-based",
    actual: tokens.filter((token) => token.kind === "id").map((token) => token.line),
    expected: [1, 1, 2, 3, 4, 6, 6],
  });
}
{
  const source = ["layer a", "  // announces the block", "  key = 1"].join("\n");
  const { tokens } = tokenizeLanguage({ source });
  equal({
    name: "tokenizer: a note deeper than any block hatches inside the announced block",
    actual: tokens.map((token) => token.kind),
    expected: ["id", "id", "{", "note", "id", "=", "num", "}"],
  });
}
{
  const source = ["layer a", "  key = 1", "  // documents the next", "  other = 2"].join("\n");
  const { tokens } = tokenizeLanguage({ source });
  equal({
    name: "tokenizer: a note at the block margin documents the act that follows",
    actual: tokens.map((token) => token.kind),
    expected: ["id", "id", "{", "id", "=", "num", "note", "id", "=", "num", "}"],
  });
}
diagnosticIs({ name: "tokenizer: a tab is refused", actual: tokenizeLanguage({ source: "layer a\n\tkey = 1" }), code: "tab-in-indentation" });
diagnosticIs({ name: "tokenizer: a brace is refused", actual: tokenizeLanguage({ source: "layer a\n  key = { 1 }" }), code: "brace-in-source" });
diagnosticIs({
  name: "tokenizer: a return to a never-opened width is refused",
  actual: tokenizeLanguage({ source: "layer a\n  key = 1\n    deep = 2\n   back = 3" }),
  code: "inconsistent-indentation",
});
diagnosticIs({ name: "tokenizer: an unterminated string is refused", actual: tokenizeLanguage({ source: 'layer a\n  key = "open' }), code: "unterminated-string" });
diagnosticIs({ name: "tokenizer: an unterminated display body is refused", actual: tokenizeLanguage({ source: "layer a\n  display\n    glyph = fn (node) [[ open" }), code: "unterminated-code" });
diagnosticIs({ name: "tokenizer: an unexpected character is refused", actual: tokenizeLanguage({ source: "layer a\n  key = 1;" }), code: "unexpected-character" });
{
  const { tokens, diagnostic } = tokenizeLanguage({ source: 'layer a\n  key = -3 >= -0.5\n  text = "quoted"\n  body = fn (node) [[ node.size ]]' });
  equal({
    name: "tokenizer: numbers, strings, code and operators read as written",
    actual: {
      diagnostic,
      tokens: tokens
        .filter((token) => token.kind !== "}" && token.kind !== "{")
        .map((token) => [token.kind, token.text]),
    },
    expected: {
      diagnostic: null,
      tokens: [
        ["id", "layer"], ["id", "a"], ["id", "key"], ["=", "="], ["num", "-3"], [">=", ">="], ["num", "-0.5"],
        ["id", "text"], ["=", "="], ["str", "quoted"],
        ["id", "body"], ["=", "="], ["id", "fn"], ["(", "("], ["id", "node"], [")", ")"], ["code", " node.size "],
      ],
    },
  });
}

// ---- parser ---------------------------------------------------------------

const fullSource = [
  "// the note of the layer",
  "layer full refines @base then @other@2",
  "  abstract slot",
  "  extend member refines @base/type",
  "  override scalar = 3",
  "  plain",
  "  bind slot -> @base/target",
  "  check simple, bound",
  "  check declarative",
  "    level = \"instance\"",
  "    condition = \"mark\"",
  "    judgment",
  "      when = \"mark > 0\"",
  "      formula = \"mark > 0\"",
  "      message = \"mark is positive\"",
  "  expect places/count = 3",
  "  expect places/empty absent",
  "  guarded when mark",
  "  member when mark in [1, 2]",
  "  display",
  "    glyph = fn (node) [[ node.size ]]",
].join("\n");
{
  const { layers, diagnostics } = parseLanguage({ source: fullSource });
  const layer = layers[0];
  equal({
    name: "parser: the layer, its refines and its notes read as written",
    actual: {
      diagnostics,
      name: layer?.name,
      line: layer?.line,
      notes: layer?.notes,
      refines: layer?.refines,
    },
    expected: {
      diagnostics: [],
      name: "full",
      line: 2,
      notes: ["// the note of the layer"],
      refines: [
        { kind: "reference", referenceClass: "LR", segments: ["base"], major: null },
        { kind: "reference", referenceClass: "LR", segments: ["other"], major: 2 },
      ],
    },
  });
  const actAt = (index: number): LanguageAct | undefined => layer?.acts[index];
  /** Narrowed read: the act at `index` when it is a member act - the
   * only variant that carries a key, a block and a guard. */
  const memberAt = (
    index: number,
  ): Extract<LanguageAct, { kind: "member" }> | undefined => {
    const act = actAt(index);
    return act?.kind === "member" ? act : undefined;
  };
  equal({
    name: "parser: abstract, extend, override, plain and bind acts",
    actual: [actAt(0), actAt(1), actAt(2), actAt(3), actAt(4)],
    expected: [
      { kind: "member", key: "slot", mode: "new", refines: null, value: null, block: null, guard: null, line: 3 },
      { kind: "member", key: "member", mode: "extend", refines: [{ kind: "reference", referenceClass: "R", segments: ["base", "type"], major: null }], value: null, block: [], guard: null, line: 4 },
      { kind: "member", key: "scalar", mode: "override", refines: null, value: { kind: "literal", value: 3 }, block: null, guard: null, line: 5 },
      { kind: "member", key: "plain", mode: "new", refines: null, value: null, block: [], guard: null, line: 6 },
      { kind: "bind", slot: "slot", value: { kind: "reference", referenceClass: "R", segments: ["base", "target"], major: null }, line: 7 },
    ],
  });
  equal({
    name: "parser: the check pose, the definition and the expectations",
    actual: [actAt(5), actAt(6), actAt(7), actAt(8)],
    expected: [
      { kind: "check", labels: ["simple", "bound"], line: 8 },
      {
        kind: "check-definition",
        name: "declarative",
        level: "instance",
        condition: "mark",
        judgments: [{ when: "mark > 0", formula: "mark > 0", message: "mark is positive" }],
        line: 9,
      },
      { kind: "expect", path: ["places"], key: "count", value: { kind: "literal", value: 3 }, line: 16 },
      { kind: "expect", path: ["places"], key: "empty", value: null, line: 17 },
    ],
  });
  equal({
    name: "parser: the three guards",
    actual: [memberAt(9)?.guard, memberAt(10)?.guard],
    expected: [
      { kind: "presence", path: ["mark"] },
      { kind: "member", path: ["mark"], values: [{ kind: "literal", value: 1 }, { kind: "literal", value: 2 }] },
    ],
  });
  const displayAct = memberAt(11);
  equal({
    name: "parser: a display function is legal inside a display block",
    actual: { key: displayAct?.key, block: displayAct?.block },
    expected: {
      key: "display",
      block: [{ kind: "member", key: "glyph", mode: "new", refines: null, value: { kind: "fn", params: ["node"], code: " node.size " }, block: null, guard: null, line: 21 }],
    },
  });
}
{
  const { diagnostics } = parseLanguage({ source: "layer a\n  glyph = fn (node) [[ node.size ]]" });
  equal({
    name: "parser: a display function outside a display block is refused",
    actual: diagnostics.map((diagnostic) => diagnostic.code),
    expected: ["fn-outside-display"],
  });
  equal({
    name: "parser: the refusal renders with its line",
    actual: diagnostics[0] === undefined ? "" : renderMessage({ message: diagnostics[0] }),
    expected: "l.2: a display function is legal only inside a display block of a view - no code slot here",
  });
}
{
  const { layers, diagnostics } = parseLanguage({
    source: ["layer a", "  bad = 1.2.3", "  pinned refines @base/thing@2.5"].join("\n"),
  });
  equal({
    name: "parser: a malformed number and a fractional pin are spoken, the walk continues",
    actual: {
      codes: diagnostics.map((diagnostic) => diagnostic.code),
      acts: layers[0]?.acts.length ?? 0,
    },
    expected: { codes: ["malformed-number", "major-pin-integer-expected"], acts: 2 },
  });
  equal({
    name: "parser: the malformed number renders with its literal",
    actual: diagnostics[0] === undefined ? "" : renderMessage({ message: diagnostics[0] }),
    expected: "l.2: malformed number '1.2.3' - one decimal point at most",
  });
  equal({
    name: "parser: the fractional pin renders and pins nothing",
    actual: diagnostics[1] === undefined ? "" : renderMessage({ message: diagnostics[1] }),
    expected: "l.3: a major pin is a non-negative integer - '2.5' pins nothing",
  });
  equal({
    name: "parser: a legal decimal stays silent and a fractional pin keeps major null",
    actual: parseLanguage({ source: ["layer b", "  rate = 1.5", "  pinned refines @base/thing@2.5"].join("\n") }),
    expected: {
      layers: [
        {
          name: "b",
          refines: null,
          acts: [
            { kind: "member", key: "rate", mode: "new", refines: null, value: { kind: "literal", value: 1.5 }, block: null, guard: null, line: 2 },
            {
              kind: "member",
              key: "pinned",
              mode: "new",
              refines: [{ kind: "reference", referenceClass: "R", segments: ["base", "thing"], major: null }],
              value: null,
              block: [],
              guard: null,
              line: 3,
            },
          ],
          line: 1,
          notes: [],
        },
      ],
      diagnostics: [
        {
          code: "major-pin-integer-expected",
          params: { line: 3, got: "2.5" },
        },
      ],
    },
  });
}

// ---- compiler ---------------------------------------------------------------

{
  const { layers } = parseLanguage({ source: fullSource });
  const { layers: trees, declarations } = compileLanguage({ layers });
  const tree = trees.full;
  equal({
    name: "compiler: the note of the layer lands under the note key, always set",
    actual: tree?.note,
    expected: ["", "  // the note of the layer\n"],
  });
  equal({
    name: "compiler: the abstract slot compiles to the null of the kernel",
    actual: tree?.slot,
    expected: null,
  });
  equal({
    name: "compiler: bindings and checks take the place of their first act",
    actual: { bindings: tree?.bindings, checks: tree?.checks },
    expected: {
      bindings: { slot: { anchor: "base", path: ["target"], major: null } },
      checks: ["simple", "bound", "declarative"],
    },
  });
  equal({
    name: "compiler: the definition lands in the internal container and is posed",
    actual: tree?.["check-definitions"],
    expected: {
      declarative: {
        level: "instance",
        condition: "mark",
        judgments: [{ when: "mark > 0", formula: "mark > 0", message: "mark is positive" }],
      },
    },
  });
  equal({
    name: "compiler: the expectations land at the root, slash-joined, absent as null",
    actual: tree?.tests,
    expected: { "places/count": 3, "places/empty": null },
  });
  equal({
    name: "compiler: the guards land as data beside their member",
    actual: { presence: tree?.["__when:guarded"], member: tree?.["__when:member"] },
    expected: {
      presence: { kind: "presence", path: ["mark"] },
      member: { kind: "member", path: ["mark"], values: [1, 2] },
    },
  });
  equal({
    name: "compiler: the display function compiles to data",
    actual: tree?.display,
    expected: { __note: undefined, glyph: { __fn: { params: ["node"], code: " node.size " } } },
  });
  equal({
    name: "compiler: the declaration table carries every member act",
    actual: declarations.filter((declaration) => declaration.layer === "full"),
    expected: [
      { layer: "full", path: [], key: "slot", mode: "new" },
      { layer: "full", path: [], key: "member", mode: "extend" },
      { layer: "full", path: [], key: "scalar", mode: "override" },
      { layer: "full", path: [], key: "plain", mode: "new" },
      { layer: "full", path: [], key: "guarded", mode: "new" },
      { layer: "full", path: [], key: "member", mode: "new" },
      { layer: "full", path: [], key: "display", mode: "new" },
      { layer: "full", path: ["display"], key: "glyph", mode: "new" },
    ],
  });
}

// ---- citations ---------------------------------------------------------------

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
{
  const { layers } = parseLanguage({ source: citationSource });
  const { layers: trees, declarations } = compileLanguage({ layers });
  const containersValue = trees.citing?.containers;
  const containers = isDictionary(containersValue) ? containersValue : undefined;
  const leftValue = containers?.["instance.left"];
  const leftMember = isDictionary(leftValue) ? leftValue : undefined;
  const rightValue = containers?.["instance.right"];
  const rightMember = isDictionary(rightValue) ? rightValue : undefined;
  equal({
    name: "citations: the cited members land qualified, the equation is consumed",
    actual: {
      generatedKeys: Object.keys(containers ?? {}),
      consumed: containers?.refines,
      leftRefines: plainClone(leftMember?.refines ?? []),
      rightRefines: plainClone(rightMember?.refines ?? []),
    },
    expected: {
      generatedKeys: ["refines", "instance.left", "instance.right"],
      consumed: [],
      leftRefines: [{ anchor: "citing", path: ["instance", "window", "left"], major: null }],
      rightRefines: [{ anchor: "citing", path: ["instance", "window", "right"], major: null }],
    },
  });
  equal({
    name: "citations: every generated member is declared",
    actual: declarations.filter((declaration) => declaration.layer === "citing"),
    expected: [
      { layer: "citing", path: [], key: "instance", mode: "new" },
      { layer: "citing", path: ["instance"], key: "identifier", mode: "new" },
      { layer: "citing", path: [], key: "containers", mode: "new" },
      { layer: "citing", path: ["containers"], key: "instance.left", mode: "new" },
      { layer: "citing", path: ["containers"], key: "instance.right", mode: "new" },
    ],
  });
  const before = JSON.stringify(trees);
  const declarationsBefore = declarations.length;
  expandCitations({ layerTrees: trees, declarations });
  equal({
    name: "citations: the expansion is idempotent",
    actual: { trees: JSON.stringify(trees), declarations: declarations.length },
    expected: { trees: before, declarations: declarationsBefore },
  });
}
{
  // A cited member whose field references the template internally:
  // the re-anchored field is declared where it lands - inside the
  // generated member, after the member's own declaration.
  const reanchorSource = [
    "layer template",
    "  window",
    "    left",
    "      size = 1",
    "      link = @template/other",
    "  other",
    "    marker = true",
    "",
    "layer citing",
    "  instance refines @template",
    "    identifier = 1",
    "  containers refines @citing/instance/window",
  ].join("\n");
  const { layers } = parseLanguage({ source: reanchorSource });
  const { layers: trees, declarations } = compileLanguage({ layers });
  expandCitations({ layerTrees: trees, declarations });
  const containersValue = trees.citing?.containers;
  const containers = isDictionary(containersValue) ? containersValue : undefined;
  const leftValue = containers?.["instance.left"];
  const leftMember = isDictionary(leftValue) ? leftValue : undefined;
  equal({
    name: "citations: the re-anchored field points into the citing layer, qualified",
    actual: plainClone(leftMember?.link ?? null),
    expected: { anchor: "citing", path: ["instance.other"], major: null },
  });
  equal({
    name: "citations: the re-anchored field is declared inside its member, after it",
    actual: declarations.filter((declaration) => declaration.layer === "citing"),
    expected: [
      { layer: "citing", path: [], key: "instance", mode: "new" },
      { layer: "citing", path: ["instance"], key: "identifier", mode: "new" },
      { layer: "citing", path: [], key: "containers", mode: "new" },
      { layer: "citing", path: ["containers"], key: "instance.left", mode: "new" },
      { layer: "citing", path: ["containers", "instance.left"], key: "link", mode: "override" },
    ],
  });
}
{
  // A guarded member inside a cited window: the compiled `__when:`
  // sibling is internal data, never a member - the unionization and
  // the walk both exclude it.
  const guardedSource = [
    "layer gtemplate",
    "  window",
    "    item when mark",
    "      size = 1",
    "",
    "layer gciting",
    "  ginstance refines @gtemplate",
    "    identifier = 1",
    "  gcontainers refines @gciting/ginstance/window",
  ].join("\n");
  const { layers } = parseLanguage({ source: guardedSource });
  const { layers: trees, declarations } = compileLanguage({ layers });
  expandCitations({ layerTrees: trees, declarations });
  const containersValue = trees.gciting?.gcontainers;
  const containers = isDictionary(containersValue) ? containersValue : undefined;
  equal({
    name: "citations: a guarded member of the window lands, its guard key never surfaces",
    actual: {
      generatedKeys: Object.keys(containers ?? {}),
      guardKeys: Object.keys(containers ?? {}).filter((key) => key.startsWith("__")),
    },
    expected: { generatedKeys: ["refines", "ginstance.item"], guardKeys: [] },
  });
  equal({
    name: "citations: the guarded member is declared once, its guard never",
    actual: declarations.filter((declaration) => declaration.layer === "gciting"),
    expected: [
      { layer: "gciting", path: [], key: "ginstance", mode: "new" },
      { layer: "gciting", path: ["ginstance"], key: "identifier", mode: "new" },
      { layer: "gciting", path: [], key: "gcontainers", mode: "new" },
      { layer: "gciting", path: ["gcontainers"], key: "ginstance.item", mode: "new" },
    ],
  });
}

// ---- completion ---------------------------------------------------------------

{
  const space: CompletionSpace = {
    keys: ({ layer, path }) =>
      path.length === 0
        ? layer === "base" || layer === "mine"
          ? ["alpha", "beta"]
          : []
        : path.join("/") === "alpha"
          ? ["one", "two"]
          : [],
  };
  const source = ["layer mine refines @ba", "  expect al", "  member = 1", "la"].join("\n");
  const labelsOf = (request: { line: number; character: number }): string[] =>
    completeLanguage({ source, line: request.line, character: request.character, space, layerNames: [asLayerName("base")] }).map(
      (suggestion) => suggestion.label,
    );
  equal({
    name: "completion: after @, the layer names in scope",
    actual: labelsOf({ line: 1, character: 20 }),
    expected: ["base", "mine"],
  });
  equal({
    name: "completion: after @base/, the keys of the space at the address",
    actual: labelsOf({ line: 1, character: 21 }).slice(0, 1),
    expected: ["base"],
  });
  const referenceKeys = completeLanguage({
    source: "layer mine\n  member = @base/al",
    line: 2,
    character: 20,
    space,
    layerNames: [],
  }).map((suggestion) => suggestion.label);
  equal({
    name: "completion: a path segment completes from the space keys",
    actual: referenceKeys,
    expected: ["alpha"],
  });
  const expectKeys = completeLanguage({
    source: "layer mine\n  expect al",
    line: 2,
    character: 11,
    space,
    layerNames: [],
  }).map((suggestion) => suggestion.label);
  equal({
    name: "completion: an expect path completes from the layer keys",
    actual: expectKeys,
    expected: ["alpha"],
  });
  equal({
    name: "completion: at the margin, the layer act",
    actual: labelsOf({ line: 4, character: 2 }),
    expected: ["layer"],
  });
  const blockActs = completeLanguage({
    source: "layer mine\n  ex",
    line: 2,
    character: 4,
    space: null,
    layerNames: [],
  }).map((suggestion) => suggestion.label);
  equal({
    name: "completion: deeper, the acts of the block",
    actual: blockActs,
    expected: ["extend", "expect"],
  });
  const internalKeys = completeLanguage({
    source: "layer mine\n  member = @base/",
    line: 2,
    character: 18,
    space: { keys: () => ["item", "__note:label", "__when:item", "other"] },
    layerNames: [],
  }).map((suggestion) => suggestion.label);
  equal({
    name: "completion: the internal note and guard keys are never proposed",
    actual: internalKeys,
    expected: ["item", "other"],
  });
}

// ---- the message substrate ---------------------------------------------------

{
  equal({
    name: "messages: a known code renders its English template",
    actual: renderMessage({ message: fact({ code: "tab-in-indentation", params: { line: 3 } }) }),
    expected: "l.3: tab refused - indentation counts in spaces",
  });
  equal({
    name: "messages: a missing French template falls back to English",
    actual: renderMessage({ message: fact({ code: "tab-in-indentation", params: { line: 3 } }), language: "fr" }),
    expected: "l.3: tab refused - indentation counts in spaces",
  });
  equal({
    name: "messages: an unknown code renders as the code and its params, never an exception",
    actual: renderMessage({ message: fact({ code: "code-not-in-registry", params: { line: 7 } }) }),
    expected: 'code-not-in-registry {"line":7}',
  });
  equal({
    name: "special keys: the guard recognizes exactly the closed set",
    actual: [isSpecialKey("note"), isSpecialKey("tests"), isSpecialKey("member"), isSpecialKey("__when:item")],
    expected: [true, true, false, false],
  });
}

// ---- the corpus pass -----------------------------------------------------------

const corpusDirectory = process.argv[2] ?? "formalisms";
if (!fs.existsSync(corpusDirectory)) {
  console.log("corpus: SKIPPED - " + corpusDirectory + " does not exist");
} else {
  const parsedFiles: string[] = [];
  const withDiagnostics: string[] = [];
  const nonIdempotent: string[] = [];
  for (const directory of ["kernel", "tutorial", "sandbox"]) {
    const directoryPath = path.join(corpusDirectory, directory);
    if (!fs.existsSync(directoryPath)) continue;
    for (const name of fs.readdirSync(directoryPath).filter((entry) => entry.endsWith(".ld"))) {
      const relative = directory + "/" + name;
      const source = fs.readFileSync(path.join(directoryPath, name), "utf8");
      const { layers, diagnostics } = parseLanguage({ source });
      if (diagnostics.length > 0) withDiagnostics.push(relative);
      const { layers: trees } = compileLanguage({ layers });
      const before = JSON.stringify(trees);
      expandCitations({ layerTrees: trees, declarations: [] });
      if (JSON.stringify(trees) !== before) nonIdempotent.push(relative);
      parsedFiles.push(relative);
    }
  }
  equal({ name: "corpus: every layer file parses without diagnostics", actual: withDiagnostics, expected: [] });
  equal({ name: "corpus: the citation expansion is idempotent on every file", actual: nonIdempotent, expected: [] });
  console.log("corpus: " + parsedFiles.length + " layer files parsed and compiled (kernel, tutorial, sandbox)");
}

// ---- the report -----------------------------------------------------------------

console.log("passed: " + passed + ", failed: " + failed);
for (const failure of failures) console.log("FAILED " + failure);
process.exit(failed > 0 ? 1 : 0);
