// The .ld language: the tokenizer.
//
// JSON is not a writing format here: each layer is declared in a
// grammar where inheritance (refines), transparency (defaults,
// extended by `extend`), overriding (`override`) and check tags
// (`check`) are EXPLICIT ACTS - verifiable before any execution. One
// semantics only: the compiler produces the exact dictionaries of the
// kernel, never a parallel semantics.
//
// Blocks live on indentation - no braces, no near-empty lines. Each
// line is analyzed alone: a line deeper than the last structural line
// opens a block (synthetic "{" token), a return to an open margin
// closes it (synthetic "}"). Empty lines stay transparent to the
// structure; a comment becomes DATA (the whole line travels as a
// "note" token), and its margin closes the blocks deeper than it -
// it never opens one; a tabulation is refused (indentation counts in
// spaces); a return to a width never opened is refused
// (inconsistent indentation); the end of the text closes everything.
// A brace in the writing is refused: the language lives on
// indentation.
//
// Diagnostics are verdicts, never exceptions (docs/rules.md): the
// tokenizer is total, the first diagnostic stops the walk, and the
// caller renders it.

import { fact, type MessageFact } from "../messages.ts";

/** The token kinds of the language. The `note` kind carries a whole
 * comment line as data; the `code` kind carries the body of a display
 * function (`[[ ... ]]`), the one raw-code slot of the language. */
export type LanguageTokenKind =
  | "str"
  | "id"
  | "num"
  | "@"
  | "/"
  | "["
  | "]"
  | ","
  | "="
  | "->"
  | "("
  | ")"
  | ">"
  | "<"
  | ">="
  | "<="
  | "!="
  | "{"
  | "}"
  | "note"
  | "code";

/** One token: its kind, its text (the raw text for notes and code,
 * the lexeme for the rest), and its 1-based line. */
export interface LanguageToken {
  kind: LanguageTokenKind;
  text: string;
  line: number;
}

/** The verdict of the tokenization: the tokens, or the first
 * diagnostic. A diagnostic means the tokens are partial and the
 * caller stops. */
export interface TokenizedLanguage {
  tokens: LanguageToken[];
  diagnostic: MessageFact | null;
}

/** The characters that start an identifier. */
const IDENTIFIER_START = /[A-Za-z_]/;
/** The characters that continue an identifier (the dot joins it: the
 * qualified key of a citation, philo1.think1, is one identifier). */
const IDENTIFIER_BODY = /[A-Za-z0-9_.-]/;
/** The characters that continue a number. */
const NUMBER_BODY = /[0-9.]/;
/** The digits, used for the negative-number form. */
const DIGIT = /[0-9]/;

/** Tokenize a .ld source. Total: layout and lexical errors come back
 * as the diagnostic of the verdict, never as an exception. */
