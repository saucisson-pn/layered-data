// The .ld language: the parser.
//
// A linear recursive descent over the tokens of the tokenizer. The
// language value types carry the acts exactly as written: the written
// names become domain identifiers only in the compiler (the parse
// boundary), never here.
//
// Analysis errors are verdicts, never exceptions: the exported
// surface is total and returns typed diagnostics. Internally the
// recursive walk unwinds through one private control-flow signal
// caught at the boundary - it never escapes the module; the surface
// stays total.

import { fact, type MessageFact } from "../messages.ts";
import { asLayerName, type LayerName } from "../identifiers.ts";
import { type LanguageToken, tokenizeLanguage } from "./tokenizer.ts";

/** The whole source text of one formalism: branded where an external
 * boundary reads it, never a bare string downstream of that boundary. */
export type SourceText = string & { readonly brand: "SourceText" };

/** Brands a source text at a boundary; the caller has read the text. */
export function asSourceText(value: string): SourceText {
  return value as SourceText;
}

// ---- the written forms of the language --------------------------------

/** A written value: a literal, a reference (`@anchor/path`, `@layer`),
 * a list, or the display function (`fn (parameters) [[ code ]]` - the one
 * code slot of the language, legal only inside a `display` block of a
 * view). */
export type LanguageValue =
  | { kind: "literal"; value: string | number | boolean | null }
  | {
      /** `@anchor/first/second` - "R" when a path follows, "LR" for a
       * bare layer reference. */
      kind: "reference";
      referenceClass: "R" | "LR";
      segments: string[];
      major: number | null;
    }
  | { kind: "list"; items: LanguageValue[] }
  | { kind: "fn"; parameters: string[]; code: string };

/** The declaration modes of the members: exactly the three gestures
 * the measured ontology kept. */
export type DeclarationMode = "new" | "extend" | "override";

/** A display guard: `when mark` (presence), `when mark in [1, 2]`
 * (closed set), or `when (mark > 0)` (comparison). */
export type DisplayGuard =
  | { kind: "presence"; path: string[] }
  | { kind: "member"; path: string[]; values: LanguageValue[] }
  | {
      kind: "compare";
      path: string[];
      operator: ">" | "<" | ">=" | "<=" | "=" | "!=";
      value: LanguageValue;
    };

/** One written judgment of a check definition: an optional `when`
 * condition, the closed formula, the message template. */
export interface LanguageJudgment {
  when: string | null;
  formula: string;
  message: string;
}

/** One declared act of the language, as written. The optional `notes`
 * carry the comment lines that documented the act. */
export type LanguageAct =
  | {
      kind: "bind";
      slot: string;
      value: LanguageValue;
      line: number;
      notes?: string[];
    }
  | { kind: "check"; labels: string[]; line: number; notes?: string[] }
  | {
      /** `check name { ... }` - the DEFINITION: one check, its level,
       * an optional condition slot, and its judgments. The act
       * desugars into the internal `check-definitions` container; the
       * container itself is never addressed as a key. A definition is
       * also a pose: the name lands among the check tags. */
      kind: "check-definition";
      name: string;
      level: string;
      condition: string | null;
      judgments: LanguageJudgment[];
      line: number;
      notes?: string[];
    }
  | {
      /** `expect path/key = value` or `expect path/key absent` - the
       * embedded test contract of a layer. */
      kind: "expect";
      path: string[];
      key: string;
      value: LanguageValue | null;
      line: number;
      notes?: string[];
    }
  | {
      kind: "member";
      key: string;
      mode: DeclarationMode;
      refines: LanguageValue[] | null;
      value: LanguageValue | null;
      block: LanguageAct[] | null;
      guard: DisplayGuard | null;
      line: number;
      notes?: string[];
    };

/** One written layer: its name, its optional refines, its acts, and
 * the comment lines that precede it. */
export interface LanguageLayer {
  name: LayerName;
  refines: LanguageValue[] | null;
  acts: LanguageAct[];
  line: number;
  notes?: string[];
}

/** The verdict of the parse: the layers and the diagnostics. */
export interface ParsedLanguage {
  layers: LanguageLayer[];
  diagnostics: MessageFact[];
}

/** The private control-flow signal of the walk: it unwinds the
 * recursive descent and is caught at the boundary of parseLanguage -
 * it never escapes the module. */
