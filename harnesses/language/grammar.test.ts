import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, it } from "node:test";
import { tokenizeLanguage } from "../../src/domain/language/tokenizer.ts";
import type { LanguageToken, LanguageTokenKind } from "../../src/domain/language/tokenizer.ts";

// The grammar-versus-corpus harness (item 45, original #298): the
// TextMate grammar of the VS Code extension is validated against the
// workshop's WHOLE corpus through the REAL tokenizer - every token the
// tokenizer produces is claimed by at least one rule of the grammar
// (no token is invisible to the highlighting), and every rule is
// exercised by the corpus (no dead rule shipped). The manifest's
// contract is pinned beside it: zero dependencies, zero code, the
// documented version equal to the shipped one. The grammar's regexes
// are deliberately written in the subset Oniguruma and JavaScript
// RegExp share, so this harness executes the very patterns VS Code
// will - the validation is real, not a shape check.

/** The extension manifest, read as it ships. */
const MANIFEST = JSON.parse(readFileSync("editors/vscode/package.json", "utf8")) as {
  version: string;
  dependencies?: unknown;
  extensionDependencies?: unknown;
  main?: unknown;
  contributes?: { languages?: unknown[]; grammars?: unknown[] };
};

/** The repository's own manifest: the version the site ships. */
const APP_MANIFEST = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

/** The TextMate grammar, read as it ships. */
const GRAMMAR = JSON.parse(readFileSync("editors/vscode/syntaxes/ld.tmLanguage.json", "utf8")) as {
  scopeName: string;
  repository: Record<string, { name?: string; match?: string; begin?: string; patterns?: { name?: string; match?: string }[] }>;
};

/** The parser's closed keyword set, read from the parser's own source:
 * every `*_KEYWORD` named constant of src/domain/language/parser.ts. */
function parserKeywords(): string[] {
  const source = readFileSync("src/domain/language/parser.ts", "utf8");
  const keywords = [...source.matchAll(/^const [A-Z]+_KEYWORD = "([a-z]+)";$/gm)].map((match) => match[1] ?? "");
  assert.ok(keywords.length > 0, "expected the parser to declare its keywords as named constants");
  return [...keywords].sort();
}

/** The parser's closed keyword set, sorted once. */
const LANGUAGE_KEYWORDS: readonly string[] = parserKeywords();

/** Every .ld file of the corpus, walked recursively. */
function corpusSources(): string[] {
  const sources: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory)) {
      const path = `${directory}/${entry}`;
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (path.endsWith(".ld")) {
        sources.push(path);
      }
    }
  };
  walk("formalisms");
  assert.ok(sources.length > 0, "expected the corpus to carry .ld sources");
  return sources;
}

/** One compiled rule of the grammar: its scope name and its RegExp. */
interface CompiledRule {
  readonly scope: string;
  readonly pattern: RegExp;
}

/** Compiles every match rule and every begin rule of the grammar's repository. */
function compiledRules(): CompiledRule[] {
  const rules: CompiledRule[] = [];
  for (const [key, rule] of Object.entries(GRAMMAR.repository)) {
    if (typeof rule.match === "string") {
      rules.push({ scope: rule.name ?? `#${key}`, pattern: new RegExp(rule.match) });
    }
    // A begin/end rule (the string, the code block) is claimed through
    // its BEGIN pattern: the harness reconstructs the token's source
    // form (quoted, bracketed) and the begin must match it.
    if (typeof rule.begin === "string") {
      rules.push({ scope: rule.name ?? `#${key}`, pattern: new RegExp(rule.begin) });
    }
    for (const nested of rule.patterns ?? []) {
      if (typeof nested.match === "string") {
        rules.push({ scope: nested.name ?? `#${key}`, pattern: new RegExp(nested.match) });
      }
    }
  }
  assert.ok(rules.length >= 8, "expected the grammar to carry its match rules");
  return rules;
}

/** The scope a token's reconstructed source form must be claimed by. */
const KIND_SCOPES: Readonly<Record<LanguageTokenKind, string>> = {
  note: "comment.line.double-slash.ld",
  string: "string.quoted.double.ld",
  code: "meta.embedded.block.ld",
  id: "variable.other.ld",
  number: "constant.numeric.ld",
  "@": "entity.name.namespace.ld",
  "->": "keyword.operator.arrow.ld",
  "=": "keyword.operator.comparison.ld",
  ">": "keyword.operator.comparison.ld",
  "<": "keyword.operator.comparison.ld",
  ">=": "keyword.operator.comparison.ld",
  "<=": "keyword.operator.comparison.ld",
  "!=": "keyword.operator.comparison.ld",
  ",": "punctuation.separator.comma.ld",
  "/": "punctuation.separator.slash.ld",
  "[": "punctuation.section.brackets.ld",
  "]": "punctuation.section.brackets.ld",
  "(": "punctuation.section.parens.ld",
  ")": "punctuation.section.parens.ld",
  "{": "punctuation.section.braces.ld",
  "}": "punctuation.section.braces.ld",
};

/** Rebuilds the source form a rule must match for one token. */
function sourceFormOf(token: LanguageToken): string {
  switch (token.kind) {
    case "string":
      return `"${token.text}"`;
    case "code":
      return `[[${token.text}]]`;
    default:
      return token.text;
  }
}