export function tokenizeLanguage({ source }: { source: string }): TokenizedLanguage {
  const tokens: LanguageToken[] = [];
  // The stack of the open block margins; index 0 is the page.
  const margins: number[] = [0];
  // Notes deeper than any open block wait here for the block they
  // announce.
  const heldNotes: LanguageToken[] = [];
  const lines = source.split("\n");
  for (const [lineIndex, rawLineWithReturn] of lines.entries()) {
    const lineNumber = lineIndex + 1;
    const rawLine = rawLineWithReturn.endsWith("\r")
      ? rawLineWithReturn.slice(0, -1)
      : rawLineWithReturn;
    let margin = 0;
    while (margin < rawLine.length && rawLine[margin] === " ") margin++;
    if (rawLine[margin] === "\t") {
      return { tokens, diagnostic: fact({ code: "tab-in-indentation", params: { line: lineNumber } }) };
    }
    const topMargin = (): number => margins[margins.length - 1] ?? 0;
    const body = rawLine.slice(margin);
    // ---- a comment line is data, not structure
    if (body.startsWith("//")) {
      // Its margin closes the blocks deeper than it, without ever
      // opening its own.
      while (margins.length > 1 && topMargin() > margin) {
        margins.pop();
        tokens.push({ kind: "}", text: "}", line: lineNumber });
      }
      if (margin > topMargin()) {
        heldNotes.push({ kind: "note", text: rawLine, line: lineNumber });
      } else {
        tokens.push({ kind: "note", text: rawLine, line: lineNumber });
      }
      continue;
    }
    // ---- an empty line is transparent to the structure
    if (body === "") continue;
    // ---- the margin of a structural line opens or closes blocks
    if (margin > topMargin()) {
      margins.push(margin);
      tokens.push({ kind: "{", text: "{", line: lineNumber });
      // The announced block opens: the held notes hatch inside it.
      tokens.push(...heldNotes);
      heldNotes.length = 0;
    } else {
      // The announced block does not open: the note falls at the
      // current level - it documents the act that follows.
      tokens.push(...heldNotes);
      heldNotes.length = 0;
    }
    if (margin < topMargin()) {
      while (topMargin() > margin) {
        margins.pop();
        tokens.push({ kind: "}", text: "}", line: lineNumber });
      }
      if (topMargin() !== margin) {
        return {
          tokens,
          diagnostic: fact({ code: "inconsistent-indentation", params: {
            line: lineNumber,
            margin,
          } }),
        };
      }
    }
    // ---- the body of the line, lexeme by lexeme
    let cursor = 0;
    while (cursor < body.length) {
      const character = body[cursor];
      if (character === undefined) break;
      if (character === " " || character === "\t") {
        cursor++;
        continue;
      }
      // A trailing comment is dropped: only a line that STARTS as a
      // comment travels as a note.
      if (character === "/" && body[cursor + 1] === "/") break;
      if (character === "{" || character === "}") {
        return { tokens, diagnostic: fact({ code: "brace-in-source", params: { line: lineNumber } }) };
      }
      // ---- a string: no escapes, the quote closes on the same line
      if (character === '"') {
        let end = cursor + 1;
        while (body[end] !== '"') {
          if (body[end] === undefined) {
            return { tokens, diagnostic: fact({ code: "unterminated-string", params: { line: lineNumber } }) };
          }
          end++;
        }
        tokens.push({ kind: "str", text: body.slice(cursor + 1, end), line: lineNumber });
        cursor = end + 1;
        continue;
      }
      // ---- the arrow act
      if (character === "-" && body[cursor + 1] === ">") {
        tokens.push({ kind: "->", text: "->", line: lineNumber });
        cursor += 2;
        continue;
      }
      // ---- the display-function body: [[ ... ]] on ONE line (the
      // blocks live on indentation, a multi-line body would break the
      // layout); the code travels raw, never between quotes.
      if (character === "[" && body[cursor + 1] === "[") {
        const close = body.indexOf("]]", cursor + 2);
        if (close === -1) {
          return { tokens, diagnostic: fact({ code: "unterminated-code", params: { line: lineNumber } }) };
        }
        tokens.push({ kind: "code", text: body.slice(cursor + 2, close), line: lineNumber });
        cursor = close + 2;
        continue;
      }
      // ---- the comparison operators of the display guards: the
      // two-character forms read as one token.
      if ((character === ">" || character === "<") && body[cursor + 1] === "=") {
        const kind = (character + "=") as ">=" | "<=";
        tokens.push({ kind, text: character + "=", line: lineNumber });
        cursor += 2;
        continue;
      }
      if (character === "!" && body[cursor + 1] === "=") {
        tokens.push({ kind: "!=", text: "!=", line: lineNumber });
        cursor += 2;
        continue;
      }
      // ---- the single-character tokens
      if (
        character === "@" ||
        character === "=" ||
        character === "," ||
        character === "/" ||
        character === "[" ||
        character === "]" ||
        character === "(" ||
        character === ")" ||
        character === ">" ||
        character === "<"
      ) {
        tokens.push({ kind: character, text: character, line: lineNumber });
        cursor++;
        continue;
      }
      // ---- an identifier: the dot joins it, the hyphen too
      if (IDENTIFIER_START.test(character)) {
        let end = cursor;
        while (end < body.length && IDENTIFIER_BODY.test(body[end] ?? "")) end++;
        tokens.push({ kind: "id", text: body.slice(cursor, end), line: lineNumber });
        cursor = end;
        continue;
      }
      // ---- a number: a minus followed by a digit opens one (relative
      // offsets go below zero); only at the start of a token.
      if (DIGIT.test(character) || (character === "-" && DIGIT.test(body[cursor + 1] ?? ""))) {
        let end = character === "-" ? cursor + 1 : cursor;
        while (end < body.length && NUMBER_BODY.test(body[end] ?? "")) end++;
        tokens.push({ kind: "num", text: body.slice(cursor, end), line: lineNumber });
        cursor = end;
        continue;
      }
      return {
        tokens,
        diagnostic: fact({ code: "unexpected-character", params: { line: lineNumber, character } }),
      };
    }
  }
  // ---- the end of the text: the held notes fall before the closings
  tokens.push(...heldNotes);
  const lastLine = lines.length;
  while (margins.length > 1) {
    margins.pop();
    tokens.push({ kind: "}", text: "}", line: lastLine });
  }
  return { tokens, diagnostic: null };
}
