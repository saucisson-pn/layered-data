import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tokenizeLanguage, type LanguageTokenKind } from "../../src/domain/language/tokenizer.ts";

// Anchor tests of the tokenizer: synthetic braces from indentation,
// comment lines as data (held notes), and one regression-failing
// assertion per diagnostic verdict.

function kindsOf(source: string): LanguageTokenKind[] {
  const { tokens, diagnostic } = tokenizeLanguage({ source });
  assert.equal(diagnostic, null);
  return tokens.map((token) => token.kind);
}


// Property tier: a generated well-formed source tokenizes totally, with
// balanced synthetic braces and in-range line numbers. Deterministic
// pseudo-random generator (linear congruential), so the property is
// reproducible.
const RANDOM_MULTIPLIER = 1103515245;
const RANDOM_INCREMENT = 12345;
const RANDOM_MODULUS = 2147483648;
const PROPERTY_ITERATIONS = 100;
const PROPERTY_SEED = 29;
const INDENT_WIDTH = 2;
const MAX_MARGIN = 8;
const MAX_GENERATED_LINES = 8;
const INDENT_PROBABILITY = 1 / 3;
const POP_PROBABILITY = 2 / 3;

/** Deterministic pseudo-random generator (linear congruential) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * RANDOM_MULTIPLIER + RANDOM_INCREMENT) % RANDOM_MODULUS;
    return state / RANDOM_MODULUS;
  };
}

const VALUE_FORMS = ["1", "-2.5", '"txt"', "true"];

void describe("tokenizer", () => {
  void it("opens and closes blocks on indentation with synthetic braces", () => {
    assert.deepEqual(kindsOf("a\n  b = 1\nc\n"), ["id", "{", "id", "=", "number", "}", "id"]);
  });
  void it("carries a comment line as a note token and holds a deeper comment", () => {
    const { tokens, diagnostic } = tokenizeLanguage({ source: "a\n  // held\n  b = 1\n// top\n" });
    assert.equal(diagnostic, null);
    assert.deepEqual(tokens.map((token) => token.kind), ["id", "{", "note", "id", "=", "number", "}", "note"]);
    const notes = tokens.filter((token) => token.kind === "note").map((token) => token.text);
    assert.deepEqual(notes, ["  // held", "// top"]);
  });
  void it("keeps empty lines transparent, a body tab as whitespace and strips CRLF returns", () => {
    assert.deepEqual(kindsOf("a\n\n  b = 1\t\n"), ["id", "{", "id", "=", "number", "}"]);
    assert.deepEqual(kindsOf("a\r\n  b = 1\r\n"), ["id", "{", "id", "=", "number", "}"]);
  });
  void it("scans strings, numbers and every operator kind as written", () => {
    const { tokens, diagnostic } = tokenizeLanguage({ source: 'a = "s" -3 >= -0.5 <= -> @x/y [1, 2] (<>) !=\n' });
    assert.equal(diagnostic, null);
    assert.deepEqual(
      tokens.map((token) => [token.kind, token.text]),
      [
        ["id", "a"], ["=", "="], ["string", "s"], ["number", "-3"], [">=", ">="], ["number", "-0.5"], ["<=", "<="],
        ["->", "->"], ["@", "@"], ["id", "x"], ["/", "/"], ["id", "y"], ["[", "["], ["number", "1"],
        [",", ","], ["number", "2"], ["]", "]"], ["(", "("], ["<", "<"], [">", ">"], [")", ")"], ["!=", "!="],
      ],
    );
  });
  void it("flushes a held note at the end of the text", () => {
    const { tokens, diagnostic } = tokenizeLanguage({ source: "a\n  // held\n" });
    assert.equal(diagnostic, null);
    assert.deepEqual(tokens.map((token) => [token.kind, token.text]), [["id", "a"], ["note", "  // held"]]);
  });
  void it("drops a trailing comment after code on the same line", () => {
    assert.deepEqual(kindsOf("a = 1 // held\n"), ["id", "=", "number"]);
  });
  void it("refuses a tab in the indentation", () => {
    const { diagnostic } = tokenizeLanguage({ source: "a\n\tb = 1\n" });
    assert.equal(diagnostic?.code, "tab-in-indentation");
  });
  void it("refuses a return to a width never opened", () => {
    const { diagnostic } = tokenizeLanguage({ source: "a\n    b = 1\n  c\n" });
    assert.equal(diagnostic?.code, "inconsistent-indentation");
  });
  void it("refuses a brace in the source", () => {
    const { diagnostic } = tokenizeLanguage({ source: "a = {\n" });
    assert.equal(diagnostic?.code, "brace-in-source");
  });
  void it("refuses an unterminated string", () => {
    const { diagnostic } = tokenizeLanguage({ source: 'a = "open\n' });
    assert.equal(diagnostic?.code, "unterminated-string");
  });
  void it("refuses an unexpected character", () => {
    const { diagnostic } = tokenizeLanguage({ source: "a = ?\n" });
    assert.equal(diagnostic?.code, "unexpected-character");
  });
  void it("carries a display body as a code token", () => {
    const { tokens, diagnostic } = tokenizeLanguage({ source: "a = [[ x + 1 ]]\n" });
    assert.equal(diagnostic, null);
    const codeToken = tokens.find((token) => token.kind === "code");
    assert.equal(codeToken?.text, " x + 1 ");
  });
  void it("refuses an unterminated display body", () => {
    const { diagnostic } = tokenizeLanguage({ source: "a = [[ open\n" });
    assert.equal(diagnostic?.code, "unterminated-code");
  });
  void it("property: generated well-formed sources tokenize totally with balanced synthetic braces", () => {
    const random = makeRandom(PROPERTY_SEED);
    for (let index = 0; index < PROPERTY_ITERATIONS; index += 1) {
      const margins = [0];
      const topMargin = (): number => margins[margins.length - 1] ?? 0;
      const lineCount = 1 + Math.floor(random() * MAX_GENERATED_LINES);
      const lines: string[] = [];
      for (let lineIndex = 0; lineIndex < lineCount; lineIndex += 1) {
        const roll = random();
        if (roll < INDENT_PROBABILITY && topMargin() + INDENT_WIDTH <= MAX_MARGIN) margins.push(topMargin() + INDENT_WIDTH);
        else if (roll < POP_PROBABILITY && margins.length > 1) margins.pop();
        const margin = topMargin();
        const value = VALUE_FORMS[Math.floor(random() * VALUE_FORMS.length)] ?? "1";
        lines.push(" ".repeat(margin) + "k" + lineIndex + " = " + value);
      }
      const source = lines.join("\n") + "\n";
      const { tokens, diagnostic } = tokenizeLanguage({ source });
      assert.equal(diagnostic, null, `generated source failed: ${JSON.stringify(source)}`);
      const opens = tokens.filter((token) => token.kind === "{").length;
      const closes = tokens.filter((token) => token.kind === "}").length;
      assert.equal(opens, closes, `unbalanced synthetic braces in: ${JSON.stringify(source)}`);
      for (const token of tokens) {
        assert.ok(token.line >= 1 && token.line <= lineCount, `line out of range: ${token.line}`);
      }
    }
  });
});