class InterruptSignal extends Error {
  readonly diagnostic: MessageFact;
  constructor(diagnostic: MessageFact) {
    // The code doubles as the signal message: the boundary catch
    // reads the fact, never the Error surface - but the thrown value
    // is a real Error, as the only-throw-error rule demands.
    super(diagnostic.code);
    this.diagnostic = diagnostic;
  }
}

/** The line a diagnostic carries when no token is at hand: zero, the
 * line numbers being 1-based. */
const UNKNOWN_LINE = 0;

/** The depth a list value may nest to: deeper sources are refused with
 * a verdict instead of exhausting the call stack (totality, D1). */
const MAX_VALUE_NESTING_DEPTH = 100;

/** The level a check definition carries when the writing names none. */
const DEFAULT_CHECK_LEVEL = "root";

/** The depth a block may nest to (the `key {` recursion): deeper
 * sources are refused with a verdict instead of exhausting the call
 * stack (totality, D1). */
const MAX_BLOCK_NESTING_DEPTH = 100;

/** The comparison operators a display guard writes. */
const COMPARISON_OPERATORS: readonly string[] = [">", "<", ">=", "<=", "=", "!="];

/** Type guard: is this token kind one of the comparison operators? */
function isComparisonOperator(kind: string): kind is ComparisonOperator {
  return COMPARISON_OPERATORS.includes(kind);
}

/** A comparison operator of the display guards. */
type ComparisonOperator = ">" | "<" | ">=" | "<=" | "=" | "!=";

/** The `fn` value is legal only inside a `display` block: the parser
 * tracks the depth of `display` blocks it is currently inside. */
const DISPLAY_BLOCK_KEY = "display";

// ---- the grammar keywords --------------------------------------------------
// Every keyword of the writing is a named constant: the walk compares
// token texts against these, never against inline literals.
const THEN_KEYWORD = "then";
const TRUE_KEYWORD = "true";
const FALSE_KEYWORD = "false";
const FN_KEYWORD = "fn";
const ABSENT_KEYWORD = "absent";
const IN_KEYWORD = "in";
const WHEN_KEYWORD = "when";
const REFINES_KEYWORD = "refines";
const EXPECT_KEYWORD = "expect";
const EXTEND_KEYWORD = "extend";
const OVERRIDE_KEYWORD = "override";
const ABSTRACT_KEYWORD = "abstract";
const BIND_KEYWORD = "bind";
const CHECK_KEYWORD = "check";
const LAYER_KEYWORD = "layer";
const FORMULA_FIELD = "formula";
const MESSAGE_FIELD = "message";
const LEVEL_FIELD = "level";
const CONDITION_FIELD = "condition";
const JUDGMENT_FIELD = "judgment";

/** Parse a .ld source into layers. Total: the tokens and the grammar
 * produce typed diagnostics, never exceptions. */
