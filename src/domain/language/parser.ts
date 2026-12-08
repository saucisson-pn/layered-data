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
import { type LanguageToken, tokenizeLanguage } from "./tokenizer.ts";

// ---- the written forms of the language --------------------------------

/** A written value: a literal, a reference (`@anchor/path`, `@layer`),
 * a list, or the display function (`fn (params) [[ code ]]` - the one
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
  | { kind: "fn"; params: string[]; code: string };

/** A reference value (`@anchor/first/second`): the only value a
 * `refines` clause accepts, so the compiler never casts. */
export type LanguageReference = Extract<LanguageValue, { kind: "reference" }>;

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
      refines: LanguageReference[] | null;
      value: LanguageValue | null;
      block: LanguageAct[] | null;
      guard: DisplayGuard | null;
      line: number;
      notes?: string[];
    };

/** One written layer: its name, its optional refines, its acts, and
 * the comment lines that precede it. */
export interface LanguageLayer {
  name: string;
  refines: LanguageReference[] | null;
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
        fact({ code: "token-expected", params: {
          line: token?.line ?? 0,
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
    if (token === undefined || (token.kind !== "id" && token.kind !== "str")) {
      throw new InterruptSignal(
        fact({ code: "name-expected", params: { line: token?.line ?? 0, got: token?.text ?? "end" } }),
      );
    }
    position++;
    return token.text;
  };
  const readStringField = ({ field, line }: { field: string; line: number }): string => {
    eat("=");
    const value = parseValue();
    if (value.kind !== "literal" || typeof value.value !== "string") {
      throw new InterruptSignal(fact({ code: "definition-string-expected", params: { line, field } }));
    }
    return value.value;
  };

  // ---- shared readers ----------------------------------------------------

  /** Parse a slash-joined path: `first/second/third`. */
  const parsePathSegments = (): string[] => {
    const segments = [eat("id").text];
    while (peek()?.kind === "/") {
      position++;
      segments.push(eat("id").text);
    }
    return segments;
  };

  /** Parse a comma-separated list closed by the given token kind. */
  const parseSeparated = <Item>({
    close,
    parseOne,
  }: {
    close: string;
    parseOne: () => Item;
  }): Item[] => {
    const items: Item[] = [];
    if (peek()?.kind !== close) {
      while (true) {
        items.push(parseOne());
        if (peek()?.kind !== ",") break;
        position++;
      }
    }
    eat(close);
    return items;
  };

  /** Collect the note tokens that document the act that follows. */
  const collectNotes = (): string[] => {
    const notes: string[] = [];
    while (peek()?.kind === "note") {
      const noteToken = tokens[position++];
      if (noteToken === undefined) break;
      notes.push(noteToken.text);
    }
    return notes;
  };

  // ---- values --------------------------------------------------------------

  /** Parse a number literal: a malformed one (`1.2.3` lexes as one
   * token) keeps its written shape as a string and speaks the
   * diagnostic - NaN never crosses the parse boundary. */
  const parseNumberLiteral = ({ token }: { token: LanguageToken }): LanguageValue => {
    position++;
    const parsed = Number(token.text);
    if (!Number.isFinite(parsed)) {
      collected.push(
        fact({ code: "malformed-number", params: { line: token.line, literal: token.text } }),
      );
      return { kind: "literal", value: token.text };
    }
    return { kind: "literal", value: parsed };
  };

  /** Parse a scalar literal: a string, a number, true or false. */
  const parseScalar = ({ token }: { token: LanguageToken }): LanguageValue => {
    if (token.kind === "str") {
      position++;
      return { kind: "literal", value: token.text };
    }
    if (token.kind === "num") return parseNumberLiteral({ token });
    position++;
    return { kind: "literal", value: token.text === "true" };
  };

  /** Parse the display function: `fn (params) [[ code ]]` - legal only
   * inside a display block of a view; anywhere else the parser
   * refuses it - there is no other code slot. */
  const parseFn = ({ line }: { line: number }): LanguageValue => {
    if (displayDepth === 0) {
      throw new InterruptSignal(fact({ code: "fn-outside-display", params: { line } }));
    }
    position++;
    eat("(");
    const params = parseSeparated({ close: ")", parseOne: () => eat("id").text });
    const code = eat("code");
    return { kind: "fn", params, code: code.text };
  };

  const parseReference = (): LanguageReference => {
    eat("@");
    const segments = parsePathSegments();
    // A major pin (`@user/name@2`, rebuild plan items 32 and 34): the
    // second `@` is a version suffix, never a nested reference.
    let major: number | null = null;
    if (peek()?.kind === "@" && peekAt(1)?.kind === "num") {
      position++;
      const pinToken = eat("num");
      const parsed = Number(pinToken.text);
      if (Number.isInteger(parsed) && parsed >= 0) major = parsed;
      else {
        // The pin that is not a non-negative integer pins nothing:
        // the drop is spoken, never swallowed.
        collected.push(
          fact({ code: "major-pin-integer-expected", params: { line: pinToken.line, got: pinToken.text } }),
        );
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
  const parseReferences = (): LanguageReference[] => {
    const references: LanguageReference[] = [parseReference()];
    while (peek()?.kind === "id" && peek()?.text === "then") {
      position++;
      references.push(parseReference());
    }
    return references;
  };
  const parseValue = (): LanguageValue => {
    const token = peek();
    if (token === undefined) {
      // A one-line empty layer can end the text: the end is spoken, it
      // does not break.
      throw new InterruptSignal(fact({ code: "value-expected", params: { line: 0, got: "end" } }));
    }
    if (
      token.kind === "str" ||
      token.kind === "num" ||
      (token.kind === "id" && (token.text === "true" || token.text === "false"))
    ) {
      return parseScalar({ token });
    }
    if (token.kind === "@") return parseReference();
    if (token.kind === "[") {
      position++;
      return { kind: "list", items: parseSeparated({ close: "]", parseOne: parseValue }) };
    }
    if (token.kind === "id" && token.text === "fn" && peekAt(1)?.kind === "(") {
      return parseFn({ line: token.line });
    }
    throw new InterruptSignal(fact({ code: "value-expected", params: { line: token.line, got: token.text } }));
  };

  // ---- a display guard -------------------------------------------------------

  /** The comparison form of a guard: `( path operator value )`. */
  const parseCompareGuard = (): DisplayGuard => {
    position++;
    const path = parsePathSegments();
    const operatorToken = peek();
    if (operatorToken === undefined || !isComparisonOperator(operatorToken.kind)) {
      throw new InterruptSignal(
        fact({
          code: "comparison-operator-expected",
          params: { line: operatorToken?.line ?? 0, got: operatorToken?.text ?? "end" },
        }),
      );
    }
    position++;
    const value = parseValue();
    eat(")");
    return { kind: "compare", path, operator: operatorToken.kind, value };
  };

  const parseGuard = (): DisplayGuard => {
    if (peek()?.kind === "(") return parseCompareGuard();
    const path = parsePathSegments();
    if (peek()?.kind === "id" && peek()?.text === "in") {
      position++;
      eat("[");
      return { kind: "member", path, values: parseSeparated({ close: "]", parseOne: parseValue }) };
    }
    return { kind: "presence", path };
  };

  // ---- the acts of a block ---------------------------------------------------

  const attachNotes = ({ act, notes }: { act: LanguageAct; notes: string[] }): void => {
    if (notes.length > 0) act.notes = notes;
  };

  /** The expect act: the path reads as an address, `absent` requires
   * the read to return nothing - the abstract slot says absent, never
   * "= null". */
  const parseExpectAct = ({ line }: { line: number }): LanguageAct => {
    const segments = parsePathSegments();
    let value: LanguageValue | null = null;
    if (peek()?.kind === "id" && peek()?.text === "absent") {
      position++;
    } else {
      eat("=");
      value = parseValue();
    }
    return {
      kind: "expect",
      path: segments.slice(0, -1),
      key: segments[segments.length - 1] ?? "",
      value,
      line,
    };
  };

  /** The declaration mode of a member: `extend`, `override`, or the
   * silent `new`. */
  const parseMode = ({ token }: { token: LanguageToken }): DeclarationMode => {
    if (token.kind === "id" && token.text === "extend") {
      position++;
      return "extend";
    }
    if (token.kind === "id" && token.text === "override") {
      position++;
      return "override";
    }
    return "new";
  };

  /** One judgment of a check definition. */
  const parseJudgment = ({ line }: { line: number }): LanguageJudgment => {
    eat("{");
    let when: string | null = null;
    let formula = "";
    let message = "";
    while (peek()?.kind !== "}") {
      const inner = eat("id");
      if (inner.text === "when") when = readStringField({ field: inner.text, line });
      else if (inner.text === "formula") formula = readStringField({ field: inner.text, line });
      else if (inner.text === "message") message = readStringField({ field: inner.text, line });
      else {
        throw new InterruptSignal(fact({ code: "judgment-field-unknown", params: { line, field: inner.text } }));
      }
    }
    eat("}");
    return { when, formula, message };
  };

  /** The definition behind a `check name { ... }` block: one check, its
   * level, an optional condition slot, and its judgments. The act
   * desugars into the internal `check-definitions` container; the
   * container itself is never addressed as a key. A definition is
   * also a pose: the name lands among the check tags. */
  const parseCheckDefinition = ({ labels, line }: { labels: string[]; line: number }): LanguageAct => {
    if (labels.length !== 1) {
      throw new InterruptSignal(fact({ code: "check-definition-single-name", params: { line } }));
    }
    position++;
    let level = "root";
    let condition: string | null = null;
    const judgments: LanguageJudgment[] = [];
    while (peek()?.kind !== "}") {
      const field = eat("id");
      if (field.text === "level") level = readStringField({ field: field.text, line });
      else if (field.text === "condition") condition = readStringField({ field: field.text, line });
      else if (field.text === "judgment") judgments.push(parseJudgment({ line }));
      else {
        throw new InterruptSignal(fact({ code: "definition-field-unknown", params: { line, field: field.text } }));
      }
    }
    eat("}");
    return { kind: "check-definition", name: labels[0] ?? "", level, condition, judgments, line };
  };

  /** The check act: `check a, b` poses the labels; `check a { ... }`
   * defines - the block is the only door into the check-definitions
   * container. */
  const parseCheckAct = ({ line }: { line: number }): LanguageAct => {
    const labels = [eatKey()];
    while (peek()?.kind === ",") {
      position++;
      labels.push(eatKey());
    }
    if (peek()?.kind === "{") return parseCheckDefinition({ labels, line });
    return { kind: "check", labels, line };
  };

  /** The refines and the guard that may follow a member key. */
  const parseMemberHead = (): { refines: LanguageReference[] | null; guard: DisplayGuard | null } => {
    let refines: LanguageReference[] | null = null;
    if (peek()?.kind === "id" && peek()?.text === "refines") {
      position++;
      refines = parseReferences();
    }
    let guard: DisplayGuard | null = null;
    if (peek()?.kind === "id" && peek()?.text === "when") {
      position++;
      guard = parseGuard();
    }
    return { refines, guard };
  };

  /** The block form of a member act; entering a `display` block opens
   * the one code slot of the language. */
  const parseMemberBlock = ({
    key,
    mode,
    refines,
    guard,
    line,
  }: {
    key: string;
    mode: DeclarationMode;
    refines: LanguageReference[] | null;
    guard: DisplayGuard | null;
    line: number;
  }): LanguageAct => {
    position++;
    const opensDisplay = key === DISPLAY_BLOCK_KEY;
    if (opensDisplay) displayDepth++;
    const block = parseActs();
    if (opensDisplay) displayDepth--;
    eat("}");
    return { kind: "member", key, mode, refines, value: null, block, guard, line };
  };

  /** The member act: [mode] key [refines ...] { ... } | key = value |
   * key alone (an empty block). */
  const parseMemberAct = ({
    token,
    mode,
  }: {
    token: LanguageToken;
    mode: DeclarationMode;
  }): LanguageAct => {
    const keyToken = peek();
    if (keyToken === undefined || (keyToken.kind !== "id" && keyToken.kind !== "str")) {
      throw new InterruptSignal(
        fact({ code: "act-expected", params: { line: token.line, got: token.text } }),
      );
    }
    position++;
    const { refines, guard } = parseMemberHead();
    const key = keyToken.text;
    const line = token.line;
    if (peek()?.kind === "{") return parseMemberBlock({ key, mode, refines, guard, line });
    if (peek()?.kind === "=") {
      position++;
      return { kind: "member", key, mode, refines, value: parseValue(), block: null, guard, line };
    }
    // A member alone on its line reads as an empty block: the
    // declaration without content keeps a natural writing.
    return { kind: "member", key, mode, refines, value: null, block: [], guard, line };
  };

  /** Dispatch one act on its first token. */
  const parseAct = ({ token }: { token: LanguageToken }): LanguageAct => {
    if (token.kind === "id" && token.text === "expect") {
      position++;
      return parseExpectAct({ line: token.line });
    }
    const mode = parseMode({ token });
    // The abstract slot is an act: "abstract key" (after "override"
    // to re-cut back toward abstraction) replaces "key = null"; the
    // compiled value is the same null of the kernel, the semantics
    // do not move.
    if (peek()?.kind === "id" && peek()?.text === "abstract") {
      position++;
      return {
        kind: "member",
        key: eatKey(),
        mode,
        refines: null,
        value: null,
        block: null,
        guard: null,
        line: token.line,
      };
    }
    if (token.kind === "id" && token.text === "bind") {
      position++;
      const slot = eatKey();
      eat("->");
      return { kind: "bind", slot, value: parseValue(), line: token.line };
    }
    if (token.kind === "id" && token.text === "check") {
      position++;
      return parseCheckAct({ line: token.line });
    }
    return parseMemberAct({ token, mode });
  };

  const parseActs = (): LanguageAct[] => {
    const acts: LanguageAct[] = [];
    while (peek()?.kind !== "}") {
      // The comments of a block travel with the act that follows them.
      const notes = collectNotes();
      const token = peek();
      if (token === undefined || token.kind === "}") break;
      const act = parseAct({ token });
      acts.push(act);
      attachNotes({ act, notes });
    }
    return acts;
  };

  // ---- the layers
  try {
    while (position < tokens.length) {
      // The comments preceding a layer travel with it; comments
      // without a layer to document stay on the quay.
      const layerNotes = collectNotes();
      if (position >= tokens.length) break;
      const token = eat("id");
      if (token.text !== "layer") {
        throw new InterruptSignal(fact({ code: "layer-expected", params: { line: token.line, got: token.text } }));
      }
      const name = eat("id").text;
      let refines: LanguageReference[] | null = null;
      if (peek()?.kind === "id" && peek()?.text === "refines") {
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
        name,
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
