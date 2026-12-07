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
  name: string;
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
    if (peek()?.kind === "@" && peekAt(1)?.kind === "num") {
      position++;
      const pinToken = eat("num");
      const parsed = Number(pinToken.text);
      if (Number.isInteger(parsed) && parsed >= 0) major = parsed;
      else {
        // The pin that is not a non-negative integer pins nothing:
        // the drop is spoken, never swallowed.
        collected.push(fact({ code: "major-pin-integer-expected", params: { line: pinToken.line, got: pinToken.text } }));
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
    if (token.kind === "str") {
      position++;
      return { kind: "literal", value: token.text };
    }
    if (token.kind === "num") {
      position++;
      const parsed = Number(token.text);
      if (!Number.isFinite(parsed)) {
        // `1.2.3` lexes as one number token: its value is not a
        // number. The literal keeps its shape, the diagnostic says
        // the malformation - the boundary never stores a silence.
        collected.push(fact({ code: "malformed-number", params: { line: token.line, literal: token.text } }));
      }
      return { kind: "literal", value: parsed };
    }
    if (token.kind === "@") return parseReference();
    if (token.kind === "id" && token.text === "true") {
      position++;
      return { kind: "literal", value: true };
    }
    if (token.kind === "id" && token.text === "false") {
      position++;
      return { kind: "literal", value: false };
    }
    if (token.kind === "[") {
      position++;
      const items: LanguageValue[] = [];
      if (peek()?.kind !== "]") {
        while (true) {
          items.push(parseValue());
          if (peek()?.kind === ",") {
            position++;
            continue;
          }
          break;
        }
      }
      eat("]");
      return { kind: "list", items };
    }
    // The display function: the code slot exists ONLY inside a
    // display block of a view; anywhere else the parser refuses it -
    // there is no other code slot.
    if (token.kind === "id" && token.text === "fn" && peekAt(1)?.kind === "(") {
      if (displayDepth === 0) {
        throw new InterruptSignal(fact({ code: "fn-outside-display", params: { line: token.line } }));
      }
      position++;
      eat("(");
      const params: string[] = [];
      if (peek()?.kind !== ")") {
        while (true) {
          params.push(eat("id").text);
          if (peek()?.kind === ",") {
            position++;
            continue;
          }
          break;
        }
      }
      eat(")");
      const code = eat("code");
      return { kind: "fn", params, code: code.text };
    }
    throw new InterruptSignal(fact({ code: "value-expected", params: { line: token.line, got: token.text } }));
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
          fact({ code: "comparison-operator-expected", params: {
            line: operatorToken?.line ?? 0,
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
    if (peek()?.kind === "id" && peek()?.text === "in") {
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
  const parseActs = (): LanguageAct[] => {
    const acts: LanguageAct[] = [];
    while (peek()?.kind !== "}") {
      // The comments of a block travel with the act that follows them.
      const notes: string[] = [];
      while (peek()?.kind === "note") {
        const noteToken = tokens[position++];
        if (noteToken === undefined) break;
        notes.push(noteToken.text);
      }
      if (peek()?.kind === "}" || peek() === undefined) break;
      const token = peek();
      if (token === undefined) break;

      // ---- the expect act: the path reads as an address, `absent`
      // requires the read to return nothing - the abstract slot says
      // absent, never "= null".
      if (token.kind === "id" && token.text === "expect") {
        position++;
        const segments = [eat("id").text];
        while (peek()?.kind === "/") {
          position++;
          segments.push(eat("id").text);
        }
        let value: LanguageValue | null = null;
        if (peek()?.kind === "id" && peek()?.text === "absent") {
          position++;
        } else {
          eat("=");
          value = parseValue();
        }
        const act: LanguageAct = {
          kind: "expect",
          path: segments.slice(0, -1),
          key: segments[segments.length - 1] ?? "",
          value,
          line: token.line,
        };
        acts.push(act);
        attachNotes({ act, notes });
        continue;
      }

      // ---- the member declaration modes
      let mode: DeclarationMode = "new";
      if (token.kind === "id" && token.text === "extend") {
        position++;
        mode = "extend";
      } else if (token.kind === "id" && token.text === "override") {
        position++;
        mode = "override";
      }
      // The abstract slot is an act: "abstract key" (after "override"
      // to re-cut back toward abstraction) replaces "key = null"; the
      // compiled value is the same null of the kernel, the semantics
      // do not move.
      if (peek()?.kind === "id" && peek()?.text === "abstract") {
        position++;
        const key = eatKey();
        const act: LanguageAct = {
          kind: "member",
          key,
          mode,
          refines: null,
          value: null,
          block: null,
          guard: null,
          line: token.line,
        };
        acts.push(act);
        attachNotes({ act, notes });
        continue;
      }

      // ---- the bind act
      if (token.kind === "id" && token.text === "bind") {
        position++;
        const slot = eatKey();
        eat("->");
        const act: LanguageAct = {
          kind: "bind",
          slot,
          value: parseValue(),
          line: token.line,
        };
        acts.push(act);
        attachNotes({ act, notes });
        continue;
      }

      // ---- the check act, and the check definition behind its block
      if (token.kind === "id" && token.text === "check") {
        position++;
        const labels = [eatKey()];
        while (peek()?.kind === ",") {
          position++;
          labels.push(eatKey());
        }
        // The block opens the DEFINITION - the sugar is the only door
        // into the check-definitions container: the language poses
        // (`check simple`) and defines (`check simple { ... }`).
        if (peek()?.kind === "{") {
          if (labels.length !== 1) {
            throw new InterruptSignal(fact({ code: "check-definition-single-name", params: { line: token.line } }));
          }
          position++;
          let level = "root";
          let condition: string | null = null;
          const judgments: LanguageJudgment[] = [];
          while (peek()?.kind !== "}") {
            const field = eat("id");
            if (field.text === "level") {
              level = readStringField({ field: field.text, line: token.line });
            } else if (field.text === "condition") {
              condition = readStringField({ field: field.text, line: token.line });
            } else if (field.text === "judgment") {
              eat("{");
              let when: string | null = null;
              let formula = "";
              let message = "";
              while (peek()?.kind !== "}") {
                const inner = eat("id");
                if (inner.text === "when") {
                  when = readStringField({ field: inner.text, line: token.line });
                } else if (inner.text === "formula") {
                  formula = readStringField({ field: inner.text, line: token.line });
                } else if (inner.text === "message") {
                  message = readStringField({ field: inner.text, line: token.line });
                } else {
                  throw new InterruptSignal(fact({ code: "judgment-field-unknown", params: { line: token.line, field: inner.text } }));
                }
              }
              eat("}");
              judgments.push({ when, formula, message });
            } else {
              throw new InterruptSignal(fact({ code: "definition-field-unknown", params: { line: token.line, field: field.text } }));
            }
          }
          eat("}");
          const act: LanguageAct = {
            kind: "check-definition",
            name: labels[0] ?? "",
            level,
            condition,
            judgments,
            line: token.line,
          };
          acts.push(act);
          attachNotes({ act, notes });
          continue;
        }
        const act: LanguageAct = { kind: "check", labels, line: token.line };
        acts.push(act);
        attachNotes({ act, notes });
        continue;
      }

      // ---- the member act: [extend|override] key [refines ...] { ... }
      // | [mode] key = value | key alone (an empty block)
      const keyToken = peek();
      if (keyToken === undefined || (keyToken.kind !== "id" && keyToken.kind !== "str")) {
        throw new InterruptSignal(fact({ code: "act-expected", params: { line: token.line, got: token.text } }));
      }
      position++;
      let refines: LanguageValue[] | null = null;
      if (peek()?.kind === "id" && peek()?.text === "refines") {
        position++;
        refines = parseReferences();
      }
      let guard: DisplayGuard | null = null;
      if (peek()?.kind === "id" && peek()?.text === "when") {
        position++;
        guard = parseGuard();
      }
      if (peek()?.kind === "{") {
        position++;
        // Entering a `display` block opens the one code slot of the
        // language: display functions are legal inside it, and only
        // inside it.
        const opensDisplay = keyToken.text === DISPLAY_BLOCK_KEY;
        if (opensDisplay) displayDepth++;
        const block = parseActs();
        if (opensDisplay) displayDepth--;
        eat("}");
        const act: LanguageAct = {
          kind: "member",
          key: keyToken.text,
          mode,
          refines,
          value: null,
          block,
          guard,
          line: token.line,
        };
        acts.push(act);
        attachNotes({ act, notes });
      } else if (peek()?.kind === "=") {
        position++;
        const act: LanguageAct = {
          kind: "member",
          key: keyToken.text,
          mode,
          refines,
          value: parseValue(),
          block: null,
          guard,
          line: token.line,
        };
        acts.push(act);
        attachNotes({ act, notes });
      } else {
        // A member alone on its line reads as an empty block: the
        // declaration without content keeps a natural writing.
        const act: LanguageAct = {
          kind: "member",
          key: keyToken.text,
          mode,
          refines,
          value: null,
          block: [],
          guard,
          line: token.line,
        };
        acts.push(act);
        attachNotes({ act, notes });
      }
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
      if (token.text !== "layer") {
        throw new InterruptSignal(fact({ code: "layer-expected", params: { line: token.line, got: token.text } }));
      }
      const name = eat("id").text;
      let refines: LanguageValue[] | null = null;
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