export function parseLanguage({ source }: { source: string }): ParsedLanguage {
  const layers: LanguageLayer[] = [];
  const { tokens, diagnostic } = tokenizeLanguage({ source });
  if (diagnostic !== null) return { layers, diagnostics: [diagnostic] };

  // ---- the walk
  let position = 0;
  let displayDepth = 0;
  // The verdicts the walk collects without stopping: a swallow is a
  // silence, and the parse boundary never stays silent (the value
  // keeps its shape; the diagnostic says what the text could not
  // give).
  const collected: MessageFact[] = [];
  const peek = (): LanguageToken | undefined => tokens[position];
  const peekAt = (offset: number): LanguageToken | undefined => tokens[position + offset];
  const eat = (expectedKind: string): LanguageToken => {
    const token = tokens[position];
    if (token === undefined || token.kind !== expectedKind) {
      throw new InterruptSignal(
        fact({ code: "token-expected", parameters: {
          line: token?.line ?? UNKNOWN_LINE,
          expected: expectedKind,
          got: token?.text ?? "end",
        } }),
      );
    }
    position++;
    return token;
  };
  const eatKey = (): string => {
    const token = tokens[position];
    if (token === undefined || (token.kind !== "id" && token.kind !== "string")) {
      throw new InterruptSignal(
        fact({ code: "name-expected", parameters: { line: token?.line ?? UNKNOWN_LINE, got: token?.text ?? "end" } }),
      );
    }
    position++;
    return token.text;
  };
  // The name of a declared layer (rebuild item 30, ADR-0106): a bare
  // identifier for the kernel's own formalisms, `@owner/name` for a
  // user formalism. The token shape is judged here; the name rules
  // (formalismNames.ts) judge the same text at the server boundaries.
  const parseLayerName = (): string => {
    const marker = tokens[position];
    if (marker === undefined || marker.kind !== "@") {
      return eat("id").text;
    }
    const owner = tokens[position + 1];
    const separator = tokens[position + 2];
    const layerToken = tokens[position + 3];
    if (owner?.kind !== "id" || separator?.kind !== "/" || layerToken?.kind !== "id") {
      throw new InterruptSignal(
        fact({ code: "layer-name-expected", parameters: { line: marker.line, got: "@ " + (owner?.text ?? "") } }),
      );
    }
    position += 4;
    return `@${owner.text}/${layerToken.text}`;
  };
  const readStringField = ({ field, line }: { field: string; line: number }): string => {
    eat("=");
    const value = parseValue();
    if (value.kind !== "literal" || typeof value.value !== "string") {
      throw new InterruptSignal(fact({ code: "definition-string-expected", parameters: { line, field } }));
    }
    return value.value;
  };

  // ---- values
  const parseReference = (): LanguageValue => {
    eat("@");
    const segments = [eat("id").text];
    while (peek()?.kind === "/") {
      position++;
      segments.push(eat("id").text);
    }
    // A major pin (`@user/name@2`, rebuild plan items 32 and 34): the
    // second `@` is a version suffix, never a nested reference.
    let major: number | null = null;
    if (peek()?.kind === "@" && peekAt(1)?.kind === "number") {
      position++;
      const pinToken = eat("number");
      const parsed = Number(pinToken.text);
      if (Number.isInteger(parsed) && parsed >= 0) major = parsed;
      else {
        // The pin that is not a non-negative integer pins nothing:
        // the drop is spoken, never swallowed.
        collected.push(fact({ code: "major-pin-integer-expected", parameters: { line: pinToken.line, got: pinToken.text } }));
      }
    }
    return {
      kind: "reference",
      referenceClass: segments.length > 1 ? "R" : "LR",
      segments,
      major,
    };
  };
  // The parent order IS the consultation order: the closure walks the
  // list as written and first-wins depends on it. The silent `then`
  // names the priority: it reads in the writing.
  const parseReferences = (): LanguageValue[] => {
    const references: LanguageValue[] = [parseReference()];
    while (peek()?.kind === "id" && peek()?.text === THEN_KEYWORD) {
      position++;
      references.push(parseReference());
    }
    return references;
  };
  const parseLiteralValue = ({ token }: { token: LanguageToken }): LanguageValue | null => {
    if (token.kind === "string") { position++; return { kind: "literal", value: token.text }; }
    if (token.kind === "number") {
      position++;
      const parsed = Number(token.text);
      if (!Number.isFinite(parsed)) {
        collected.push(fact({ code: "malformed-number", parameters: { line: token.line, literal: token.text } }));
      }
      return { kind: "literal", value: parsed };
    }
    if (token.kind === "id" && token.text === TRUE_KEYWORD) { position++; return { kind: "literal", value: true }; }
    if (token.kind === "id" && token.text === FALSE_KEYWORD) { position++; return { kind: "literal", value: false }; }
    return null;
  };
  // The nesting depth of the value being parsed: lists nest through
  // parseValue, and the guard keeps the recursion finite.
  let valueNestingDepth = 0;
  const parseNestedList = ({ token }: { token: LanguageToken }): LanguageValue => {
    if (valueNestingDepth >= MAX_VALUE_NESTING_DEPTH) {
      throw new InterruptSignal(
        fact({ code: "nesting-too-deep", parameters: { line: token.line, limit: MAX_VALUE_NESTING_DEPTH } }),
      );
    }
    valueNestingDepth++;
    try {
      return parseListValue();
    } finally {
      valueNestingDepth--;
    }
  };
  const parseListValue = (): LanguageValue => {
    position++;
    const items: LanguageValue[] = [];
    if (peek()?.kind !== "]") {
      while (true) {
        items.push(parseValue());
        if (peek()?.kind === ",") { position++; continue; }
        break;
      }
    }
    eat("]");
    return { kind: "list", items };
  };
  const parseFnValue = ({ token }: { token: LanguageToken }): LanguageValue => {
    if (displayDepth === 0) {
      throw new InterruptSignal(fact({ code: "function-outside-display", parameters: { line: token.line } }));
    }
    position++;
    eat("(");
    const parameters: string[] = [];
    if (peek()?.kind !== ")") {
      while (true) {
        parameters.push(eat("id").text);
        if (peek()?.kind === ",") { position++; continue; }
        break;
      }
    }
    eat(")");
    const code = eat("code");
    return { kind: "fn", parameters, code: code.text };
  };
  const parseValue = (): LanguageValue => {
    const token = peek();
    if (token === undefined) {
      throw new InterruptSignal(fact({ code: "value-expected", parameters: { line: UNKNOWN_LINE, got: "end" } }));
    }
    const literal = parseLiteralValue({ token });
    if (literal !== null) return literal;
    if (token.kind === "@") return parseReference();
    if (token.kind === "[") return parseNestedList({ token });
    if (token.kind === "id" && token.text === FN_KEYWORD && peekAt(1)?.kind === "(") return parseFnValue({ token });
    throw new InterruptSignal(fact({ code: "value-expected", parameters: { line: token.line, got: token.text } }));
  };

  // ---- a display guard
  const parseGuard = (): DisplayGuard => {
    // The comparison form: ( path operator value ).
    if (peek()?.kind === "(") {
      position++;
      const segments = [eat("id").text];
      while (peek()?.kind === "/") {
        position++;
        segments.push(eat("id").text);
      }
      const operatorToken = peek();
      if (operatorToken === undefined || !isComparisonOperator(operatorToken.kind)) {
        throw new InterruptSignal(
          fact({ code: "comparison-operator-expected", parameters: {
            line: operatorToken?.line ?? UNKNOWN_LINE,
            got: operatorToken?.text ?? "end",
          } }),
        );
      }
      position++;
      const value = parseValue();
      eat(")");
      return {
        kind: "compare",
        path: segments,
        operator: operatorToken.kind,
        value,
      };
    }
    const segments = [eat("id").text];
    while (peek()?.kind === "/") {
      position++;
      segments.push(eat("id").text);
    }
    if (peek()?.kind === "id" && peek()?.text === IN_KEYWORD) {
      position++;
      eat("[");
      const values: LanguageValue[] = [];
      if (peek()?.kind !== "]") {
        while (true) {
          values.push(parseValue());
          if (peek()?.kind === ",") {
            position++;
            continue;
          }
          break;
        }
      }
      eat("]");
      return { kind: "member", path: segments, values };
    }
    return { kind: "presence", path: segments };
  };

  // ---- the acts of a block
  const attachNotes = ({ act, notes }: { act: LanguageAct; notes: string[] }): void => {
    if (notes.length > 0) act.notes = notes;
  };
  const collectNotes = (): string[] => {
    const notes: string[] = [];
    while (peek()?.kind === "note") {
      const noteToken = tokens[position++];
      if (noteToken === undefined) break;
      notes.push(noteToken.text);
    }
    return notes;
  };
  const parseExpectAct = ({ token, notes }: { token: LanguageToken; notes: string[] }): LanguageAct => {
    position++;
    const segments = [eat("id").text];
    while (peek()?.kind === "/") { position++; segments.push(eat("id").text); }
    let value: LanguageValue | null = null;
    if (peek()?.kind === "id" && peek()?.text === ABSENT_KEYWORD) { position++; }
    else { eat("="); value = parseValue(); }
    const act: LanguageAct = { kind: "expect", path: segments.slice(0, -1), key: segments[segments.length - 1] ?? "", value, line: token.line };
    attachNotes({ act, notes });
    return act;
  };
  const parseAbstractAct = ({ token, mode, notes }: { token: LanguageToken; mode: DeclarationMode; notes: string[] }): LanguageAct => {
    position++;
    const act: LanguageAct = { kind: "member", key: eatKey(), mode, refines: null, value: null, block: null, guard: null, line: token.line };
    attachNotes({ act, notes });
    return act;
  };
  const parseBindAct = ({ token, notes }: { token: LanguageToken; notes: string[] }): LanguageAct => {
    position++;
    const slot = eatKey();
    eat("->");
    const act: LanguageAct = { kind: "bind", slot, value: parseValue(), line: token.line };
    attachNotes({ act, notes });
    return act;
  };
  const parseJudgmentBlock = (line: number): LanguageJudgment => {
    eat("{");
    let when: string | null = null;
    let formula = "";
    let message = "";
    while (peek()?.kind !== "}") {
      const inner = eat("id");
      if (inner.text === WHEN_KEYWORD) when = readStringField({ field: inner.text, line });
      else if (inner.text === FORMULA_FIELD) formula = readStringField({ field: inner.text, line });
      else if (inner.text === MESSAGE_FIELD) message = readStringField({ field: inner.text, line });
      else throw new InterruptSignal(fact({ code: "judgment-field-unknown", parameters: { line, field: inner.text } }));
    }
    eat("}");
    return { when, formula, message };
  };
  const parseCheckDefinition = ({ token, labels, notes }: { token: LanguageToken; labels: string[]; notes: string[] }): LanguageAct => {
    if (labels.length !== 1) throw new InterruptSignal(fact({ code: "check-definition-single-name", parameters: { line: token.line } }));
    position++;
    let level = DEFAULT_CHECK_LEVEL;
    let condition: string | null = null;
    const judgments: LanguageJudgment[] = [];
    while (peek()?.kind !== "}") {
      const field = eat("id");
      if (field.text === LEVEL_FIELD) level = readStringField({ field: field.text, line: token.line });
      else if (field.text === CONDITION_FIELD) condition = readStringField({ field: field.text, line: token.line });
      else if (field.text === JUDGMENT_FIELD) judgments.push(parseJudgmentBlock(token.line));
      else throw new InterruptSignal(fact({ code: "definition-field-unknown", parameters: { line: token.line, field: field.text } }));
    }
    eat("}");
    const act: LanguageAct = { kind: "check-definition", name: labels[0] ?? "", level, condition, judgments, line: token.line };
    attachNotes({ act, notes });
    return act;
  };
  const parseCheckAct = ({ token, notes }: { token: LanguageToken; notes: string[] }): LanguageAct => {
    position++;
    const labels = [eatKey()];
    while (peek()?.kind === ",") { position++; labels.push(eatKey()); }
    if (peek()?.kind === "{") return parseCheckDefinition({ token, labels, notes });
    const act: LanguageAct = { kind: "check", labels, line: token.line };
    attachNotes({ act, notes });
    return act;
  };
  // The nesting depth of the block being parsed: parseMemberBlock
  // recurses through parseActs, and the guard keeps it finite.
  let blockNestingDepth = 0;
  const parseMemberBlock = ({ token, keyToken, mode, refines, guard, notes }: { token: LanguageToken; keyToken: LanguageToken; mode: DeclarationMode; refines: LanguageValue[] | null; guard: DisplayGuard | null; notes: string[] }): LanguageAct => {
    if (blockNestingDepth >= MAX_BLOCK_NESTING_DEPTH) {
      throw new InterruptSignal(
        fact({ code: "nesting-too-deep", parameters: { line: token.line, limit: MAX_BLOCK_NESTING_DEPTH } }),
      );
    }
    position++;
    const opensDisplay = keyToken.text === DISPLAY_BLOCK_KEY;
    if (opensDisplay) displayDepth++;
    blockNestingDepth++;
    let block: LanguageAct[];
    try {
      block = parseActs();
    } finally {
      blockNestingDepth--;
      if (opensDisplay) displayDepth--;
    }
    eat("}");
    const act: LanguageAct = { kind: "member", key: keyToken.text, mode, refines, value: null, block, guard, line: token.line };
    attachNotes({ act, notes });
    return act;
  };
  const parseMemberValue = ({ token, keyToken, mode, refines, guard, notes }: { token: LanguageToken; keyToken: LanguageToken; mode: DeclarationMode; refines: LanguageValue[] | null; guard: DisplayGuard | null; notes: string[] }): LanguageAct => {
    position++;
    const act: LanguageAct = { kind: "member", key: keyToken.text, mode, refines, value: parseValue(), block: null, guard, line: token.line };
    attachNotes({ act, notes });
    return act;
  };
  const parseMemberEmpty = ({ token, keyToken, mode, refines, guard, notes }: { token: LanguageToken; keyToken: LanguageToken; mode: DeclarationMode; refines: LanguageValue[] | null; guard: DisplayGuard | null; notes: string[] }): LanguageAct => {
    const act: LanguageAct = { kind: "member", key: keyToken.text, mode, refines, value: null, block: [], guard, line: token.line };
    attachNotes({ act, notes });
    return act;
  };
  const parseMemberAct = ({ token, mode, notes }: { token: LanguageToken; mode: DeclarationMode; notes: string[] }): LanguageAct => {
    const keyToken = peek();
    if (keyToken === undefined || (keyToken.kind !== "id" && keyToken.kind !== "string")) {
      throw new InterruptSignal(fact({ code: "act-expected", parameters: { line: token.line, got: token.text } }));
    }
    position++;
    let refines: LanguageValue[] | null = null;
    if (peek()?.kind === "id" && peek()?.text === REFINES_KEYWORD) { position++; refines = parseReferences(); }
    let guard: DisplayGuard | null = null;
    if (peek()?.kind === "id" && peek()?.text === WHEN_KEYWORD) { position++; guard = parseGuard(); }
    if (peek()?.kind === "{") return parseMemberBlock({ token, keyToken, mode, refines, guard, notes });
    if (peek()?.kind === "=") return parseMemberValue({ token, keyToken, mode, refines, guard, notes });
    return parseMemberEmpty({ token, keyToken, mode, refines, guard, notes });
  };
  const parseActs = (): LanguageAct[] => {
    const acts: LanguageAct[] = [];
    while (peek()?.kind !== "}") {
      const notes = collectNotes();
      if (peek()?.kind === "}" || peek() === undefined) break;
      const token = peek();
      if (token === undefined) break;
      if (token.kind === "id" && token.text === EXPECT_KEYWORD) { acts.push(parseExpectAct({ token, notes })); continue; }
      let mode: DeclarationMode = "new";
      if (token.kind === "id" && token.text === EXTEND_KEYWORD) { position++; mode = "extend"; }
      else if (token.kind === "id" && token.text === OVERRIDE_KEYWORD) { position++; mode = "override"; }
      if (peek()?.kind === "id" && peek()?.text === ABSTRACT_KEYWORD) { acts.push(parseAbstractAct({ token, mode, notes })); continue; }
      if (token.kind === "id" && token.text === BIND_KEYWORD) { acts.push(parseBindAct({ token, notes })); continue; }
      if (token.kind === "id" && token.text === CHECK_KEYWORD) { acts.push(parseCheckAct({ token, notes })); continue; }
      acts.push(parseMemberAct({ token, mode, notes }));
    }
    return acts;
  };

  // ---- the layers
  try {
    while (position < tokens.length) {
      // The comments preceding a layer travel with it; comments
      // without a layer to document stay on the quay.
      const layerNotes: string[] = [];
      while (peek()?.kind === "note") {
        const noteToken = tokens[position++];
        if (noteToken === undefined) break;
        layerNotes.push(noteToken.text);
      }
      if (position >= tokens.length) break;
      const token = eat("id");
      if (token.text !== LAYER_KEYWORD) {
        throw new InterruptSignal(fact({ code: "layer-expected", parameters: { line: token.line, got: token.text } }));
      }
      const name = parseLayerName();
      let refines: LanguageValue[] | null = null;
      if (peek()?.kind === "id" && peek()?.text === REFINES_KEYWORD) {
        position++;
        refines = parseReferences();
      }
      // A layer without content declares itself on one line.
      let acts: LanguageAct[] = [];
      if (peek()?.kind === "{") {
        position++;
        acts = parseActs();
        eat("}");
      }
      const layer: LanguageLayer = {
        name: asLayerName(name),
        refines,
        acts,
        line: token.line,
        notes: layerNotes,
      };
      layers.push(layer);
    }
  } catch (error) {
    if (error instanceof InterruptSignal) {
      collected.push(error.diagnostic);
      return { layers, diagnostics: collected };
    }
    throw error;
  }
  return { layers, diagnostics: collected };
}