/** Every rule that claims one reconstructed token, by scope name. */
function claimingRules(rules: readonly CompiledRule[], text: string): CompiledRule[] {
  return rules.filter((rule) => rule.pattern.test(text));
}

void describe("the VS Code extension manifest (item 45)", () => {
  void it("is zero-dependency, zero-code data", () => {
    assert.equal(MANIFEST.dependencies, undefined, "the extension must declare no dependency");
    assert.equal(MANIFEST.extensionDependencies, undefined, "the extension must extend nothing");
    assert.equal(MANIFEST.main, undefined, "the extension ships no code, only the grammar data");
  });

  void it("documents the version it ships - the repository's own", () => {
    assert.equal(MANIFEST.version, APP_MANIFEST.version, "the extension version must equal the repository's version");
  });

  void it("wires the language to the grammar it serves", () => {
    const language = MANIFEST.contributes?.languages?.[0] as { id: string; extensions: string[] } | undefined;
    const grammar = MANIFEST.contributes?.grammars?.[0] as { language: string; scopeName: string; path: string } | undefined;
    assert.ok(language !== undefined, "expected a language contribution");
    assert.equal(language.id, "ld");
    assert.deepEqual(language.extensions, [".ld"]);
    assert.ok(grammar !== undefined, "expected a grammar contribution");
    assert.equal(grammar.language, language.id);
    assert.equal(grammar.scopeName, GRAMMAR.scopeName);
  });
});

void describe("the TextMate grammar over the whole corpus (item 45)", () => {
  const rules = compiledRules();
  const corpus = corpusSources();

  /** All tokens of one corpus file, through the REAL tokenizer. */
  function tokensOf(path: string): LanguageToken[] {
    const tokenized = tokenizeLanguage({ source: readFileSync(path, "utf8") });
    assert.equal(tokenized.diagnostic, null, `the corpus file ${path} must tokenize clean`);
    return tokenized.tokens;
  }

  void it("claims every token of every corpus source", () => {
    const missing: string[] = [];
    for (const path of corpus) {
      const tokens = tokensOf(path);
      for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        if (token === undefined) {
          continue;
        }
        // The @ marker is emitted as its own token, but the grammar
        // claims the WHOLE namespace reference (`@owner/name`) as one
        // entity: the token's source form is the marker plus the id
        // that follows it in the token stream.
        let form = sourceFormOf(token);
        if (token.kind === "@") {
          const next = tokens[index + 1];
          form = next !== undefined && next.kind === "id" ? `@${next.text}` : "@";
        }
        const expectedScope = KIND_SCOPES[token.kind];
        const claims = claimingRules(rules, form);
        // An id may legitimately be claimed by the keyword rule instead
        // of the identifier rule - both are the language's own surface.
        const covered = token.kind === "id"
          ? claims.some((rule) => rule.scope === "variable.other.ld" || rule.scope === "keyword.control.ld")
          : claims.some((rule) => rule.scope === expectedScope);
        if (!covered) {
          missing.push(`${path}: the ${token.kind} token "${token.text}" is not claimed by ${expectedScope}`);
        }
      }
    }
    assert.deepEqual(missing, [], "every corpus token must be claimed by the grammar");
  });

  void it("exercises every rule of the grammar - no dead rule ships", () => {
    const exercised = new Set<string>();
    /** The claimable source forms of the whole corpus. */
    const forms: string[] = [];
    for (const path of corpus) {
      const tokens = tokensOf(path);
      for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        if (token === undefined) {
          continue;
        }
        let form = sourceFormOf(token);
        if (token.kind === "@") {
          const next = tokens[index + 1];
          form = next !== undefined && next.kind === "id" ? `@${next.text}` : "@";
        }
        forms.push(form);
      }
    }
    // The one construct today's corpus does not write: the display
    // code block ([[ ... ]]) is part of the language (the tokenizer's
    // own code kind) but no kernel formalism uses it yet. The rule
    // stays shipped and is exercised here by a synthetic form - the
    // exception is named, never silent.
    forms.push("[[container.size > 0]]");
    for (const form of forms) {
      for (const rule of claimingRules(rules, form)) {
        exercised.add(rule.scope);
      }
    }
    const dead = rules.map((rule) => rule.scope).filter((scope) => !exercised.has(scope));
    assert.deepEqual(dead, [], "every rule of the grammar must match some corpus token");
  });

  void it("carries the parser's closed keyword set, whole and no more", () => {
    const keywordRule = GRAMMAR.repository.keyword;
    assert.ok(typeof keywordRule?.match === "string", "expected the keyword rule");
    const pattern = new RegExp(keywordRule.match);
    for (const keyword of LANGUAGE_KEYWORDS) {
      assert.ok(pattern.test(keyword), `the keyword rule must claim "${keyword}"`);
    }
    // No more: the rule's alternatives are exactly the parser's set.
    const alternation = keywordRule.match.match(/\(\?:([^)]+)\)/)?.[1] ?? "";
    assert.deepEqual(alternation.split("|").sort(), [...LANGUAGE_KEYWORDS], "the keyword rule's alternatives must equal the parser's keyword set");
    // A keyword is a whole word of the grammar's own alphabet: an id
    // fragment like "fill-in" or "binding" is an id, never a keyword.
    assert.equal(pattern.test("fill-in"), false, "an id fragment after a hyphen is not a keyword");
    assert.equal(pattern.test("binding"), false, "an id containing a keyword is not a keyword");
  });
});
